"""Linux-side self-test deployment. Invoked over SSH with a Git archive on stdin."""
import base64
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request


def read(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def write(path, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        json.dump(value, f)
        os.fchmod(f.fileno(), 0o660)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


@contextlib.contextmanager
def lock(path):
    with path.open("a+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def reserve(root, key):
    with lock(root / "ports.lock"):
        path = root / "ports.json"
        ports = read(path, {})
        if key in ports:
            return ports[key]
        for port in range(20000, 21000):
            if port in ports.values():
                continue
            with socket.socket() as sock:
                try:
                    sock.bind(("", port))
                except OSError:
                    continue
            ports[key] = port
            write(path, ports)
            return port
        raise ValueError("自测端口已用尽")


def unpack(stream, dest):
    dest = dest.resolve()
    with tarfile.open(fileobj=stream, mode="r|*") as archive:
        for member in archive:
            path = dest / member.name
            if dest not in path.resolve().parents and path.resolve() != dest:
                raise ValueError("归档路径超出发布目录")
            if member.isdir():
                path.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as out:
                    shutil.copyfileobj(archive.extractfile(member), out)
                path.chmod(member.mode & 0o755)
            elif member.issym() and not os.path.isabs(member.linkname) and dest in (path.parent / member.linkname).resolve().parents:
                path.symlink_to(member.linkname)
            else:
                raise ValueError("归档包含不支持的链接或文件")


def validate_isolation(config, group, directory, home, shared_network=""):
    for service in config["services"].values():
        if any(service.get(key) for key in ("container_name","privileged","devices","cap_add","volumes_from",
                                            "pid","ipc","network_mode","use_api_socket")):
            raise ValueError("自测服务不能使用宿主资源或共享容器命名空间")
        for mount in service.get("volumes",[]):
            if mount.get("type") == "bind":
                source = Path(mount["source"]).resolve()
                if source != directory and directory not in source.parents and home/"data" not in [source,*source.parents]:
                    raise ValueError("挂载源须位于当前发布目录或个人环境的 data 目录")
    for kind in ("networks","volumes"):
        for resource in (config.get(kind) or {}).values():
            if kind == "networks" and resource.get("external") and shared_network and resource.get("name")==shared_network:
                continue
            if resource.get("external") or resource.get("driver_opts") or not resource.get("name",group+"_").startswith(group+"_"):
                raise ValueError("自测环境需要 Compose 项目独立的网络和卷")

def base_environment(path):
    manifest = read(path / "selftest.json", {})
    network = manifest.get("network", "")
    containers = manifest.get("containers", [])
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", network):
        raise ValueError("base/selftest.json 缺少有效的共享网络")
    if not isinstance(containers, list) or not containers or any(
        not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", name) for name in containers
    ):
        raise ValueError("base/selftest.json 须列出标准服务的容器名称")
    subprocess.run(["docker","network","inspect",network],capture_output=True,text=True,timeout=15,check=True)
    raw = subprocess.run(["docker","inspect",*containers],capture_output=True,text=True,timeout=15,check=True).stdout
    rows = json.loads(raw)
    services = []
    for row in rows:
        state = row["State"]
        health = state.get("Health", {}).get("Status", "")
        if not state.get("Running") or health in ("unhealthy", "starting") or network not in row["NetworkSettings"]["Networks"]:
            raise ValueError("base 服务尚未就绪：" + row["Name"].lstrip("/"))
        services.append(dict(service=row["Name"].lstrip("/"),state="running",health=health))
    return dict(directory=str(path),network=network,services=services)


def execute(request, root=Path("/opt/selftest")):
    project, user = request["project"], request["user"]
    if not all(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", s) for s in (project,user)):
        raise ValueError("部署目录名称无效")
    key = project + "/" + user
    home = root / project / user
    home.mkdir(parents=True, exist_ok=True)
    statefile = home / "deployment.json"
    group = "selftest-" + hashlib.sha256(key.encode()).hexdigest()[:20]
    op = request["operation"]
    with lock(home / "deploy.lock"):
        state = read(statefile, {})
        current = state.get("current")
        base_path = root / project / "base"
        base = None
        base_error = ""
        try:
            base = base_environment(base_path)
        except (OSError,ValueError,KeyError,subprocess.SubprocessError) as error:
            base_error = str(error)
        if op in ("deploy","rollback") and not base:
            raise ValueError("base 环境未就绪：" + base_error)
        port = state.get("port") if op == "status" else reserve(root,key)

        def compose(release, *args):
            directory = home / "releases" / release["directory"]
            env_file = base_path / "shared.env"
            options = ["--env-file",str(env_file)] if env_file.is_file() else []
            return subprocess.run(["docker","compose",*options,"-p",group,"-f",release["compose"],*args],
                cwd=directory,env=dict(os.environ,SELFTEST_PORT=str(port),SELFTEST_HOME=str(home),
                    SELFTEST_BASE_HOME=str(base_path),SELFTEST_BASE_NETWORK=base["network"] if base else ""),
                capture_output=True,text=True,timeout=300,check=True).stdout

        def start(release):
            compose(release,"up","-d","--build","--remove-orphans")
            for _ in range(30):
                try:
                    with urllib.request.urlopen("http://127.0.0.1:"+str(port)+release["health"],timeout=2) as r:
                        if 200 <= r.status < 300:
                            return
                except OSError:
                    pass
                time.sleep(1)
            raise ValueError("后端健康检查失败")

        def status():
            if not current:
                return dict(state,healthStatus="尚未部署",services=[],base=base,baseError=base_error)
            services=[]
            try:
                raw=compose(current,"ps","--all","--format","json").strip()
                rows=json.loads(raw) if raw.startswith("[") else [json.loads(line) for line in raw.splitlines()]
                services=[dict(service=row.get("Service",""),state=row.get("State","unknown"),health=row.get("Health","")) for row in rows]
                with urllib.request.urlopen("http://127.0.0.1:"+str(port)+current["health"],timeout=3) as response:
                    healthy=200 <= response.status < 300
                return dict(state,services=services,healthStatus="正常" if healthy else "健康检查失败",base=base,baseError=base_error)
            except (OSError,ValueError,subprocess.SubprocessError):
                return dict(state,services=services,healthStatus="服务不可用",base=base,baseError=base_error)

        if op == "status":
            return status()

        if op == "logs":
            if not current:
                return {"logs": state.get("error","尚无运行记录")}
            return {"logs":compose(current,"logs","--no-color","--tail","80")[-16000:]}
        if op == "rollback":
            if not current or current["task"] != request["task"] or current["directory"] != request.get("expected"):
                raise ValueError("当前部署已变化，请刷新后核对")
            release = state.get("previous")
            if not release:
                raise ValueError("没有可回滚的发布")
        elif op == "deploy":
            releases = home / "releases"
            releases.mkdir(exist_ok=True)
            directory = Path(tempfile.mkdtemp(prefix=request["sha"][:12]+"-",dir=releases))
            release = dict(directory=directory.name,task=request["task"],title=request["title"],
                sha=request["sha"],compose=request["compose"],health=request["health"])
            try:
                unpack(sys.stdin.buffer,directory)
                config = json.loads(compose(release,"config","--format","json"))
                allowed = request.get("appServices", ["backend","frontend"])
                if not allowed or not set(config["services"]).issubset(allowed):
                    raise ValueError("个人 Compose 只能包含项目配置中的应用服务")
                if not any(n.get("external") and n.get("name")==base["network"] for n in config.get("networks",{}).values()):
                    raise ValueError("应用 Compose 须接入 base 的外部网络")
                ports = [p for service in config["services"].values() for p in service.get("ports",[])]
                if len(ports)!=1 or str(ports[0].get("published"))!=str(port) or ports[0].get("protocol","tcp")!="tcp":
                    raise ValueError("Compose 须仅发布一个核心 TCP 端口，主机端口使用 ${SELFTEST_PORT}")
                validate_isolation(config,group,directory,home,base["network"])
            except Exception:
                shutil.rmtree(directory)
                raise
        else:
            raise ValueError("未知部署操作")
        # Record intent before replacing containers so an interrupted switch is visible.
        state.update(port=port,pending=release,error="")
        write(statefile,state)
        try:
            start(release)
        except Exception as exc:
            message = "部署失败：" + str(exc)
            try:
                if current:
                    start(current)
                    message += "；已恢复上一版本"
                else:
                    compose(release,"down")
                state.pop("pending",None)
            except Exception:
                message += "；恢复失败，请核对容器状态"
            state["error"] = message
            write(statefile,state)
            raise ValueError(message)
        state.update(current=release,previous=current,error="")
        state.pop("pending",None)
        write(statefile,state)
        current=release
        return status()


if __name__ == "__main__":
    os.umask(0o007)
    try:
        print(json.dumps(execute(json.loads(base64.b64decode(sys.argv[1])))))
    except Exception as error:
        print(str(error),file=sys.stderr)
        sys.exit(1)
