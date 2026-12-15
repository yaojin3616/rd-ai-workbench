# 研发工作台：Multica 借鉴分析与落地方案

日期：2026-11-16。参考项目为 multica-ai/multica（用户所称 mulitca），检视提交 9be1dba7bf5cad298ce1b465aec0cb332580b3a3。依据 README、Runs、Daemon runtimes、Inbox 文档及官方 issue/run 界面截图；没有运行 Multica 的完整生产系统。

## 当前交付边界

恢复了本地工作目录并打包 DSH 工作台。桌面页面已实际打开，成功从 115 的 http://192.168.106.115:18410 读取 5 条已保存任务记录，其中包含 dry-run/smoke 测试数据。记录来自真实 API，不代表五条任务均已真实执行。

安装器仍报告 rd-ai-workbench 原生入口的 `cannot get property "router" without inject`。0.1.3 已移除入口路由访问，0.1.4 补充 router 注入，但同一错误仍出现；原因尚未确认。客户端工作页面可用，不能把它描述成原生插件完整启用成功，更不能保证重启后的完整恢复。不要把重试安装成功写入报告。

真实飞书联调按用户要求暂停。本轮只读取既有调度器记录，没有恢复飞书同步、消息收发或状态回写。

## 定位

飞书继续承载需求和 Bug 的业务信息；GitHub 继续承载代码、PR 和 CI；115 调度器承载持续执行与恢复；DSH Desktop 是个人任务、AI 会话、决策和证据的工作页面。避免额外建设一套团队需求管理系统。

Multica 的关键价值在于任务与执行分离、机器运行时以及人工介入机制。其文档也列出 DSH 与 Codex CLI 支持，因此运行时抽象具有直接参考价值。

## 流程映射

| 可借鉴的机制 | 我们的具体落地 | 当前差距与优先级 |
| --- | --- | --- |
| Issue 与 Run 分离 | 飞书记录对应 task；分析、编码、修复、重试各建 run；run 固定绑定方案版本、工具、机器和 session | lastRun 覆盖不足以审计；P0 |
| Daemon 领取工作 | 115 与虚拟机运行常驻 worker，向调度器报告心跳和能力，在机器本地调用 dsh/codex | 配置的机器名不能证明 CLI 可用；需要真实执行验证；P0 |
| 排队与故障恢复 | 持久化队列、领取租约、幂等键、重连宽限期、取消与分级重试 | 同步 HTTP 执行和 JSON 文件存储缺少可靠并发恢复；P0 |
| 目录互斥 | 按任务建立 git worktree，并在运行时锁定目录；定义清理和保留策略 | 共享仓库直接并发可能冲突；P0。worktree 是我们的增强建议 |
| 人工决策 Inbox | 集中显示待方案确认、待 Review、失败、待验收；普通运行日志折叠 | 确认必须绑定 taskId/runId/checkpointId/方案版本，避免文本子串误判；P0 |
| 完整运行记录 | 展示逐步输出、命令结果、失败原因、变更文件、测试截图、PR 和 CI 链接 | CLI --help 成功只是可调用性检查；尚无完整自动研发验证；P1 |
| Run 完成与任务完成分开 | 编码结束进入待 Review；测试通过进入待验收；负责人接受后任务完成 | 当前 computer-use passed 路径会过早标记完成，应先修正；P0 |
| 运行中干预 | 支持工具能力允许时追加指令、停止、重试；记录操作者和原因 | 不应假设所有 CLI 都支持恢复会话或运行中引导；P1 |

建议状态流：待分析 → 待方案确认 → 排队 → 执行中 → 待 Review → CI/测试中 → 待验收 → 完成。失败、取消和阻塞属于执行状态；业务任务状态单独保存。

## 页面设计

沿用 DSH 外壳，只在工作页面内部组织研发内容，减少重复的侧边导航。

- 顶部：需我处理数量、运行中数量、失败数量、运行环境健康摘要。连接地址放在设置抽屉。
- 左侧窄栏：需我处理、我的任务、运行记录、执行环境。默认进入需我处理。
- 中间主区：列表/看板切换；任务行显示业务阶段、当前执行状态、最近活动、阻塞原因。优先级和执行风险分开。
- 打开任务后：概览、方案、执行、变更与测试四个页签。保留飞书源链接与 GitHub PR 链接；方案按版本保存。
- 右侧可收起面板：当前 run、执行机器、dsh/codex、分支/worktree、心跳与耗时。过去运行默认折叠。
- 决策卡片：展示所批准的具体版本、变更摘要、测试证据，提供确认/退回/补充说明。不能只有一个脱离上下文的“同意”按钮。
- 执行详情：借鉴 Multica 的步骤列表与右侧输入/输出检查器；工具调用默认摘要，失败项突出。时间图、token 和费用统计后置。

Multica 的 issue 截图将任务正文与讨论放中间，属性、PR 和执行记录放右侧；run 截图将步骤与工具输入输出分开。值得沿用信息层级，但个人工作台无需复制团队、成员、全局聊天等入口。

## 实施顺序与验收

1. 修复原生入口启用警告；用干净启动验证插件注册、页面加载和 API 读取。
2. 改造持久化 task/run/checkpoint 与 worker 租约；补齐确认关联和待验收状态。
3. 使用当前仓库做一条隔离分支的真实小任务：分析、方案确认、dsh/codex 执行、PR、GitHub CI、测试证据、人工验收。测试任务不得改真实飞书状态。
4. 在上述闭环基础上实现 Inbox、运行详情、方案版本和环境面板。
5. 执行故障演练：worker 断线、服务重启、重复触发、CLI 登录过期、并发目录冲突；验证不重复执行、不丢任务、不误完成。
6. 用户恢复飞书联调后，再接入真实领取、增量同步和业务状态映射。

24 小时运行应依赖服务端 worker 与进程守护；桌面关闭不停止执行。Docker restart 策略不会仅因 healthcheck unhealthy 自动重启，需要实际退出、外部监督或恢复机制。

## 代码复用边界

Multica LICENSE 是 Apache 2.0 加额外条件，并非无附加限制的 Apache 2.0。组织内部使用允许；面向第三方的托管或商业嵌入有额外商业许可要求，衍生 UI 代码也有品牌保留条件。建议借鉴模型和交互，自行实现页面；本轮未复制其产品代码。

## 参考依据

- https://github.com/multica-ai/multica
- https://github.com/multica-ai/multica/blob/9be1dba7bf5cad298ce1b465aec0cb332580b3a3/apps/docs/content/docs/tasks.mdx
- https://github.com/multica-ai/multica/blob/9be1dba7bf5cad298ce1b465aec0cb332580b3a3/apps/docs/content/docs/daemon-runtimes.mdx
- https://github.com/multica-ai/multica/blob/9be1dba7bf5cad298ce1b465aec0cb332580b3a3/apps/docs/content/docs/inbox.mdx
- https://github.com/multica-ai/multica/blob/9be1dba7bf5cad298ce1b465aec0cb332580b3a3/docs/assets/readme/issue.webp
- https://github.com/multica-ai/multica/blob/9be1dba7bf5cad298ce1b465aec0cb332580b3a3/docs/assets/readme/run.webp
- https://github.com/multica-ai/multica/blob/9be1dba7bf5cad298ce1b465aec0cb332580b3a3/LICENSE
