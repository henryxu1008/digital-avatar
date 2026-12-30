# 统一后端之后，哪些功能还没有接通

2026-12-30 · 数字分身平台 · 源码基线 `8c72637` · [离线筛选表](index.html) · [逐页清单](pages.md) · [99 项需求对照](requirements.md)

**下一阶段先把校园身份、审核入口和教师发布流程接通。** 师生能通过正式后端完成作业、答疑、实验、部分 AI 学习和服务交易。用户仍会在两个工作台看到同名功能，却无法共享修改结果。最先要解决的是哪些账号可以进入、写入到了哪里、另一端能否立即读到和撤回。

## 审计范围

依据 `work/unified-backend-p01-20261230`，涵盖旧审计基线 `829b9c9` 之后的 8 个提交。另一个本地工作区 `work/h-deployment-readiness` 停在 `920dfa5` 且有未提交改动。已对照其变动中的前后端源文件，未合并或改动该工作区。两边 Studio 等实现有差异，以下结论只适用于统一后端分支。未查询线上部署状态。

本次沿页面入口、组件、请求客户端、服务端权限、写入存储和回读逐层静态检查。用 TypeScript 解析入口依赖，再查看条件渲染、开关和业务分支。检查了此前回归的断言范围，未执行构建、运行时回归、压测、付费模型调用或生产发布验收。上轮提交末尾新增的导入保护、运行角色授权及部分撤权逻辑仍待功能回归。

| 页面口径 | 主流程已接 | 部分接入 | 缺正式入口 | 主要写本机 | 独立服务 | 仅开发 | 合计 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 学生 | 3 | 15 | 3 | 2 | 3 | 0 | 26 |
| 教师 | 7 | 20 | 3 | 3 | 3 | 0 | 36 |
| 管理 | 1 | 18 | 4 | 10 | 7 | 1 | 41 |
| 访客 | 1 | 3 | 1 | 0 | 0 | 0 | 5 |
| **合计** | **12** | **56** | **11** | **15** | **13** | **1** | **108** |

按原工作台承诺的功能核对 97 个侧栏项、6 个扩展页、5 条访客路径。同名功能在不同角色各计一次，条件开关按启用后能否到达判定。弹窗、深链及角色子操作记在所属功能内。一个“部分”可能已经有完整文件存储，只缺发布给学生的动作。计数不代表开发完成率。草稿、待确认请求和本地缓存有助于断网恢复，只有业务主记录缺少正式写入和回读才归入本机。

## 先看入口，再判断是否接入

