# 上游原页面与后台对接清单

> 这是改造前的审计基线。当前状态和未开放的操作见 [P0 实施与回归记录](p0-implementation.md)。旧入口代码及原始行号可在本地版本 `f449118` 核对。

[开发顺序和验收规则](README.md) · [上游增量与操作差异](upstream.md) · [需求基线对照](requirements.md)

左列跳到上游 `7e67483` 的实际渲染位置，后端列跳到统一分支 `8c72637` 的代码。后端列给出可复用部分或相关的身份、存储依赖，缺口列说明还要做什么。所有任务受 [A1 原入口与身份](README.md#a1) 约束。即使另一套工作台可以完成该业务，仍需在上游原操作验证。

[侧栏](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/navigation.ts#L50)有 97 条，含开发项。[角色页面集合](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/navigation.ts#L61)另有 6 个扩展项，保留原可见条件。访客从 [同一入口](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L337) 进入 [5 个标签](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L352)，未登录时只允许其中 2 个浏览标签。登录、弹窗、分享链接和别名不重复计数。共享组件按角色分别核对。表内每行只标最主要的剩余工作。优先级表示该入口首先要解决的事项，P0 先保证账户、授权、发布和结果正确，P1 接通后续业务，P2 补站点治理。

- **对接**　后台已有主要读写能力，需从原操作发起并确认请求结果。
- **适配**　原组件已有远程调用分支，需处理开关、身份、请求字段、回执或路由拦截。
- **扩展**　缺少支撑原操作的业务数据、校验、查询或命令，已有模块只承担其中一部分。
- **归并**　原操作依赖独立服务、账号或数据源，先厘清所有权及迁移方式。
- **开发**　保留原开发条件，排除在正式写入之外。

| 角色 | 对接 | 适配 | 扩展 | 归并 | 开发 | 合计 |
|---|---:|---:|---:|---:|---:|---:|
| 学生端 | 4 | 3 | 16 | 3 | 0 | 26 |
| 教师端 | 7 | 4 | 22 | 3 | 0 | 36 |
| 管理端 | 3 | 5 | 22 | 10 | 1 | 41 |
| 访客端 | 1 | 1 | 2 | 1 | 0 | 5 |
| **合计** | 15 | 13 | 62 | 17 | 1 | 108 |

## 学生端（26）

| 上游原入口 | 首要工作 | 优先级与任务 | 后端依据 | 现状及对接要求 |
|---|---|---|---|---|
| [学习驾驶仓](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L765) | 扩展 | P1 [B3 学情、复习与干预](README.md#b3) | [教学待办](../../server/teaching/api.ts#L163) | 首页待办要按本人课程汇集作业、实验和干预。积分取钱包余额，打开课程助教时带上原问题和授权服务版本。 |
| [我的课程](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L783) | 扩展 | P1 [B1 课程资料与问答发布](README.md#b1) | [课程快照](../../server/teaching/learning-read.ts#L98) | 课程卡读取授权班级、章节与进度。补课程到助教版本的关联，保留专属服务对话和返回位置。 |
| [作业与测验](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L814) | 对接 | P0 [B2 教师出题与学生作答](README.md#b2) | [提交与成绩](../../server/teaching/api.ts#L278) | 原作业列表按课程、班级取题和成绩，提交后按请求号回读。演示答卷不进入正式成绩。 |
| [我的学情](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L772) | 扩展 | P1 [B3 学情、复习与干预](README.md#b3) | [自测历史](../../server/teaching/api.ts#L249) | 按题目版本恢复错题、复习进度及干预结果。现有统计缺跨设备复习状态。 |
| [AI学习工作台](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L804) | 扩展 | P0 [B2 教师出题与学生作答](README.md#b2) | [学习与自测](../../server/teaching/api.ts#L240) | 原三栏保留选材、场景、单题辅导、考前选题和 Studio。题目版本贯穿作答及续学，最近 5 道重练的提示与动作不符。 |
| [实验项目](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L861) | 扩展 | P1 [B4 分组与实验](README.md#b4) | [实验执行](../../server/teaching/experiment-commands.ts#L95) | 分配、提交、验收和奖励已有命令。个人领取还要补额度校验和防重复领取回执。 |
| [沙盒工作区](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L864) | 归并 | P1 [C3 工具委派与执行](README.md#c3) | [作业执行](../../server/execution-store.mjs#L22) | 保留 QuickJS 本机预览。远程执行绑定本人课程、授权任务、输出文件和回执。 |
| [资源广场](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L806) | 扩展 | P0 [D2 原广场、商品及经营](README.md#d2) | [商品目录](../../server/teaching/market.ts#L34) | 原广场按来源和分类检索已发布版本。补官方商品、媒体类型和原服务分享，保留课程范围。 |
| [我的分身](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L812) | 扩展 | P1 [C1 个人资料与原件](README.md#c1) | [私人分身](../../server/teaching/avatars.ts#L38) | 按修订号保存和加载分身挂载。还需关联头像、主页、子分身、记忆、音色及工具权限。 |
| [知识库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L828) | 对接 | P1 [C1 个人资料与原件](README.md#c1) | [知识检索](../../server/teaching/resource-search.ts#L136) | 把原库编辑、原件分片、图谱和检索绑定同一库及版本。仅导入图谱不能恢复原件和挂载关系。 |
| [我的声音库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L827) | 归并 | P1 [C2 记忆、声音与多模态](README.md#c2) | [私人音色](../../server/avatar-voice.mjs#L73) | 原音色库使用独立 SQLite 和分身标识。绑定学校身份与授权，撤销后停止合成，设备朗读不继承克隆许可。 |
| [技能库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L825) | 扩展 | P1 [C3 工具委派与执行](README.md#c3) | [技能包](../../server/teaching/resource-write.ts#L93) | 接入原编辑器附件、包版本及挂载。读取说明与允许执行脚本分开授权。 |
| [记忆管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L826) | 归并 | P1 [C2 记忆、声音与多模态](README.md#c2) | [记忆](../../server/memory-service.mjs#L31) | 原页可选本机或记忆服务。统一跨会话提取、本人同意、停用和删除，不能将一次性笔记授权扩大到历史。 |
| [学习笔记](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L830) | 扩展 | P1 [C1 个人资料与原件](README.md#c1) | [私人资料](../../server/teaching/agent-materials.ts#L65) | 保存章节笔记、对话摘录和定位信息。重开笔记或注入对话时重新核对来源权限。 |
| [学习产物](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L829) | 扩展 | P1 [C4 Studio 批次与作品](README.md#c4) | [作品归档](../../server/teaching/studio-archive.ts) | 原产物列表读任务版本和引用，补会话媒体、沙盒输出归档及跨设备再用。 |
| [社区动态](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L866) | 适配 | P0 [A2 作品送审与策略](README.md#a2) | [公开作品](../../server/community-postgres.mjs#L110) | 原社区已有远程分支。用学校会话加载公开作品、评论和收藏，撤回后刷新不可再见。 |
| [我的作品](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L866) | 适配 | P0 [A2 作品送审与策略](README.md#a2) | [作品送审](../../server/production.mjs#L210) | 把学习产物的可信来源登记、快照、送审回执和撤回绑定原作品。市场买家作品另行鉴权。 |
| [经营看板](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L813) | 扩展 | P1 [D2 原广场、商品及经营](README.md#d2) | [经营数据](../../server/teaching/market-operations.ts#L331) | 市场有周报和线索数据。原看板的访问、使用、收益与导出需按服务版本和相同时间范围聚合。 |
| [线索管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L813) | 对接 | P1 [D2 原广场、商品及经营](README.md#d2) | [线索办理](../../server/teaching/market-operations.ts#L240) | 原线索列表和跟进动作对接归属、分配、办结及并发版本校验。历史本机线索先核对归属。 |
| [技能商品](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L824) | 扩展 | P0 [D2 原广场、商品及经营](README.md#d2) | [发布审核](../../server/teaching/market-publication.ts#L24) | 申请和预览要保留课程范围。已有分身文字服务，补规格、媒体定价与履约，分开实训订单。 |
| [服务结算](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L823) | 对接 | P0 [D1 钱包与可查账单](README.md#d1) | [结算](../../server/teaching/market-settlements.ts) | 原结算明细按服务版本回读计提、待结算及到账。实训模拟记录不产生实际收入。 |
| [实验积分](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L832) | 适配 | P0 [D1 钱包与可查账单](README.md#d1) | [钱包](../../server/account-credits.mjs#L139) | 原钱包已有账户服务分支。按学生身份读取余额、预留和流水，兑换后按原请求查结果。 |
| [我的反馈与申诉](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L844) | 扩展 | P1 [D2 原广场、商品及经营](README.md#d2) | [申诉](../../server/teaching/market-operations.ts#L240) | 市场申诉可复用，补学习作品和非市场事项的原对象、证据与办理结果对应。 |
| [个人设置](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L842) | 扩展 | P2 [E1 站点与个人设置](README.md#e1) | [学校身份](../../server/school-login.mjs#L145) | 校方字段以身份源为准。头像、补充资料和个人偏好需按本人保存，换账号时隔离草稿。 |
| [群聊](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L811)（扩展入口） | 扩展 | P1 [C5 会话与小组检索](README.md#c5) | [群会话](../../server/teaching/conversations.ts#L154) | 保留现有隐藏规则。小组 @ 智能体按当前问题检索，讨论只作上下文。受权商品调用与私人挂载严格分开。 |
| [服务支持](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L845)（扩展入口） | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [工单](../../server/teaching/market-operations.ts#L231) | 原在线咨询和报修按本人回读。市场工单可复用，预约、质保和网点信息需明确来源。 |

## 教师端（36）

| 上游原入口 | 首要工作 | 优先级与任务 | 后端依据 | 现状及对接要求 |
|---|---|---|---|---|
| [教学驾驶舱](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L779) | 扩展 | P1 [B3 学情、复习与干预](README.md#b3) | [班级学情](../../server/teaching/api.ts#L187) | 按任教班级聚合作业、预警、通知和待跟进事项。沿用现有成绩及干预状态，避免重复计算。 |
| [课程管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L786) | 扩展 | P1 [B1 课程资料与问答发布](README.md#b1) | [教学名册](../../server/teaching/roster.ts#L119) | 教学计划、助教、提醒、开停课和取消恢复需保存在课程扩展数据中。教务课表保留校方来源。 |
| [教材与资料](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L798) | 扩展 | P1 [B1 课程资料与问答发布](README.md#b1) | [资料审读](../../server/teaching/resource-review.ts#L31) | 把原件上传、审读稿和教学资料关联到班级。补教师发布、撤回和学生换机读取指定版本。 |
| [问答库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L799) | 扩展 | P1 [B1 课程资料与问答发布](README.md#b1) | [课程问答](../../server/teaching/api.ts#L255) | 复用学生提问和教师回复，补问答库标签、审定入库、按班发布及停用。教师草稿不可被学生检索。 |
| [AI学习工作台](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L801) | 扩展 | P0 [B2 教师出题与学生作答](README.md#b2) | [资料版本](../../server/teaching/resource-write.ts#L181) | 保留核查与生成分步、三条带答案的引导问题和来源标记。草稿、发布和撤回都要按班级及版本确认。 |
| [AI出题](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L773) | 扩展 | P0 [B2 教师出题与学生作答](README.md#b2) | [题库版本](../../server/teaching/question-bank.ts#L40) | 先统一多选题零基整数校验。保留分批、多题型、校正、来源确认和未发布入库，停用题不得再组卷。 |
| [作业与测验](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L814) | 对接 | P0 [B2 教师出题与学生作答](README.md#b2) | [跨班组卷](../../server/teaching/commands.ts#L90) | 无关联的同名课程按 ID 区分。逐班核对题库版本及名册，保留题源和知识点，接批阅及成绩发布。 |
| [学情分析](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L774) | 扩展 | P1 [B3 学情、复习与干预](README.md#b3) | [学情](../../server/teaching/api.ts#L187) | 按课程组再筛多个班，逐班校验范围。汇总趋势、学生明细和导出保持同一时间口径。 |
| [教学干预](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L775) | 对接 | P1 [B3 学情、复习与干预](README.md#b3) | [干预](../../server/teaching/api.ts#L220) | 原个体或全班推送、领取、复测和跟进接现有命令。设备间回读未读状态，撤权后停止推送。 |
| [班级与学生](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L841) | 扩展 | P1 [B1 课程资料与问答发布](README.md#b1) | [授权名单](../../server/teaching/roster.ts#L119) | 按任教范围读取班级与学生。原导入和编辑先做校方名册差异检查，禁止覆盖学校授权。 |
| [分组管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L862) | 扩展 | P1 [B4 分组与实验](README.md#b4) | [成员校验](../../server/teaching/conversations.ts#L153) | 课程小组目前随本机数据保存。需按学期维护成员、变更版本和实验引用，不能以会话成员代替课程名单。 |
| [实验项目库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L861) | 扩展 | P1 [B4 分组与实验](README.md#b4) | [模板](../../server/teaching/experiment-read.ts#L41) | 保留项目编辑和参考资料，补模板修订历史、正式原件及引用范围。 |
| [实验安排](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L861) | 扩展 | P1 [B4 分组与实验](README.md#b4) | [实验安排](../../server/teaching/experiment-commands.ts#L95) | 已有按班和指定学生发布命令。补跨班、按组分配、额度及重复提交核对。 |
| [实验成果](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L861) | 对接 | P1 [B4 分组与实验](README.md#b4) | [成果验收](../../server/teaching/experiment-commands.ts#L170) | 把原成果、重交、初验和终验关联同一轮实验，按原件版本恢复沙盒产物。 |
| [课程积分发放](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L831) | 适配 | P0 [D1 钱包与可查账单](README.md#d1) | [课程转账](../../server/teaching/credit-transfer.ts) | 原转账仅传首批编号和合并名单，按班记录在本机。复用正式课程、名册版本和逐批回执，断线先查单。 |
| [社区动态](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L866) | 适配 | P0 [A2 作品送审与策略](README.md#a2) | [公开作品](../../server/community-postgres.mjs#L110) | 原社区已有远程分支。用学校会话加载公开作品、评论和收藏，撤回后刷新不可再见。 |
| [我的作品](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L866) | 适配 | P0 [A2 作品送审与策略](README.md#a2) | [作品送审](../../server/production.mjs#L210) | 把学习产物的可信来源登记、快照、送审回执和撤回绑定原作品。市场买家作品另行鉴权。 |
| [资源广场](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L806) | 扩展 | P0 [D2 原广场、商品及经营](README.md#d2) | [商品目录](../../server/teaching/market.ts#L34) | 原广场按来源和分类检索已发布版本。补官方商品、媒体类型和原服务分享，保留课程范围。 |
| [我的分身](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L812) | 扩展 | P1 [C1 个人资料与原件](README.md#c1) | [私人分身](../../server/teaching/avatars.ts#L38) | 按修订号保存和加载分身挂载。还需关联头像、主页、子分身、记忆、音色及工具权限。 |
| [知识库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L828) | 对接 | P1 [C1 个人资料与原件](README.md#c1) | [知识检索](../../server/teaching/resource-search.ts#L136) | 把原库编辑、原件分片、图谱和检索绑定同一库及版本。仅导入图谱不能恢复原件和挂载关系。 |
| [我的声音库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L827) | 归并 | P1 [C2 记忆、声音与多模态](README.md#c2) | [私人音色](../../server/avatar-voice.mjs#L73) | 原音色库使用独立 SQLite 和分身标识。绑定学校身份与授权，撤销后停止合成，设备朗读不继承克隆许可。 |
| [技能库](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L825) | 扩展 | P1 [C3 工具委派与执行](README.md#c3) | [技能包](../../server/teaching/resource-write.ts#L93) | 接入原编辑器附件、包版本及挂载。读取说明与允许执行脚本分开授权。 |
| [记忆管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L826) | 归并 | P1 [C2 记忆、声音与多模态](README.md#c2) | [记忆](../../server/memory-service.mjs#L31) | 原页可选本机或记忆服务。统一跨会话提取、本人同意、停用和删除，不能将一次性笔记授权扩大到历史。 |
| [学习笔记](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L830) | 扩展 | P1 [C1 个人资料与原件](README.md#c1) | [私人资料](../../server/teaching/agent-materials.ts#L65) | 保存章节笔记、对话摘录和定位信息。重开笔记或注入对话时重新核对来源权限。 |
| [学习产物](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L829) | 扩展 | P1 [C4 Studio 批次与作品](README.md#c4) | [作品归档](../../server/teaching/studio-archive.ts) | 原产物列表读任务版本和引用，补会话媒体、沙盒输出归档及跨设备再用。 |
| [沙盒工作区](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L864) | 归并 | P1 [C3 工具委派与执行](README.md#c3) | [作业执行](../../server/execution-store.mjs#L22) | 保留 QuickJS 本机预览。远程执行绑定本人课程、授权任务、输出文件和回执。 |
| [经营看板](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L813) | 扩展 | P1 [D2 原广场、商品及经营](README.md#d2) | [经营数据](../../server/teaching/market-operations.ts#L331) | 市场有周报和线索数据。原看板的访问、使用、收益与导出需按服务版本和相同时间范围聚合。 |
| [线索管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L813) | 对接 | P1 [D2 原广场、商品及经营](README.md#d2) | [线索办理](../../server/teaching/market-operations.ts#L240) | 原线索列表和跟进动作对接归属、分配、办结及并发版本校验。历史本机线索先核对归属。 |
| [技能商品](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L824) | 扩展 | P0 [D2 原广场、商品及经营](README.md#d2) | [发布审核](../../server/teaching/market-publication.ts#L24) | 申请和预览要保留课程范围。已有分身文字服务，补规格、媒体定价与履约，分开实训订单。 |
| [服务结算](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L823) | 对接 | P0 [D1 钱包与可查账单](README.md#d1) | [结算](../../server/teaching/market-settlements.ts) | 原结算明细按服务版本回读计提、待结算及到账。实训模拟记录不产生实际收入。 |
| [个人积分](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L832) | 适配 | P0 [D1 钱包与可查账单](README.md#d1) | [钱包](../../server/account-credits.mjs#L216) | 原个人钱包按教师本人查询余额、流水和兑换结果。与向学生发放课程积分分开核算。 |
| [我的反馈与申诉](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L844) | 扩展 | P1 [D2 原广场、商品及经营](README.md#d2) | [申诉](../../server/teaching/market-operations.ts#L240) | 市场申诉可复用，补学习作品和非市场事项的原对象、证据与办理结果对应。 |
| [个人设置](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L842) | 扩展 | P2 [E1 站点与个人设置](README.md#e1) | [学校身份](../../server/school-login.mjs#L145) | 校方字段以身份源为准。头像、补充资料和个人偏好需按本人保存，换账号时隔离草稿。 |
| [群聊](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L811)（扩展入口） | 扩展 | P1 [C5 会话与小组检索](README.md#c5) | [群会话](../../server/teaching/conversations.ts#L154) | 保留现有隐藏规则。小组 @ 智能体按当前问题检索，讨论只作上下文。受权商品调用与私人挂载严格分开。 |
| [会话工作区](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L778)（扩展入口） | 对接 | P1 [C5 会话与小组检索](README.md#c5) | [会话](../../server/teaching/conversation-routes.ts) | 原会话与小组讨论回读持久消息、收藏和任务游标，重新打开时续读原任务。 |
| [服务支持](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L845)（扩展入口） | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [工单](../../server/teaching/market-operations.ts#L231) | 原在线咨询和报修按本人回读。市场工单可复用，预约、质保和网点信息需明确来源。 |

## 管理端（41）

| 上游原入口 | 首要工作 | 优先级与任务 | 后端依据 | 现状及对接要求 |
|---|---|---|---|---|
| [运营驾驶舱](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L780) | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [市场指标](../../server/teaching/market-operations.ts#L331) | 原运营驾驶舱要按权限汇总教学、服务、账务。现有市场周报只覆盖部分指标。 |
| [课程与班级](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L841) | 扩展 | P1 [B1 课程资料与问答发布](README.md#b1) | [校方同步](../../server/teaching/roster.ts#L119) | 原课程与班级查询读取正式快照，编辑要经过授权变更与回执，校方数据不能被浏览器覆盖。 |
| [官方实验项目](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L861) | 扩展 | P1 [B4 分组与实验](README.md#b4) | [实验模板](../../server/teaching/experiment-read.ts#L41) | 官方项目引用按模板版本、参考原件和管理范围发布，保留实验终验权限。 |
| [实训统计](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L861) | 扩展 | P1 [B4 分组与实验](README.md#b4) | [实验记录](../../server/teaching/experiment-read.ts#L89) | 原统计按授权课程、人数、年度次数和产物汇总，避免按本机数据计算。 |
| [商品管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L817) | 扩展 | P0 [D2 原广场、商品及经营](README.md#d2) | [商品审核](../../server/teaching/market.ts#L21) | 把师生商品审核、驳回和下架接入原管理操作。另补官方智能分身、分类及媒体商品版本。 |
| [模型管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L837) | 适配 | P0 [A3 模型与场景路由](README.md#a3) | [模型网关](../../server/skill-gateway.mjs#L1275) | 可试调和同步可用模型。补完整目录原子发布、费率版本与失败回执，保留原模型筛选。 |
| [场景路由](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L852) | 扩展 | P0 [A3 模型与场景路由](README.md#a3) | [执行网关](../../server/skill-gateway.mjs#L1275) | 上游批量分配和试调存在，保存仍写本机。按课程、商品、场景、白名单、备用模型发布统一策略。 |
| [知识库治理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L818) | 对接 | P1 [C1 个人资料与原件](README.md#c1) | [官方知识库](../../server/teaching/api.ts#L321) | 原治理操作和导入资料使用正式库 ID、版本和同一检索索引，区分官方与私人资料。 |
| [记忆治理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L834) | 归并 | P1 [C2 记忆、声音与多模态](README.md#c2) | [记忆服务](../../server/memory-service.mjs#L161) | 向量配置及索引重建要绑定学校授权，按本人同意范围清理历史记忆及索引。 |
| [技能管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L835) | 扩展 | P1 [C3 工具委派与执行](README.md#c3) | [技能包](../../server/teaching/resource-write.ts#L93) | 原内置技能和草稿缺正式发布人、版本与可见范围。技能挂载与工具执行分别校验。 |
| [MCP工具管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L836) | 扩展 | P1 [C3 工具委派与执行](README.md#c3) | [智能体运行时](../../server/teaching/agent-runtime.ts#L86) | 原工具登记与调用需服务端配置、审批、按次授权和回执。现有运行时读取技能说明不能替代 MCP 执行。 |
| [声音库管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L819) | 归并 | P1 [C2 记忆、声音与多模态](README.md#c2) | [声音配置](../../server/voice-config.mjs#L20) | 原声音配置与私人音色库要统一身份、运营授权和共享存储，删除后停止使用关联音色。 |
| [沙盒与产物](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L863) | 归并 | P1 [C3 工具委派与执行](README.md#c3) | [执行节点](../../server/execution-store.mjs#L22) | 保留原沙盒治理。执行状态、产物所有者、文件保留期要和教学任务对应，执行节点不接收学校登录凭证。 |
| [内容审核](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L866) | 适配 | P0 [A2 作品送审与策略](README.md#a2) | [审核](../../server/community-postgres.mjs#L18) | 原作品审核有远程模式。纯作品审核员被教学身份检查拦截，需按独立职责授权和版本确认。 |
| [敏感词与策略](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L850) | 适配 | P0 [A2 作品送审与策略](README.md#a2) | [策略](../../server/safety-store.mjs#L17) | 原面板使用 Bearer。适配学校会话和纯策略管理员，冲突时回读服务器当前规则及历史。 |
| [申诉管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L857) | 扩展 | P1 [D2 原广场、商品及经营](README.md#d2) | [申诉处理](../../server/teaching/market-operations.ts#L278) | 市场申诉有办理命令，补社区及计费争议的原记录、复核权限和结果送达。 |
| [积分与账务](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L848) | 适配 | P0 [D1 钱包与可查账单](README.md#d1) | [总账](../../server/account-credits.mjs#L216) | 原总账有账户查询。补按业务号查询及稳定翻页，按财务范围核对流水，避免按来源截断。 |
| [额度与兑换码](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L847) | 适配 | P0 [D1 钱包与可查账单](README.md#d1) | [发放兑换](../../server/account-credits.mjs#L175) | 原批次发放与兑换码核对接学校授权，区分自动发放、人工发放和兑换，按原号恢复结果。 |
| [服务结算](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L820) | 对接 | P0 [D1 钱包与可查账单](README.md#d1) | [审批](../../server/teaching/market-settlements.ts) | 原结算操作复用绩效批次和双人审批，核对开关、财务身份与可结算余额。实训记录不得入账。 |
| [支付与充值](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L846) | 归并 | P1 [D3 访客身份与支付](README.md#d3) | [支付](../../server/payments.mjs#L17) | 原支付服务支持订单、补账及退款。订单仍在 SQLite，先核对新旧访客归属，再迁移订单及渠道回单。 |
| [开放平台概览](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L855) | 归并 | P2 [E3 外部集成与审计](README.md#e3) | [独立网关](../../server/open-platform-gateway.mjs#L232) | 原控制台默认演示，可切独立网关。按学校及应用汇总实际授权和调用，避免重复统计市场服务。 |
| [应用管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L855) | 归并 | P0 [A4 应用授权与断线核对](README.md#a4) | [授权签发](../../server/market-gateway.mjs#L118) | 映射独立应用与商品版本。按同一请求号核对签发和撤销，刷新不重新签发，不保存明文凭据。 |
| [API 中心](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L855) | 归并 | P0 [A4 应用授权与断线核对](README.md#a4) | [调用](../../server/market-gateway.mjs#L180) | 原目录按实际开放的教学契约和市场版本筛选。保留商品调用，明确应用、授权范围和计量。 |
| [智能体与通道](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L855) | 归并 | P2 [E3 外部集成与审计](README.md#e3) | [独立网关](../../server/open-platform-gateway.mjs) | 原机器人、外部智能体和通道需绑定真实授权，停用后不得继续交付。商品签名调用仅覆盖一部分。 |
| [校园系统集成](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L855) | 归并 | P2 [E3 外部集成与审计](README.md#e3) | [校方身份](../../server/school-login.mjs#L145) | 原集成操作对接实际身份源、教务同步及错误回执。演示接口与正式同步隔离。 |
| [调用与审计](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L855) | 归并 | P2 [E3 外部集成与审计](README.md#e3) | [开放回执](../../server/market-open-postgres.mjs#L65) | 按应用、服务授权、原始请求、任务及账务号关联查询，保留撤销和重复通知记录。 |
| [运维概览](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L856) | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [运维](../../server/operations.mjs#L20) | 现有进程健康数据需按站点、实例汇总，原概览排除本地演示业务。 |
| [服务监控](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L856) | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [市场监控](../../server/teaching/market-operations.ts#L349) | 市场样本和告警确认可复用。原阈值与全站告警要集中保存，由相应值班角色确认。 |
| [任务与事件](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L856) | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [会话任务](../../server/teaching/conversation-tasks.ts#L145) | 对接会话、Studio 任务及对应回执。重试使用原操作标识，已完成或已扣费项不再执行。 |
| [日志与审计](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L856) | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [请求日志](../../server/operations.mjs#L94) | 原面板拼接本机及单进程记录。需补跨节点事件关联、管理动作审计及授权留存。 |
| [备份与恢复](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L856) | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [恢复工具](../../server/teaching/recovery.ts) | 原浏览器备份只含部分课程配置和工单。服务端已有恢复工具，区分两种记录，不把本机还原连接到生产恢复。 |
| [测试数据重置](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L854) | 开发 | 仅开发环境 | 无正式写入 | 仅在开发环境重置本机测试数据，正式环境禁止此操作，不做写入接口。 |
| [人工受理台](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L858) | 扩展 | P2 [E2 指标、审计与支持](README.md#e2) | [工单](../../server/teaching/market-operations.ts#L273) | 市场工单复用办理流程，补咨询、报修的归属规则、并发更新及申请人回读。 |
| [品牌与语言](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L838) | 扩展 | P2 [E1 站点与个人设置](README.md#e1) | [学校身份](../../server/school-login.mjs) | 品牌和语言保存在本机。补站点品牌、媒体版本、个人语言偏好，按授权区分管理和个人修改。 |
| [全局配置](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L839) | 扩展 | P0 [A3 模型与场景路由](README.md#a3) | [站点配置](../../server/deployment-config.mjs) | 原运行参数和回滚只在浏览器生效。补允许变更的参数清单、版本冲突及各节点应用结果。 |
| [版本公告](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L860) | 扩展 | P2 [E1 站点与个人设置](README.md#e1) | [公告](../../server/teaching/market-operations.ts#L331) | 市场公告有审核发布。补全校富媒体版本、按角色送达、停用及已读状态。 |
| [管理员账号](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L840) | 扩展 | P0 [A1 原入口与学校身份](README.md#a1) | [角色映射](../../server/teaching/roster.ts#L26) | 原账号启停和密码修改只影响演示目录。学校管理员按身份源管理，站内只处理允许的授权范围。 |
| [用户管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L841) | 扩展 | P0 [A1 原入口与学校身份](README.md#a1) | [名册](../../server/teaching/roster.ts#L119) | 原用户目录改为读取学校名册及来源状态，分页、查询和变更依据正式权限，不能写回演示用户。 |
| [组织管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L841) | 扩展 | P0 [A1 原入口与学校身份](README.md#a1) | [名册](../../server/teaching/roster.ts#L119) | 组织树按校方稳定编号同步，平台分组、展示偏好与教务组织分别保存。 |
| [用户与权限](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L841) | 扩展 | P0 [A1 原入口与学校身份](README.md#a1) | [主体范围](../../server/teaching/context.ts#L3) | 原角色操作需区分授权来源和数据范围，修改后立即重验。不能导入演示管理员身份。 |
| [对账管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L849)（扩展入口） | 对接 | P0 [D1 钱包与可查账单](README.md#d1) | [核账](../../server/wallet-reconciliation.mjs) | 保留隐藏状态。按财务权限只读查差异及凭证，纠正走受控追加交易，不能修改历史流水。 |

## 访客端（5）

| 上游原入口 | 首要工作 | 优先级与任务 | 后端依据 | 现状及对接要求 |
|---|---|---|---|---|
| [资源广场](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L450) | 扩展 | P0 [D2 原广场、商品及经营](README.md#d2) | [公开目录](../../server/market.mjs#L109) | 恢复原分类、详情和分享回到同一版本。无版本的旧快照不得授予正式调用权。 |
| [公开作品](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L449) | 适配 | P0 [A2 作品送审与策略](README.md#a2) | [公开投影](../../server/community-postgres.mjs#L110) | 原公开作品已有远程读取，被市场入口拦截。保留公开字段和撤回过滤，不能混入买家私有作品。 |
| [我的会话](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L451) | 对接 | P0 [D2 原广场、商品及经营](README.md#d2) | [服务调用](../../server/teaching/market-calls.ts#L21) | 按授权和商品版本续聊，打通网关请求、任务、历史记录与账务号。中止先查原回执，按游标续读。 |
| [服务记录](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L452) | 扩展 | P0 [D1 钱包与可查账单](README.md#d1) | [服务历史](../../server/teaching/market.ts#L142) | 当前只取最近 100 条再过滤。补稳定翻页和下架后可查的本人账务凭证，不能恢复失效服务内容。 |
| [我的账户](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L453) | 归并 | P1 [D3 访客身份与支付](README.md#d3) | [访客账号](../../server/market-visitors.mjs#L65) | 原账户可按开关查询充值流水。核对新旧访客身份、余额及订单，补其他业务明细，禁止自动合并。 |
