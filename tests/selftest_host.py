import concurrent.futures
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("host", Path(__file__).resolve().parents[1] / "dsh" / "selftest-host.py")
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)


class DeploymentTest(unittest.TestCase):
    def test_allocation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            keys = ["project/alex", "project/lee", "other/alex"] * 4
            with concurrent.futures.ThreadPoolExecutor(6) as pool:
                list(pool.map(lambda key: host.reserve(root,key), keys))
            ports = host.read(root/"ports.json",{})
            self.assertEqual(set(ports),set(keys))
            self.assertEqual(len(set(ports.values())),3)
            self.assertEqual(host.reserve(root,keys[0]),ports[keys[0]])

    def test_archive_boundary(self):
        data=io.BytesIO()
        with tarfile.open(fileobj=data,mode="w") as archive:
            archive.addfile(tarfile.TarInfo("../escape"))
        data.seek(0)
        with tempfile.TemporaryDirectory() as temp, self.assertRaises(ValueError):
            host.unpack(data,Path(temp))

    def test_switch_failure_and_rollback(self):
        request=dict(project="proj",user="alex",task="one",title="one",compose="compose.yml",health="/health")
        active=[]
        def docker(args,**kwargs):
            if args[1:3]==["network","inspect"]:
                return subprocess.CompletedProcess(args,0,"[]")
            if args[1]=="inspect":
                return subprocess.CompletedProcess(args,0,json.dumps([{"Name":"/mysql","State":{"Running":True},"NetworkSettings":{"Networks":{"base-net":{}}}}]))
            directory=kwargs["cwd"].name
            port=kwargs["env"]["SELFTEST_PORT"]
            if "config" in args:
                output=json.dumps({"services":{"backend":{"ports":[{"published":port}]}},"networks":{"base":{"external":True,"name":"base-net"}}})
            else:
                active.append(directory)
                output=""
            return subprocess.CompletedProcess(args,0,output)
        class Healthy(io.BytesIO):
            status=200
        def health(*args,**kwargs):
            if active[-1].startswith("cccc"):
                raise OSError("health failed")
            return Healthy()
        def deploy(root,sha,task):
            data=io.BytesIO()
            with tarfile.open(fileobj=data,mode="w") as archive:
                archive.addfile(tarfile.TarInfo("compose.yml"))
            data.seek(0)
            with patch.object(host.sys,"stdin",type("Stream",(),{"buffer":data})()):
                return host.execute(dict(request,task=task,operation="deploy",sha=sha*40),root)
        with tempfile.TemporaryDirectory() as temp, patch.object(host.subprocess,"run",docker), patch.object(host.urllib.request,"urlopen",health), patch.object(host.time,"sleep"):
            root=Path(temp)
            base=root/"proj"/"base"
            base.mkdir(parents=True)
            (base/"selftest.json").write_text(json.dumps({"network":"base-net","containers":["mysql"]}))
            one=deploy(root,"a","one")
            two=deploy(root,"b","two")
            self.assertEqual(one["port"],two["port"])
            with self.assertRaisesRegex(ValueError,"已恢复"):
                deploy(root,"c","two")
            self.assertEqual(active[-1],two["current"]["directory"])
            with self.assertRaisesRegex(ValueError,"已变化"):
                host.execute(dict(request,operation="rollback",expected=one["current"]["directory"]),root)
            restored=host.execute(dict(request,operation="rollback",task="two",expected=two["current"]["directory"]),root)
            self.assertEqual(restored["current"],one["current"])

    def test_missing_base_prevents_deployment(self):
        with tempfile.TemporaryDirectory() as temp, self.assertRaisesRegex(ValueError,"base 环境未就绪"):
            host.execute(dict(project="proj",user="alex",operation="deploy"),Path(temp))

    def test_shared_database_and_network_are_reused(self):
        config={"services":{"backend":{}},"networks":{"base":{"external":True,"name":"base-net"}}}
        host.validate_isolation(config,"personal",Path("/release"),Path("/user"),"base-net")
        with self.assertRaises(ValueError):
            host.validate_isolation(config,"personal",Path("/release"),Path("/user"),"another")


if __name__ == "__main__":
    unittest.main()
