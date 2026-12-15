# 部署自测

桌面仓库或前端仓库复用已有测试后端时，在项目环境设置填写「已有后端地址」，本机启动使用当前仓库的 npm script。需要通过环境变量传入后端地址时，填写项目实际支持的变量名。仅配置后端连接时可省略 SSH 登录名。后端代码的部署在对应后端 Git 仓库所绑定的项目中执行。

点击「重新部署」可更新已启动的自测环境。本机模式先停止原进程树并等待退出，再使用当前脚本与环境配置启动；服务器模式创建新的 AI 部署请求；联调模式在后端部署成功后重新启动本机前端。执行期间禁止重复提交，进度与错误显示在原任务中。

## 本机 npm 启动

部署自测统一使用「一键自测」。未配置服务器的项目默认本机启动，自动选择 dev、start 或 preview 脚本。可展开「自测配置」修正运行方式和脚本。优先使用任务 worktree，尚未创建 worktree 时使用项目目录。该方式独立于服务器和飞书配置。页面显示 npm 输出和日志中识别到的本机访问地址，可随时停止进程。启动失败时保留错误日志。进程由运行中的 DSH 管理，退出 DSH 会停止这些进程。依赖安装沿用项目自己的安装方式。

配置了服务器与本机前端 script 的项目，默认执行「部署后端并启动本机前端」。一键自测向 AI 提交后端部署请求，后端健康检查通过后，自动将后端地址注入项目配置的环境变量并启动本机前端。已运行且脚本与环境变量一致的前端会复用。后端失败时停止后续步骤，前端启动失败时保留日志及已成功部署的后端信息。

在项目设置的自测部署配置中填写测试服务器、SSH 登录账号、Compose 路径、应用服务名称和 HTTP 健康检查路径。默认服务器为 192.168.106.118。密码保存在 macOS 钥匙串，也支持已有 SSH 密钥。项目目录取 GitHub 仓库名，个人用户名取飞书姓名的无声调拼音。

```text
/opt/selftest/
  ports.json
  bisheng-desktop/
    base/
      selftest.json
      shared.env
      compose.yml
    yaojin/
      deployment.json
      releases/
```

## 公共标准环境

base 由项目维护者部署线上标准版本。个人应用共享其中的数据库、缓存和测试数据。个人部署检查并复用已运行的公共服务。数据库结构修改需要兼容公共环境正在运行的标准版本。

服务器需要 Python 3 和 Docker Compose v2。SSH 用户需要 Docker 权限和 /opt/selftest 的读写权限。多个 SSH 用户可使用共享用户组及 setgid 目录维护端口登记。

将公共组件加入同一个项目级 Docker 网络，在 base/selftest.json 声明网络及依赖容器。

```json
{
  "network": "selftest-bisheng-desktop-base",
  "containers": ["bisheng-base-mysql", "bisheng-base-redis"]
}
```

清单中的容器必须运行、通过已有容器健康检查并接入该网络。公共服务可直接通过 Docker DNS 访问，例如 mysql:3306 和 redis:6379。公共组件无需为个人应用逐一发布主机端口。网络别名由 base Compose 设置。

base/shared.env 提供数据库和缓存连接变量。此文件由服务器维护，部署脚本通过 Compose --env-file 加载。文件内容不会传给 AI，应用 Compose 应显式引用所需变量。

## 仓库自测 Compose

Compose 只包含当前仓库的应用服务。项目配置的应用服务名称默认为 backend frontend，可根据实际仓库修改。前后端通过个人 Compose 默认网络互通，后端另接入 base 的外部网络。

```yaml
services:
  backend:
    image: your-project-runtime:fixed-version
    working_dir: /app
    command: ["your-backend-command"]
    volumes:
      - .:/app:ro
    environment:
      DATABASE_URL: ${DATABASE_URL}
    networks: [default, base]
  frontend:
    image: your-project-frontend:fixed-version
    ports:
      - "${SELFTEST_PORT}:80"
    networks: [default]
networks:
  base:
    external: true
    name: ${SELFTEST_BASE_NETWORK}
```

前端入口应代理后端 API。个人环境只暴露这个 HTTP 入口，健康检查路径也经过该入口访问。仅有后端的仓库可直接发布后端端口。本仓库 compose.selftest.yml 提供后端示例。固定运行镜像复用依赖，代码挂载到容器。需要编译时可使用 Compose build，利用锁文件缓存依赖层。

## 一键部署

在开发与交付的部署自测步骤点击一键部署。工作台向当前任务的 DSH 开发会话发送部署指令，AI 准备自测 Compose、检查应用并提交部署快照，写入带任务、运行、请求 ID 和提交 SHA 的交付标记。工作台识别标记后通过 SSH 执行部署。

脚本先检查 base，再从 Git 提交归档上传代码。/opt/selftest/ports.json 加锁为项目和个人用户分配 20000–20999 的 TCP 端口，同一环境更新时复用端口。发布在独立目录进行，健康检查失败会尝试恢复上一次发布。数据由 base 共用，回滚应用版本不会撤销共享数据库里的数据操作。

页面显示应用状态、共享服务状态、访问地址、当前任务和提交。刷新状态读取真实服务器。日志和回滚使用同一套脚本。AI 准备阶段被中断时，在原会话空闲后使用准备中断后重试。

## 通用命令

```sh
node scripts/selftest.mjs --root "<工作台数据目录>" --task "<任务ID>" status
node scripts/selftest.mjs --root "<工作台数据目录>" --task "<任务ID>" deploy
node scripts/selftest.mjs --root "<工作台数据目录>" --task "<任务ID>" logs
node scripts/selftest.mjs --root "<工作台数据目录>" --task "<任务ID>" rollback --expected "<当前发布目录名>"
```

deploy 部署任务 worktree 的当前已提交快照。回滚的 expected 值从 status 返回的 current.directory 取得，防止其他任务已切换环境后回滚错误的发布。


### 本机启动进度

本机自测区分 starting、preparing、ready、failed、stopped/interrupted。子进程已创建不代表服务启动成功：从 npm 输出识别当前脚本步骤，Web 服务仅在日志中的本机 URL 可访问后显示就绪；桌面项目识别 renderer load-completed 日志并显示“桌面窗口已加载”，不强制要求浏览器 URL。页面每两秒更新耗时、最近输出、错误摘要、日志及访问地址。日志和最后状态保存在工作台本地数据目录，重开后保留；DSH 重启前的进程不自动冒认为仍存活。

子进程保留显式代理配置，macOS 在缺少环境代理时读取系统 HTTP/HTTPS 代理，为支持该能力的 Node 开启 NODE_USE_ENV_PROXY；回环地址及配置的内网后端直连。仅影响自测子进程，不修改系统代理或仓库配置。优先使用独立 Node.js，避免 ELECTRON_RUN_AS_NODE 影响桌面自测。依赖下载失败会显示准备步骤和错误，不显示启动成功。


自测入口只启动/查看当前任务，不跳转项目设置。环境编辑收在“自测配置 → 编辑项目自测配置”内，保存或取消均保留当前任务与步骤。按选定运行方式判断缺项：本机仅要求 npm script，不强制服务器；服务器模式要求 SSH 部署配置，联调模式另需前端脚本和后端变量。仅缺必要配置时展示在当前任务补齐的入口。
