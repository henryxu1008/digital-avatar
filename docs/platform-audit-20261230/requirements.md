# 需求基线逐项对照

> 这是改造前的审计基线。当前状态和未开放的操作见 [P0 实施与回归记录](p0-implementation.md)。旧入口代码及原始行号可在本地版本 `f449118` 核对。

[下一阶段计划](README.md) · [上游页面清单](pages.md) · 本地实现 `8c72637` · 2026-12-30

按[仓库需求基线](../requirements-baseline.md#L16)的 91 条技术要求及 8 条服务要求排序。★、▲ 沿用原标记。这张表盘点可复用的实现，包括现有分支的独立工作台、工具和服务。**上游原页面是否接通一律以[逐页清单](pages.md)为准**。需求中缺少上游界面的部分只记录后台依赖和待确认事项，不另行设计界面。

**主链**表示条款核心路径已有代码，**部分**表示仍有功能或范围缺口，**待接**表示关键环节缺正式接入，**另验**表示主要结论依赖专项或外部验证，**交付**表示由实施或责任单位提供材料。主链 2、部分 70、待接 7、另验 12、交付 8。未评定合同通过率，未开展现场验收。

## 总体与架构

| 编号 | 需求 | 状态 | 首要任务 | 当前覆盖与待办 | 分支依据 |
|---|---|---|---|---|---|
| 1.1 | 基本要求 | 部分 | [B2 教师出题与学生作答](README.md#b2) | 已有课程、作业和实验。三门目标课程需逐课绑定助教、教学内容与实训模板。 | [App.tsx L260](../../archive/pre-upstream-pages/src/remote-teaching/App.tsx#L260) |
| 1.2 | 预期目标 | 部分 | [B2 教师出题与学生作答](README.md#b2) | 课程、分身、问答各有服务。缺课程助教版本、主分身及学生学习计划之间的对应。 | [course-assistant-settings.tsx L13](../../src/course-assistant-settings.tsx#L13) |
| ★1.3 | 平台角色 | 部分 | [A1 原入口与学校身份](README.md#a1) | 已分角色和逐请求判权。独立管理应用只挂市场，纯审核员无法通过教学身份接口。 | [main.tsx L4](../../archive/pre-upstream-pages/market-admin/main.tsx#L4) · [api.ts L92](../../server/teaching/api.ts#L92) |
| 2.1 | 总体架构 | 部分 | [A1 原入口与学校身份](README.md#a1) | 已有类型化教学接口和任务游标。上游桌面与移动布局都要从原入口验证，替代工作台不计入接通。 | [api.ts L123](../../server/teaching/api.ts#L123) · [task-stream.ts L38](../../src/task-stream.ts#L38) |
| 2.2 | 技术栈 | 部分 | [C1 个人资料与原件](README.md#c1) | 项目已用 Hono、PG、Redis、BullMQ、MinIO SDK。检索用 MiniSearch 与可选本地向量，未见正式 pgvector 索引。 | [package.json](../../package.json) · [resource-search.ts L73](../../server/teaching/resource-search.ts#L73) |
| ▲2.3 | 模型接入 | 部分 | [A3 模型与场景路由](README.md#a3) | 多个协议与目录已实现。仍需统一路由发布、节点回执和供应商逐家能力核对。 | [platform-model-sync.ts L37](../../src/platform-model-sync.ts#L37) · [skill-gateway.mjs L1275](../../server/skill-gateway.mjs#L1275) |
| ▲2.4 | 本地模型 | 部分 | [A3 模型与场景路由](README.md#a3) | 可接本机模型。未证实三款模型覆盖，敏感课程策略需在实际派发和回退时强制执行。 | [model-routing-panel.tsx L99](../../src/model-routing-panel.tsx#L99) · [skill-gateway.mjs L42](../../server/skill-gateway.mjs#L42) |
| ▲2.5 | 智能体内核 | 部分 | [C3 工具委派与执行](README.md#c3) | 现有最多 24 个预排步骤、三层依赖，一次计量派发。缺模型驱动的多轮工具决策和各步恢复。 | [agent-plan.ts L7](../../server/teaching/agent-plan.ts#L7) · [agent-runtime.ts L98](../../server/teaching/agent-runtime.ts#L98) |
| 2.6 | 异步任务 | 部分 | [C4 Studio 批次与作品](README.md#c4) | 会话与 Studio 有独立消费者或队列。记忆蒸馏、摘要、部分浏览器生成还要共用任务回执。 | [conversation-worker.mjs](../../server/conversation-worker.mjs) · [studio-batch.ts L3](../../server/teaching/studio-batch.ts#L3) |
| ▲2.7 | 部署方式 | 另验 | 本轮范围外 | 已有依赖与容量演练清单。全栈双形态私有化、离线模型与执行镜像需单独核对。 | [compose.dependencies.yaml](../../deploy/compose.dependencies.yaml) · [pilot-capacity.compose.yaml](../../deploy/pilot-capacity.compose.yaml) |
| ▲2.8 | 统一认证 | 部分 | [A1 原入口与学校身份](README.md#a1) | OIDC、名册快照与增量已有。原组织编辑仍在本机，接入时区分数据来源、允许变更的字段和版本冲突。 | [school-login.mjs L145](../../server/school-login.mjs#L145) · [roster.ts L119](../../server/teaching/roster.ts#L119) |
## 学习、Studio 与教学

| 编号 | 需求 | 状态 | 首要任务 | 当前覆盖与待办 | 分支依据 |
|---|---|---|---|---|---|
| 3.1.1 | 课程助教分身 | 部分 | [B2 教师出题与学生作答](README.md#b2) | 课程受众和通用会话不足以固定一课一助教。须绑定教材、章节、问答及引用版本。 | [course-assistant-settings.tsx L13](../../src/course-assistant-settings.tsx#L13) · [market.ts L34](../../server/teaching/market.ts#L34) |
| ▲3.1.2 | 学习场景 | 待接 | [B2 教师出题与学生作答](README.md#b2) | 预习、答疑、复习、辅导和冲刺已有前端定义，需按课程版本在服务端调用。 | [learning-scenes.ts L5](../../src/learning-scenes.ts#L5) |
| 3.1.3 | 个性化学习推荐 | 部分 | [B3 学情、复习与干预](README.md#b3) | 有统计、预警和复测。个人错题复习进度与跨课推荐未接校园首页。 | [study-review.ts L76](../../src/study-review.ts#L76) · [Study.tsx](../../archive/pre-upstream-pages/src/remote-teaching/Study.tsx) |
| 3.1.4 | 欢迎语与行为配置 | 待接 | [B2 教师出题与学生作答](README.md#b2) | 名称、欢迎语和行为开关需成为有授权范围的课程配置，派发时检查站点策略。 | [course-assistant-settings.tsx L13](../../src/course-assistant-settings.tsx#L13) |
| 3.2.1 | 三栏工作区 | 待接 | [B2 教师出题与学生作答](README.md#b2) | 原三栏已存在。需在原选材、会话和 Studio 操作中保持同一份授权学习上下文。 | [main.tsx L1062](../../src/main.tsx#L1062) · [App.tsx L265](../../archive/pre-upstream-pages/src/remote-teaching/App.tsx#L265) |
| 3.2.2 | 来源管理 | 部分 | [C1 个人资料与原件](README.md#c1) | 可选已授权资源和原件引文。补课程教材版本、书籍章节、多来源选择的接续。 | [agent-runtime.ts L47](../../server/teaching/agent-runtime.ts#L47) |
| 3.2.3 | 多格式预览 | 部分 | [C1 个人资料与原件](README.md#c1) | 有原件读取、文本解析和部分媒体预览。需分格式确认受权在线预览及撤权后关闭。 | [ResourceRead.tsx L10](../../archive/pre-upstream-pages/src/remote-teaching/ResourceRead.tsx#L10) · [ConversationMedia.tsx L10](../../archive/pre-upstream-pages/src/remote-teaching/ConversationMedia.tsx#L10) |
| 3.2.4 | 学习笔记 | 部分 | [C1 个人资料与原件](README.md#c1) | 有私人笔记资源。补一键摘录、章节归档、引文版本和原件失效处理。 | [main.tsx L1088](../../src/main.tsx#L1088) · [agent-materials.ts L65](../../server/teaching/agent-materials.ts#L65) |
| ▲3.3.1 | 资源类型 | 部分 | [C4 Studio 批次与作品](README.md#c4) | 校园挂载生成入口只有自测和闪卡。已有导图与课件能力可复用，播客、信息图和卡片等要对齐。 | [StudioArchive.tsx L63](../../archive/pre-upstream-pages/src/remote-teaching/StudioArchive.tsx#L63) · [studio-task-runner.tsx L67](../../src/studio-task-runner.tsx#L67) |
| 3.3.2 | 批量生成 | 部分 | [C4 Studio 批次与作品](README.md#c4) | 服务端有批次生成和任务找回。统一章节计划、单项失败原因、重试与结果未知处理。 | [studio-batch-client.ts L254](../../src/studio-batch-client.ts#L254) · [studio-batch.ts](../../server/teaching/studio-batch.ts) |
| 3.3.3 | 交互式预览 | 部分 | [C4 Studio 批次与作品](README.md#c4) | 已有做题、闪卡及交互式导图组件。核对掌握状态、跨设备重开和来源变更。 | [PublishedStudio.tsx](../../src/remote-teaching/PublishedStudio.tsx) · [studio-map.tsx](../../src/studio-map.tsx) |
| 3.3.4 | 生成模板 | 部分 | [C4 Studio 批次与作品](README.md#c4) | 作品归档有模板与版本，仍要统一生成参数、范围、难度和产物结构。 | [StudioArchive.tsx L255](../../archive/pre-upstream-pages/src/remote-teaching/StudioArchive.tsx#L255) · [studio-archive.ts](../../server/teaching/studio-archive.ts) |
| 3.4.1 | 语音输入 | 待接 | [C2 记忆、声音与多模态](README.md#c2) | 录音和语音控件不等同校内 ASR。补本地识别、用户校订、确认提交。 | [conversation-voice-controls.tsx](../../src/conversation-voice-controls.tsx) · [ConversationMedia.tsx](../../archive/pre-upstream-pages/src/remote-teaching/ConversationMedia.tsx) |
| 3.4.2 | 语音合成 | 部分 | [C2 记忆、声音与多模态](README.md#c2) | 有受管合成及设备朗读。缺同一身份下的播客配音、授权媒体保存和跨设备读取。 | [market-media-confirm.tsx L29](../../src/market-media-confirm.tsx#L29) · [ConversationMedia.tsx L100](../../archive/pre-upstream-pages/src/remote-teaching/ConversationMedia.tsx#L100) |
| 3.4.3 | 声音克隆 | 部分 | [C2 记忆、声音与多模态](README.md#c2) | 已有私人音色服务。改用校园分身标识，补授权有效期、撤回和多节点一致性。 | [avatar-voice.mjs L73](../../server/avatar-voice.mjs#L73) · [avatar-api.ts L7](../../shared/avatar-api.ts#L7) |
| 3.4.4 | 多模态输入 | 部分 | [C2 记忆、声音与多模态](README.md#c2) | 附件和媒体预览已接。需明确模型能否读取、选哪些内容及计费，补结构化卡片。 | [ConversationChoices.tsx L86](../../archive/pre-upstream-pages/src/remote-teaching/ConversationChoices.tsx#L86) · [general-conversation-pane.tsx L117](../../src/general-conversation-pane.tsx#L117) |
| 3.4.5 | 流式交互 | 部分 | [C5 会话与小组检索](README.md#c5) | 服务端已解析模型 SSE，任务可按事件序号恢复。原对话还要对接续读、工具及产物事件。 | [openai-stream.mjs](../../server/openai-stream.mjs) · [task-stream.ts L38](../../src/task-stream.ts#L38) |
| 3.5.1 | 课程资料 | 部分 | [B1 课程资料与问答发布](README.md#b1) | P2 可断点上传 500 MB。正式教学班缺教师投放原件、处理进度和撤回。 | [ResourceEditor.tsx L112](../../archive/pre-upstream-pages/src/remote-teaching/ResourceEditor.tsx#L112) · [ResourceReview.tsx L127](../../archive/pre-upstream-pages/src/remote-teaching/ResourceReview.tsx#L127) |
| 3.5.2 | 问答库 | 部分 | [B1 课程资料与问答发布](README.md#b1) | 学生有标准问答、向教师提问。补标签、修订、停用和审核发布，联合文档检索。 | [main.tsx L1057](../../src/main.tsx#L1057) · [Learning.tsx L53](../../archive/pre-upstream-pages/src/remote-teaching/Learning.tsx#L53) |
| 3.5.3 | AI出题与批阅 | 部分 | [B2 教师出题与学生作答](README.md#b2) | 已有 AI 批阅建议和教师复核。AI 题目从教师本机草稿到正式组卷有断点。 | [teacher-teaching-workspace.tsx L310](../../src/teacher-teaching-workspace.tsx#L310) · [Forms.tsx L110](../../archive/pre-upstream-pages/src/remote-teaching/Forms.tsx#L110) |
| 3.5.4 | 学生学情分析 | 部分 | [B3 学情、复习与干预](README.md#b3) | 有学生、班级趋势和预警。补跨班汇总、指标定义及受权导出。 | [Study.tsx](../../archive/pre-upstream-pages/src/remote-teaching/Study.tsx) · [Alerts.tsx](../../archive/pre-upstream-pages/src/remote-teaching/Alerts.tsx) |
| 3.5.5 | 教学干预 | 部分 | [B3 学情、复习与干预](README.md#b3) | 个人与班级干预、反馈及复测可用。未串联助教策略和完整推荐页。 | [Interventions.tsx](../../archive/pre-upstream-pages/src/remote-teaching/Interventions.tsx) |
| 3.5.6 | 助教配置 | 待接 | [B2 教师出题与学生作答](README.md#b2) | 建立课程设置修订，提交新请求时固定版本，紧急撤权仍实时检查。 | [main.tsx L1044](../../src/main.tsx#L1044) · [course-assistant-settings.tsx L13](../../src/course-assistant-settings.tsx#L13) |

## 分身、知识与记忆

| 编号 | 需求 | 状态 | 首要任务 | 当前覆盖与待办 | 分支依据 |
|---|---|---|---|---|---|
| 3.6.1 | 分身创建 | 部分 | [C1 个人资料与原件](README.md#c1) | 校园已有文本分身和修订。补头像、主分身、可见性与长期记忆关系。 | [PrivateAvatars.tsx](../../archive/pre-upstream-pages/src/remote-teaching/PrivateAvatars.tsx) · [avatar-transfer.ts L9](../../src/avatar-transfer.ts#L9) |
| 3.6.2 | 人格设定Soul | 部分 | [C1 个人资料与原件](README.md#c1) | 有人格文本与分层装配。补完整结构字段和编辑、迁移时的语义对齐。 | [avatar-personality.ts](../../src/avatar-personality.ts) · [agent-runtime.ts L31](../../server/teaching/agent-runtime.ts#L31) |
| 3.6.3 | 分身主页 | 部分 | [D2 原广场、商品及经营](README.md#d2) | 新市场分享的是审核版本。分身主页、限时访问与按人授权需单独约定，旧凭据不沿用。 | [service-market-route.ts L9](../../src/service-market-route.ts#L9) · [avatar-homepage.tsx](../../src/avatar-homepage.tsx) |
| 3.6.4 | 多智能体协作 | 部分 | [C3 工具委派与执行](README.md#c3) | 依赖树已有深度预算和环检测。缺具有独立上下文的真实子任务、调用白名单和错误回传。 | [agent-plan.ts L7](../../server/teaching/agent-plan.ts#L7) · [agent-runtime.ts L64](../../server/teaching/agent-runtime.ts#L64) |
| 3.6.5 | 群聊 | 部分 | [C5 会话与小组检索](README.md#c5) | 正式群聊有成员和消息授权。旧小组、多分身分工与角色扮演尚未统一。 | [conversations.ts L153](../../server/teaching/conversations.ts#L153) · [class-groups.ts L9](../../src/class-groups.ts#L9) |
| 3.7.1 | 知识库管理 | 部分 | [C1 个人资料与原件](README.md#c1) | 已有个人和官方库、分片与挂载。补旧原件、分身关系、归档和索引清理的全量跟踪。 | [LibraryCatalog.tsx L19](../../archive/pre-upstream-pages/src/remote-teaching/LibraryCatalog.tsx#L19) · [resource-file-store.ts L19](../../server/teaching/resource-file-store.ts#L19) |
| 3.7.2 | 多引擎检索 | 主链 | [C1 个人资料与原件](README.md#c1) | 已有全文与可选向量并行、结果融合及降级标记。未装向量资产时不能计为双路召回。 | [resource-search.ts L97](../../server/teaching/resource-search.ts#L97) · [resource-search.ts L136](../../server/teaching/resource-search.ts#L136) |
| 3.7.3 | 引用透出 | 部分 | [C1 个人资料与原件](README.md#c1) | 有资源标识、修订号、片段和位置。补章节定位、原件预览与跨页面重验。 | [resource-search.ts L149](../../server/teaching/resource-search.ts#L149) · [agent-runtime.ts L47](../../server/teaching/agent-runtime.ts#L47) |
| 3.7.4 | 知识库运维可视 | 部分 | [C1 个人资料与原件](README.md#c1) | 已有处理状态和来源。补命中统计、异常队列及多版本索引核对。 | [ResourceRead.tsx L10](../../archive/pre-upstream-pages/src/remote-teaching/ResourceRead.tsx#L10) |
| 3.7.5 | 私域笔记 | 部分 | [C1 个人资料与原件](README.md#c1) | 已要求显式选取私人笔记。仍需贯通旧笔记入库的授权快照和撤销。 | [agent-materials.ts L65](../../server/teaching/agent-materials.ts#L65) |
| 3.8.1 | 记忆体系 | 部分 | [C2 记忆、声音与多模态](README.md#c2) | 旧服务有向量记忆。校园按次同意读取笔记，未共用跨会话记忆、摘要与蒸馏。 | [memory-service.mjs L222](../../server/memory-service.mjs#L222) · [agent-materials.ts L65](../../server/teaching/agent-materials.ts#L65) |
| 3.8.2 | 记忆引擎 | 部分 | [C2 记忆、声音与多模态](README.md#c2) | 独立服务能校验模型及重建。需共享持久化、可切换的检索适配与一致性检查。 | [memory-service.mjs L161](../../server/memory-service.mjs#L161) |
| 3.8.3 | 记忆可观测 | 部分 | [C2 记忆、声音与多模态](README.md#c2) | 旧端有查看和治理。校园缺主人开关、授权管理员、向量和缓存同步删除的证据。 | [main.tsx L1084](../../src/main.tsx#L1084) · [main.tsx L1094](../../src/main.tsx#L1094) |

## 工具、市场、实训与治理

| 编号 | 需求 | 状态 | 首要任务 | 当前覆盖与待办 | 分支依据 |
|---|---|---|---|---|---|
| 3.9.1 | 技能体系 | 部分 | [C3 工具委派与执行](README.md#c3) | 已能保存技能包、读取说明。内置、HTTP、脚本、子智能体及 MCP 要共用工具授权、配额和回执。 | [platform-mcp.ts L109](../../src/platform-mcp.ts#L109) · [agent-runtime.ts L86](../../server/teaching/agent-runtime.ts#L86) |
| ★3.9.2 | 沙盒环境 | 部分 | [C3 工具委派与执行](README.md#c3) | 浏览器 QuickJS 和隔离执行服务均有基础。补校园任务身份、临时与持久工作区及授权回收。 | [skill-remote-runner.ts L5](../../src/skill-remote-runner.ts#L5) · [skill-execution-service.mjs](../../server/skill-execution-service.mjs) |
| ★3.9.3 | 沙盒自托管 | 部分 | [C3 工具委派与执行](README.md#c3) | 存在自托管节点和浏览器镜像。校内镜像、依赖和目标软硬件适配仍需外部验证。 | [skill-browser.Dockerfile](../../server/skill-browser.Dockerfile) · [learning-execution-integration.md](../../docs/learning-execution-integration.md) |
| 3.9.4 | 产物工作区 | 部分 | [C3 工具委派与执行](README.md#c3) | 执行服务有文件记录。缺自动收集、归属和会话中可撤回的作品链接。 | [execution-store.mjs L22](../../server/execution-store.mjs#L22) · [execution-panel.tsx](../../src/execution-panel.tsx) |
| ▲3.9.5 | 开放API | 部分 | [E3 外部集成与审计](README.md#e3) | 市场开放调用已有签名、额度、幂等和撤权。旧独立网关与统一 API 目录、外部通道还未打通。 | [market-gateway.mjs L180](../../server/market-gateway.mjs#L180) · [open-console.tsx L15](../../src/open-console.tsx#L15) |
| 3.9.6 | 第三方智能体 | 部分 | [E3 外部集成与审计](README.md#e3) | 已有独立网关和前端登记能力，缺统一来源登记、数据范围、调用记录和停用联动。 | [open-platform-gateway.mjs L232](../../server/open-platform-gateway.mjs#L232) · [gateway-client-panel.tsx L104](../../src/gateway-client-panel.tsx#L104) |
| 3.10.1 | 智能体门户 | 部分 | [D2 原广场、商品及经营](README.md#d2) | 市场目录和授权可用。补可维护的公共分类、品牌及官方目录。 | [resource-product-management.tsx L24](../../src/resource-product-management.tsx#L24) · [service-market.tsx L158](../../archive/pre-upstream-pages/src/service-market.tsx#L158) |
| 3.10.2 | 信息维护 | 部分 | [D2 原广场、商品及经营](README.md#d2) | 师生服务已有版本化发布。补官方商品、图标、展示位置、分类和历史映射。 | [market.ts L34](../../server/teaching/market.ts#L34) |
| 3.10.3 | 调用管控 | 部分 | [C3 工具委派与执行](README.md#c3) | 已检查服务版本、买家和挂载。多智能体的每层委派仍需限制可调用能力和预算。 | [market-calls.ts L14](../../server/teaching/market-calls.ts#L14) · [agent-plan.ts L7](../../server/teaching/agent-plan.ts#L7) |
| 3.10.4 | 评价反馈 | 部分 | [D2 原广场、商品及经营](README.md#d2) | 市场支持评价和跟进。补按版本统计、反馈归属和有权限的回访。 | [market-operations.tsx L10](../../archive/pre-upstream-pages/src/market-operations.tsx#L10) · [market-operations.ts L165](../../server/teaching/market-operations.ts#L165) |
| 3.10.5 | 社区与作品 | 待接 | [A2 作品送审与策略](README.md#a2) | 共享库已有来源、审核、评论、收藏。需适配原社区与访客的身份、可信来源登记和撤回回读。 | [community-postgres.mjs L18](../../server/community-postgres.mjs#L18) · [main.tsx L1126](../../src/main.tsx#L1126) |
| 3.10.6 | 运营实训 | 部分 | [D2 原广场、商品及经营](README.md#d2) | 已有留资、周报、报价与模拟交付或退款。确认关联已有调用，补多 SKU 履约及历史查单。实训不扣真实积分。 | [market-operations.tsx L87](../../archive/pre-upstream-pages/src/market-operations.tsx#L87) · [market-operations.ts L362](../../server/teaching/market-operations.ts#L362) |
| 3.10.7 | 国际化 | 部分 | [E1 站点与个人设置](README.md#e1) | 有翻译表与语言切换。校园仍有固定中文，需覆盖错误、状态、时间和数值。 | [ui-translations.ts](../../src/ui-translations.ts) · [Campus.tsx L34](../../archive/pre-upstream-pages/src/remote-teaching/Campus.tsx#L34) |
| 3.11.1 | 实验项目库 | 部分 | [B4 分组与实验](README.md#b4) | 有实验库、改造与课程执行基础。逐项核对 E01–E20 的指导书、数据、验收标准和发布版本。 | [ExperimentPlan.tsx](../../archive/pre-upstream-pages/src/remote-teaching/ExperimentPlan.tsx) · [requirements-baseline.md L135](../../docs/requirements-baseline.md#L135) |
| 3.11.2 | 实训资源保障 | 部分 | [B4 分组与实验](README.md#b4) | 有发布与验收记录。需补年度人数与个人完成次数台账，容量另验。 | [experiment-commands.ts L95](../../server/teaching/experiment-commands.ts#L95) |
| 3.11.3 | 课程组织 | 部分 | [B4 分组与实验](README.md#b4) | 课表同步、班级和课程积分有正式路径。分组、名单差错处理、跨班额度汇总仍未对齐。 | [class-groups.ts L9](../../src/class-groups.ts#L9) · [CampusCredit.tsx L129](../../archive/pre-upstream-pages/src/remote-teaching/CampusCredit.tsx#L129) |
| 3.12.1 | 积分体系 | 主链 | [D1 钱包与可查账单](README.md#d1) | PG 意图与确认、Redis Lua 和永久证明已接正式交易。浏览器模拟积分不得自动并账。 | [wallet-transactions.mjs](../../server/wallet-transactions.mjs) · [wallet-scripts.mjs](../../server/wallet-scripts.mjs) |
| 3.12.2 | Token计量 | 部分 | [D1 钱包与可查账单](README.md#d1) | 有用量、费率和分成。给原积分及兑换操作补明细、课程额度和回执。 | [market-accrual.mjs](../../server/market-accrual.mjs) · [account-credits.mjs L175](../../server/account-credits.mjs#L175) |
| 3.12.3 | 额度管理 | 部分 | [D1 钱包与可查账单](README.md#d1) | 有余额预留、预算与自动发放。现有账户快照为单余额，需明确赠送、订阅、充值分桶及优先顺序。 | [account-credits.mjs L139](../../server/account-credits.mjs#L139) · [wallet-scripts.mjs](../../server/wallet-scripts.mjs) |
| 3.12.4 | 对账能力 | 部分 | [D1 钱包与可查账单](README.md#d1) | CLI、影子账与回单核对已存在。财务需按业务号查询差异，复核与冲正沿用受控流程。 | [wallet-reconciliation.mjs](../../server/wallet-reconciliation.mjs) · [wallet-audit-cli.mjs](../../server/wallet-audit-cli.mjs) |
| 3.13.1 | 模型管理 | 部分 | [A3 模型与场景路由](README.md#a3) | 有模型目录同步及独立值班授权，缺策略同版生效、管理员并发冲突和可审计回滚。 | [platform-model-sync.ts L37](../../src/platform-model-sync.ts#L37) · [model-worker.ts L42](../../server/teaching/model-worker.ts#L42) |
| 3.13.2 | 运行配置 | 待接 | [A3 模型与场景路由](README.md#a3) | 原全局配置在同源浏览器内生效。需服务端分类、修订、节点确认和未生效提示。 | [runtime-config-panel.tsx L109](../../src/runtime-config-panel.tsx#L109) |
| 3.13.3 | 用户与分身 | 部分 | [A1 原入口与学校身份](README.md#a1) | 普通目录与角色管理在本机，正式校方变更及分身治理需独立授权。市场已含部分工单。 | [directory-management.ts L1](../../src/directory-management.ts#L1) · [market-operations.tsx L10](../../archive/pre-upstream-pages/src/market-operations.tsx#L10) |
| 3.13.4 | 审计与指标 | 部分 | [E2 指标、审计与支持](README.md#e2) | 存在健康检查、部分请求跟踪和服务内审计。缺跨进程链路和统一指标。 | [operations.mjs L69](../../server/operations.mjs#L69) · [operations.tsx L166](../../src/operations.tsx#L166) |
| 3.13.5 | 版本与公告 | 部分 | [E1 站点与个人设置](README.md#e1) | 市场公告可送审，旧富媒体公告及全校师生推送、已读回执未接统一服务。 | [market-operations.tsx L85](../../archive/pre-upstream-pages/src/market-operations.tsx#L85) · [announcement-editor.tsx L133](../../src/announcement-editor.tsx#L133) |

## 非功能、隔离与交付环境

| 编号 | 需求 | 状态 | 首要任务 | 当前覆盖与待办 | 分支依据 |
|---|---|---|---|---|---|
| 4.1 | 并发 | 另验 | 本轮范围外 | 保留旧报告。本轮不测在线数、注册量、课堂容量或持续时间。 | [p6-capacity.md](../../docs/p6-capacity.md) |
| 4.2 | 响应性能 | 另验 | 本轮范围外 | 旧报告记录本机多路响应未达标。不能推断目标环境表现，本轮未复测。 | [p6-shared-state.md](../../docs/p6-shared-state.md) |
| 4.3 | 可用性 | 另验 | 本轮范围外 | 可用率与滚动升级依赖持续观测，本轮不作判断。 | [p6-performance.md](../../docs/p6-performance.md) |
| 4.4 | 前端性能 | 另验 | 本轮范围外 | 代码有延迟加载，首屏资源与窄屏指标需要单独测量。 | [bootstrap.tsx L16](../../archive/pre-upstream-pages/src/bootstrap.tsx#L16) |
| 4.5 | 浏览器兼容 | 另验 | 本轮范围外 | 保留 Playwright 用例，浏览器版本矩阵另行验证。 | [package.json](../../package.json) |
| 4.6 | 可靠性 | 部分 | [E2 指标、审计与支持](README.md#e2) | 部分业务有降级、任务证明和恢复工具。需统一异常码、恢复状态与审计记录。 | [recovery.ts](../../server/teaching/recovery.ts) · [client.ts L51](../../src/remote-teaching/client.ts#L51) |
| ★5.1 | 数据隔离 | 部分 | [A1 原入口与学校身份](README.md#a1) | 正式课程、资源和市场有主体校验。原页、私域资料和独立服务要覆盖授权撤销。 | [db.ts L258](../../server/teaching/db.ts#L258) · [market-actor.ts](../../server/teaching/market-actor.ts) |
| 5.2 | 认证 | 部分 | [A1 原入口与学校身份](README.md#a1) | 学校会话和市场访客认证是不同身份域。旧验证、登录令牌与站点账号需明确归属。 | [school-login.mjs L145](../../server/school-login.mjs#L145) · [market-visitors.mjs L65](../../server/market-visitors.mjs#L65) |
| 5.3 | 内容安全 | 部分 | [A2 作品送审与策略](README.md#a2) | 共享规则、公开审核和市场申诉已有能力。原审核操作缺学校身份适配、结果回读及申诉终审联动。 | [safety-store.mjs L17](../../server/safety-store.mjs#L17) · [safety-panel.tsx L90](../../src/safety-panel.tsx#L90) |
| 5.4 | 提示词安全 | 另验 | [C3 工具委派与执行](README.md#c3) | 已有参考资料分层和结构校验。工具扩展需保留输出校验与执行权限边界，本轮未做专项测评。 | [agent-runtime.ts L31](../../server/teaching/agent-runtime.ts#L31) · [agent-api.ts](../../shared/agent-api.ts) |
| 5.5 | 公开面数据保护 | 部分 | [A2 作品送审与策略](README.md#a2) | 公开作品与交易已有字段投影。原列表、详情、导出和失败提示只返回本人获准查看的字段。 | [community-rules.mjs L11](../../server/community-rules.mjs#L11) · [market-operations.ts L129](../../server/teaching/market-operations.ts#L129) |
| ★5.6 | 等级保护 | 另验 | 本轮范围外 | 等级保护建设、独立测评和整改证明由责任单位提供，本轮不评定。 | [pilot-onsite.md](../../docs/pilot-onsite.md) |
| ★5.7 | 信创国产化 | 另验 | 本轮范围外 | 需按约定国产操作系统、芯片和数据库组合提供适配实证。 | [pilot-onsite.md](../../docs/pilot-onsite.md) |
| 5.8 | 数据主权 | 部分 | [E2 指标、审计与支持](README.md#e2) | 补各存储的数据清单、授权导出和校内留存策略，云端路由需遵守课程边界。 | [pilot-isolation.md](../../docs/pilot-isolation.md) · [pilot-recovery.md](../../docs/pilot-recovery.md) |
| 6.1 | 部署形态 | 另验 | 本轮范围外 | 已有迁移和部分 Compose 清单，尚未据此确认完整双形态部署。 | [compose.dependencies.yaml](../../deploy/compose.dependencies.yaml) |
| 6.2 | 环境要求 | 另验 | 本轮范围外 | 目标软硬件规格和资源余量由现场核实。 | [pilot-capacity.md](../../docs/pilot-capacity.md) |
| 6.3 | 离线运行 | 另验 | 本轮范围外 | 演示与校内实际运行分开记录，缺目标环境离线依赖和真实推理的完整证据。 | [p6-shared-state.md](../../docs/p6-shared-state.md) |
| 6.4 | 开放集成 | 部分 | [E3 外部集成与审计](README.md#e3) | 已有教学契约、教务同步和签名事件。补目标系统映射、兼容策略及回执追踪。 | [school-directory.md](../../docs/school-directory.md) · [market-gateway.mjs L180](../../server/market-gateway.mjs#L180) |
| 6.5 | 知识产权 | 交付 | 本轮范围外 | 核对产品权属、开发成果归属、开源许可及交付版本清单。 | [requirements-baseline.md](../../docs/requirements-baseline.md) |

## 实施服务

| 编号 | 需求 | 状态 | 首要任务 | 当前覆盖与待办 | 分支依据 |
|---|---|---|---|---|---|
| S01 | 部署期限 | 交付 | 本轮范围外 | 部署期限依据实际合同和双方资源核定，本计划不承诺日历工期。 | [requirements-baseline.md](../../docs/requirements-baseline.md) |
| S02 | 质保 | 交付 | 本轮范围外 | 核对质保期间、支持通道、维护范围和责任人。 | [requirements-baseline.md](../../docs/requirements-baseline.md) |
| S03 | 团队 | 交付 | 本轮范围外 | 核对实施、集成、测试和培训人员安排。 | [requirements-baseline.md](../../docs/requirements-baseline.md) |
| S04 | 安装方案 | 交付 | 本轮范围外 | 补安装方案、依赖、验收分工和进度记录。 | [production-deployment.md](../../docs/production-deployment.md) |
| S05 | 质量保证 | 交付 | 本轮范围外 | 将需求、用例、整改与复测挂到同一交付清单。 | [pilot-acceptance.md](../../docs/pilot-acceptance.md) |
| S06 | 培训 | 交付 | 本轮范围外 | 教师、管理员和学生培训分别留教材与考核记录。 | [requirements-baseline.md](../../docs/requirements-baseline.md) |
| S07 | 全量验收 | 交付 | 本轮范围外 | 本轮未做全量验收与现场移交，保留为独立事项。 | [pilot-admission.md](../../docs/pilot-admission.md) |
| S08 | 移动服务 | 部分 | [E2 指标、审计与支持](README.md#e2) | 市场已有工单，预约报修、质保和网点信息尚需正式数据来源。 | [operations-tools.tsx L96](../../src/operations-tools.tsx#L96) · [market-operations.tsx L10](../../archive/pre-upstream-pages/src/market-operations.tsx#L10) |
