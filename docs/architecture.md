# 研发 AI 协作工作台

## 状态机

`待分析 → 执行中 → 测试中 → 已完成`。任何阶段可进入 `等待人工确认` 或 `失败`。
Bug 自动修复使用 `attempts <= 2`；第三次失败必须转人工。

## Checkpoint

- 自动：读取飞书、分析、创建非生产分支、运行本地测试、生成证据。
- 人工：修改飞书字段、发消息、更新/合并 PR、共享或生产部署、测试失败后的重新设计。
- 飞书字段当前只读。需要变更时生成待确认事件，给姚劲发送询问并以 `externalId + checkpoint` 幂等轮询；超时保持暂停。

## 7×24 调度

`services/orchestrator.mjs` 是无状态 HTTP 入口，数据写入可挂载目录；生产部署建议在 115 上使用 Docker Compose，并由 webhook + 定时轮询共同触发。GitHub/Feishu/DSH/Codex 均应在 adapter 层实现，adapter 不直接绕过 checkpoint。