| 使用路径 | 已有正式能力 | 影响范围 |
|---|---|---|
| [普通工作台](../../src/bootstrap.tsx#L24) | 保留丰富页面与演示数据。模型、声音、支付、社区等可按条件连接服务 | `main.tsx` 的课程、目录、配置修改经常只在当前浏览器生效。不能把该组件树直接挂在学校会话下 |
| [校园及远程教学](../../src/teaching-mode.ts#L5) | 同一套 [RemoteTeaching](../../src/remote-teaching/App.tsx#L260)。校园聚焦作业，远程另有实验、答疑、自测、教学资源、图谱、统计、预警和干预 | 学校登录会选择正式入口。校园侧栏没有项目时还需查远程标签、顶部对话框及角色条件。[教学路径](../../src/remote-teaching/routes.ts#L9) |
| [服务市场](../../src/service-market.tsx#L161) | 可浏览、发布、审核、分享、续聊、授权、撤销、运营及按权限结算 | `MARKET_ENABLED` 由服务端[注入](../../server/production.mjs#L305)，也会[替换原菜单](../../src/main.tsx#L814)。访客路径进入新市场，不能沿用旧分享凭据 |
| [独立后台](../../market-admin/main.tsx#L4) | `/admin/` 挂载市场管理应用 | 不含全部旧管理菜单。产品审核、买家作品、学习作品审核和敏感词策略分别有不同数据与权限 |
| [运维与独立工具](../../deploy) | 校方同步、模型值班、账本核对、备份恢复已有服务或命令行 | 需要按职责展示状态及回执。普通工作台的本机备份只覆盖[部分课程配置和工单](../../src/operations-tools.tsx#L45) |

## 应直接保留的后端

- **教学**　[教学路由](../../server/teaching/api.ts#L122)与[请求客户端](../../src/remote-teaching/client.ts#L39)已支持正式作业、答疑、测验、批阅和发布。[课程实验](../../server/teaching/experiment-commands.ts#L95)、[干预复测](../../src/remote-teaching/Interventions.tsx)和[学情预警](../../src/remote-teaching/Alerts.tsx)已有路径。只新增缺失的教师内容编辑与发布能力。
- **分身、资料与会话**　沿用[私人分身](../../src/remote-teaching/PrivateAvatars.tsx)、[分片续传](../../src/remote-teaching/resource-transfers.ts#L70)、[私有文件存储](../../server/teaching/resource-file-store.ts#L19)、[混合检索](../../server/teaching/resource-search.ts#L120)、[会话消费者](../../server/conversation-worker.mjs)和[任务游标恢复](../../src/task-stream.ts#L17)。已经保存的任务应在新设备打开原结果。
- **交易与运营**　保留[统一钱包](../../server/wallet-transactions.mjs)、[服务调用](../../server/teaching/market-calls.ts)、[绩效计提](../../server/market-accrual.mjs)、[结算审批](../../src/market-publication.tsx#L121)及[实训单状态恢复](../../server/teaching/market-operations.ts#L362)。实训报价和模拟退回、作者积分收入、渠道现金退款分别留账。
- **共享存储**　048–050 已提供 PostgreSQL 开放授权、回执、投影、审核版本、学习快照、作品与互动。共享模式需完成[迁移和站点绑定](../p6-shared-state.md)，默认还保留 [local](../../server/deployment-config.mjs#L169)。旧 P5 说明中的 SQLite 路径属于兼容配置。未检查任何实际站点是否已切换。

## 优先级和开发顺序

A 为 P0，先消除登录、权限、内容与重复操作的断点。B、C、D 为 P1，按教学价值和依赖拆批。E 为 P2。任务编号供两份清单回查。**首批建议 A1 → A2，同时独立完成 A4。A3 在课程助教正式接通前完成。** 随后 B1 → B2 先跑通一门课，D1 的只读查账可在 A1 后并行。按功能完成条件排期，未假设人员规模或交付日期。

### P0　先让正式用户进入正确的页面

<a id="a1"></a>

**A1　校园身份与工作台**

- [校方名册](../../server/teaching/roster.ts#L26)接纳 `content:review` 与 `safety:manage`。[工作台启动](../../src/remote-teaching/App.tsx#L442)依赖[教学身份查询](../../src/remote-teaching/client.ts#L50)。[教学入口](../../server/teaching/api.ts#L92)与[账户校验](../../server/teaching/db.ts#L259)只认实验、知识、积分和市场等教学管理角色。仅有审核或策略权限的管理员按当前逻辑会被拒绝。
- 在校方会话上补最小的个人能力查询，先决定展示哪些业务，再按需读取教学 `/me`。保留教学接口各自授权。扩展已有管理入口，复用 [schoolFetch](../../src/school-session.ts#L57) 和[市场域分流](../../src/service-market-client.ts#L43)。旧角色与目录只作本地演示，正式人员、班级和授课关系服从教务，平台单独维护展示偏好及治理授权。
- 完成条件为无课程、纯审核、纯策略、纯运营、教师和学生都能直达各自功能，旧链接刷新不串账号。任一角色撤权或全端退出，其他标签与设备停止读取和提交。不要给审核员附加无关教学权限。

<a id="a2"></a>

**A2　作品送审与策略**

- [旧策略页](../../src/safety-panel.tsx#L89)发送 Bearer，[作品客户端](../../src/community-publication-client.ts#L5)直调请求。[学校登录](../../server/school-login.mjs#L145)要求校园会话头并拒绝 Authorization。仅搬页面或打开 `VITE_CONTENT_SAFETY_SERVER` 仍缺会话适配。
- 将校园任务成品或已授权笔记经服务端登记可信来源，复用[快照、送审、评论和收藏](../../server/community-postgres.mjs#L14)与[规则版本](../../server/safety-store.mjs#L53)。新访客市场与学习作品给出明确入口。当前[校园登录中间件](../../server/production.mjs#L149)也会接管社区请求。应明确校内公开与免登录公开的区别，免登录访问只取已获准的公开投影。按设计下线的作品互评不恢复。
- 完成条件为学生送审、独立审核员通过、另一设备访问和收藏、作者撤回或来源失效，原详情、评论和链接同步受限。两个审核员同时提交只接受一版，重放不增评论。策略管理员能调整规则，无权据此代审作品。

<a id="a3"></a>

**A3　模型目录与路由发布**

- [场景配置](../../src/model-routing-panel.tsx#L98)保存在浏览器。[目录同步](../../src/platform-model-sync.ts#L12)只覆盖部分模型和计价信息。[网关逐项写入和更新索引](../../server/skill-gateway.mjs#L1216)之间存在并发交错或中途失败的可能。这是静态发现，未在本轮复现。
- 复用[值班操作的版本检查和凭据](../../server/teaching/model-worker.ts#L42)，为整个模型目录、费率和路由建立一个可审计修订，校验期望版本后原子切换生效版本。新任务绑定该版，紧急停用和撤权优先。验证管理员并发发布、旧页保存、写入中断、敏感课程回退、Web 与消费者读到相同版本。
- [校方名册不能授予密钥、模型、支付等运营权限](../school-model-ops.md#L3)。沿用独立运营授权。浏览器只显示允许管理的字段和生效结果。全局配置先迁移影响服务端行为的参数。

<a id="a4"></a>

**A4　开放授权断线核对**

[签发中的申请号](../../src/market-open-grants.tsx#L13)保存在组件内存，[离线或隐藏](../../src/service-market.tsx#L82)会清空页面状态。原组件能刷新列表核对，重挂载可能失去关联。已有[同号幂等](../../server/market-gateway.mjs#L89)，风险是再次申请产生第二份授权，没有证据说明产生了重复扣费。复用[待确认记录](../../src/service-market-client.ts#L57)，只保存站点、账号、商品版本、原请求号及非秘密参数。验证服务已提交但响应丢失、刷新、换标签、换设备后查列表确认同一记录。凭据只展示一次，丢失时先撤销再签发。

### P1　按用户能走完的流程交付

<a id="b1"></a>

**B1　教师发布教材和问答。** 复用 [P2 上传和原件](../../server/teaching/resource-files.ts#L29)。[教师资料复核](../../src/remote-teaching/ResourceReview.tsx#L127)明确只对本人可见，[学生资源](../../src/remote-teaching/Learning.tsx#L162)另有正式来源。增加基于教务原件的可编辑版本，保存来源、班级、作者、发布时间和撤回状态。教务同步不得覆盖教师草稿，教师不能改校方名单。以一份教材、一章、一条标准问答为首个示例。学生另一设备可读，非授课班无权读，教师撤回后旧引用标明失效。

<a id="b2"></a>

**B2　课程助教与正式组卷。** 在 B1 和 A3 上绑定课程、助教、资料版本、五种学习场景及模型策略。复用会话而保留正式答疑独立记录。把[原教师 AI 题目保存](../../src/teacher-teaching-workspace.tsx#L310)接到题目草稿与教师复核，再进入[正式组卷](../../src/remote-teaching/Forms.tsx#L110)。验收从上传、章节引用、生成题目、教师确认、跨设备作答、AI 建议，到教师发布成绩。保存机器建议与最终结果，题库后续修订不得改变旧试卷。

<a id="b3"></a>

**B3　学情到复习。** 串起已接的测验、预警和干预，把[个人错题复习](../../src/study-review.ts#L76)、薄弱章节和首页待办迁到正式读写。仪表盘读取原业务记录。验收同一学生换机完成复测，两端进度一致，教师只能汇总授权班级，导出结果与展示口径一致。

<a id="b4"></a>

**B4　分组与实验。** 正式名单只读，新增课程小组、版本和成员变更。把[本机自主领取](../../src/self-experiment-panel.tsx#L46)接到已有实验与积分回执。验收多班发布、重复领取、转班撤权、团队产物、一次奖励、逐人年度完成记录及 E01–E20 原件清单。无需重写现有发布与双阶段验收。

<a id="c1"></a>

**C1　个人资料、文件与会话。** 先做只读清点和用户确认。现有[分身迁移](../../src/avatar-transfer-panel.tsx#L57)只含选中的名称、简介及人格文本，[图谱导入](../../src/remote-teaching/LibraryCatalog.tsx#L93)只含知识点与关系。补原件、技能附件、笔记、头像、作品、会话和挂载的标识映射，分别报告已导入、复用、排除和冲突。保留原设备草稿，禁止导入演示权限、凭据或模拟余额。先迁文件再迁关系，同一档案重放不产生重复资源。对话附件按[当前约定](../../src/remote-teaching/ConversationChoices.tsx#L86)只供下载与预览，模型读取需另行选择。

<a id="c2"></a>

**C2　记忆、声音和多模态。** [校园授权笔记](../../server/teaching/agent-materials.ts#L65)和[设备朗读](../../src/remote-teaching/ConversationMedia.tsx#L100)不能覆盖旧服务全部能力。分开迁移[记忆](../../server/memory-service.mjs#L31)、[私人音色](../../server/avatar-voice.mjs#L73)与[配置](../../server/voice-config.mjs#L20)的 SQLite 主记录，保留已授权样本与新分身编号的映射。先支持开关、导出、删除和撤回，再接蒸馏、校内转写、合成和有明确同意的图片理解。验收同一账号跨设备可用、不同学生隔离、撤权阻止新合成及向量命中。

<a id="c3"></a>

**C3　智能体工具与执行。** [现有图](../../server/teaching/agent-plan.ts#L7)最多 24 步、3 层，运行的是[一次模型派发前的只读工具](../../server/teaching/agent-runtime.ts#L98)。这不能证明已有 10 轮模型决策或独立子智能体。先将[浏览器侧 MCP](../../src/platform-mcp.ts#L58)和[独立执行节点](../../server/execution-store.mjs#L22)接入统一任务授权。保留沙盒隔离，迁移共享任务清单和产物归属，按原隔离策略管理临时文件。每步记录父任务、预算、授权和回执，先做只读工具，再做经确认的有副作用工具。撤权后下一步停止，未确认的调用先核对。不得因安装技能包自动执行脚本。

<a id="c4"></a>

**C4　Studio 生成与作品。** [挂载生成表单](../../src/remote-teaching/StudioArchive.tsx#L63)只提供自测题和闪卡。复用[现有批次](../../server/teaching/studio-batch.ts)及导图、PPT、分层教案和交互预览组件，优先补已有生成器的跨设备任务申领与作品版本。再接播客、信息图、知识卡片和笔记。按类型验证章节批量、模板版本、断网找回、失败单项重试、审核发布与扣费次数。

<a id="d1"></a>

**D1　个人钱包与可查账单。** A1 后可并行。复用[课程发放](../../src/remote-teaching/CampusCredit.tsx#L21)、[自动发放](../../src/server-credit-automation.tsx#L32)和现有账本。先交付本人余额、在途金额、流水、兑换与业务编号查单。当前[交易明细](../../server/account-credits.mjs#L61)每源最多 1,000 条，[市场服务历史](../../server/teaching/market.ts#L106)先取 100 条再按可见版本过滤。区分可查看的服务内容与本人财务凭据，增加游标分页和异常复核。验证旧订单跨页可查、下架内容不可读、并发提交只记一次、冲正追加记录。分桶和扣费顺序先核定存量归属再实现。

<a id="d2"></a>

**D2　市场产品与运营。** 先补官方商品、分类、版本展示和历史迁移，再按业务需要开放媒体商品。沿用现有师生文字服务和双人结算。补分身主页授权、评价跟进、周报和多 SKU 履约。验收版本切换、撤权、下架、失败补偿、同一回执一次计提，实训模拟退回与正式积分不能混用。

<a id="d3"></a>

**D3　支付边界与订单。** [新市场访客](../../server/market-visitors.mjs#L65)使用 `visitor-…`，[旧充值](../../server/payments.mjs#L17)只接非校园模式的 `visitor:…`。订单仍在 [SQLite](../../server/payments.mjs#L94)。默认保持[校园真实充值关闭](../unified-backend-p4.md#L73)。优先补新访客经授权的测试积分发放和流水。若保留真实充值，先做归属核验、唯一映射、共享订单与按原单恢复，禁止按前缀替换合并。用渠道沙箱或固定回单检查重复通知、已付未到账、退款未冲正和重复退款，不用真实资金验证。

### P2　补齐面向全站的治理能力

<a id="e1"></a>

**E1　站点与个人设置。** 把[浏览器品牌](../../src/platform-brand-panel.tsx#L57)、[富媒体公告](../../src/announcement-editor.tsx#L133)和个人偏好按学校或本人保存。复用市场公告中的审核机制，增加全校送达、已读、翻译和错误码覆盖。验证另一设备能读到已发布版本，撤销公告后旧链接不再展示正文。

<a id="e2"></a>

**E2　指标、审计和支持。** [现有运维面板](../../src/operations.tsx#L166)混合浏览器记录与当前进程近 500 条请求。市场另有[共享健康样本与值班确认](../../server/teaching/market-operations.ts#L349)，应保留。用统一业务号关联 HTTP、消费者、模型、工具、账本和工单。技术追踪和业务审计分开留存。管理界面只显示授权的备份、恢复状态与证据，保留独立恢复工具。补非市场工单、预约、质保和网点来源。

<a id="e3"></a>

**E3　外部集成。** [旧控制台](../../src/open-console.tsx#L13)默认演示，还可切到[本地 JSON 网关](../../server/open-platform-gateway.mjs#L232)。逐项确认需保留的应用、机器人、第三方智能体和教务接口。复用教学 OpenAPI 与市场签名收件记录，按版本生成文档，旧入口标注兼容期和替代路径。验收外部事件重放、修改授权、通道停用和跨服务追踪，不复制旧凭据。

## 复用边界

| 需求 | 直接复用 | 何时新增依赖 |
|---|---|---|
| 身份、契约与断网恢复 | 现有 `openid-client`、`schoolFetch`、Hono/Zod、`idb-keyval` 及请求回执 | 不新建账号库、登录协议或第二套客户端缓存 |
| 原件与检索 | P2 PostgreSQL/MinIO 分片、MiniSearch、可选本地向量和 RRF | 只有确需将向量索引下推数据库时才接 [pgvector](https://github.com/pgvector/pgvector#hybrid-search)，保留原授权过滤和降级结果 |
| 会话、任务和计量 | Graphlib、BullMQ、PostgreSQL、Redis Lua、`eventsource-parser`、QuickJS 与现有执行节点 | 将 MCP 协议适配换成[官方 TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)的稳定兼容版本，先核对现有服务的传输方式。授权、配额、账务仍由本系统负责 |
| 监控和回归 | Testcontainers、Playwright、现有回执及核对工具 | 需要跨节点追踪时接 [OpenTelemetry JS](https://opentelemetry.io/docs/languages/js/) 和 [Prometheus](https://prometheus.io/docs/introduction/overview/)，不另写采集协议或时序数据库 |

以上是选型与复用安排，本次没有安装新依赖。

## 下一轮功能回归清单

| 先扩展的已有用例 | 新增的判定条件 |
|---|---|
| [校方登录](../../tests/oidc-application.test.mjs)、[多设备](../../tests/oidc-devices.mjs) | 无课独立角色、旧书签、切换账号、另一端撤权。各角色只见且只能操作自己的模块 |
| [共享作品](../../tests/p6-community.test.mjs)、[审核策略](../../tests/p6-safety.test.mjs) | 从校园页面操作到 PostgreSQL，两个节点并发审核，评论人停用和来源撤回，浏览器不再展示旧内容 |
| [开放授权](../../tests/p6-open.test.mjs)、[投影](../../tests/p6-open-publication.test.mjs) | 首次签发已提交而响应中断，刷新重挂载后仍能按原申请号核对。密钥不写浏览器持久层 |
| [教学](../../tests/remote-teaching.test.mjs)、[Studio](../../tests/studio-batch.test.mjs) | 教师发布和撤回、教务增量冲突、学生换机、题目入卷、部分失败不重跑已计费项 |
| [钱包](../../tests/wallet-reconciliation.test.mjs)、[支付恢复](../../tests/payment-recovery.test.mjs) | 延迟回执、重复重放、账单翻页、渠道与钱包状态不一致时保留差异，不按超时自动重扣 |

上述为后续功能回归任务。性能、生产放行、真实商户及物理主机验证继续暂停。
