# 列表直接开始（0.5.0）

任务行新增独立操作列，支持“查看设计”和“直接开始”。任务标题仍可打开设计详情，窄屏操作换行展示。已完成任务、存在人工确认点的任务不能直接启动。

## 提交流程

1. 用户点击后调用 `task.prepare`，读取项目当前分支的 `HEAD`，创建 `workbench/<任务 ID>` 分支和独立 worktree。主仓库存在其他未提交内容不阻断任务启动。直接模式不要求先写设计或归档。
2. 客户端调用 DSH `service.ensureSession({folder, sessionId})`，由宿主创建正确归属与目录的会话；不使用开场草稿，不在页面加载时发送。
3. `task.dispatch` 检查 run ID、任务关联、宿主持久会话归属、实际工作目录、Agent 空闲和 skill 可用性。
4. 先持久保存 `dispatching`，再通过 `agent.inject` 注入注册的 skill 和任务资料，使用 `agent.followup` 唤醒原生 Agent。资料与直接用户消息分离，飞书正文中的斜线命令不触发其他 skill。
5. 保存 `submitted`、Session ID 和开发阶段，列表改为“查看会话”。提交状态只表示已投递，不表示开发完成或验收通过。

准备、会话创建失败时保留已创建环境供继续提交。校验失败时不发送；投递结果不确定时保留 `dispatching` 和错误，显示待核对，禁止盲目重发。重启不会自动重复执行。该状态可打开关联原生会话核对；当前没有自动对账或强制重试入口。

Skill 位于 `dsh/skills/rd-task-execute/SKILL.md`，由插件通过 `ctx.skills.register()` 注册，遵循项目约束，在关联会话持续实施、测试并报告。无需设计批准；必要的原生确认仍需用户处理。不自动改变飞书业务状态、合入、推送或清理环境。执行会话结束不自动代表业务任务完成。

## 验证与限制

- 后端 14 项测试：真实临时 Git worktree、跳过设计、会话与 skill 提交、重复投递、重载、失败保留、宿主归属/目录/忙闲校验，以及原有飞书、设计和确认流程。
- 浏览器通过真实本地 store 与模拟宿主接口验证：按钮提交、正确 worktree 传参、查看会话、刷新无重复发送、多项目/版本、窄屏；没有执行真实业务任务。
- 使用宿主实际 `dsh-llm` / `dsh-skill` 模块验证消息构造与 skill 渲染 API；skill 通过 quick_validate。
- 原生升级未完成：`cua-driver get_window_state` 返回 `Accessibility permission not granted`。已停止 GUI 操作；未卸载现有插件，未改写宿主 profile。原生真实 Agent 执行待安装后验收。
