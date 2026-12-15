# 研发 AI 协作工作台

这是一个面向个人研发效率的 DSH Workbench MVP。它把飞书任务、GitHub 分支/PR、DSH/Codex 会话和 computer-use 测试放入同一个 checkpoint 状态机。

## 本地验证

```bash
pnpm install --ignore-scripts
pnpm run build
pnpm run pack:check
node services/orchestrator.mjs
curl http://127.0.0.1:18410/health
```

工作台包符合 DSH 插件结构，可在 DSH Desktop 的本地安装入口安装 `.tgz`。当前客户端没有真实凭证时会自动显示 demo 任务；调度服务仍可通过 webhook 接收真实任务。

工作台默认连接 `http://192.168.106.115:18410`，也可以在页面顶部改成其他调度器地址。调度器开启了 CORS，GitHub Actions、Feishu 事件和本地 DSH Desktop 可以共用下面的接口：

- `POST /api/webhooks/feishu`：接收任务事件；Feishu `url_verification` challenge 会原样返回。
- `POST /api/webhooks/github`：校验 `X-Hub-Signature-256`，处理 PR 合并和 workflow 完成事件。
- `POST /api/webhooks/computer-use`：接收 computer-use 测试结果和证据，签名通过后将任务推进到 `已完成` 或 `失败`。
- `POST /api/tasks/:id/triage`：写入 AI 难度/风险分析；低风险、简单且有测试计划的任务自动进入执行，其余进入人工 checkpoint。
- `POST /api/tasks/:id/approve`：人工 checkpoint 放行或拒绝；不会修改飞书字段。
- `POST /api/tasks/:id/run`：checkpoint 放行后调用 Codex 或 Linux DSH runner。

在 app credentials 尚未配置时，可以用当前已授权的用户身份做一次只读联调，不会改飞书字段：

```bash
FEISHU_BRIDGE_MAX_TASKS=3 node scripts/feishu-cli-bridge.mjs
```

bridge 只执行 `lark-cli base +record-list`，然后把筛选出的姚劲任务送入调度器 webhook；7×24 场景仍应使用服务器上的 app credentials 和定时同步。

## 服务器部署

复制 `config.example.env` 为 `.env`，填入环境变量后在 Linux 服务器执行 `docker compose up -d`。不要将 token、密码或飞书 app secret 写进仓库。

115 上的服务已经部署并保持 `RD_EXECUTION_ENABLED=false`。Linux DSH 运行在 `dsh-web` 容器中，开启执行后 runner 使用 `ssh 115 docker exec dsh-web dsh --profile headless ...`；Codex runner 则通过 `CODEX_SSH_HOST` 指向提供 `codex exec` 的机器。要启用真实飞书只读同步，需要在服务器私有 `.env` 填入 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`，确认 `FEISHU_BASE_TOKEN`、`FEISHU_TABLE_ID` 和 `FEISHU_OWNER_OPEN_ID` 后设置 `FEISHU_SYNC_ENABLED=true`。需要人工评审时，服务通过 Feishu 私信询问 `HUMAN_CHECKPOINT_OPEN_ID`，轮询“批准/同意/继续”或“拒绝/暂停”；超时保持暂停。

## 当前安全边界

飞书默认只读；合并 PR、部署、发消息和字段写入都必须由 checkpoint 放行。字段需要变更时先询问姚劲并轮询结果，超时不自动继续。
