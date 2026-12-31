# 上游业务逻辑复核

> 这是改造前的审计基线。当前状态和未开放的操作见 [P0 实施与回归记录](p0-implementation.md)。旧入口代码及原始行号可在本地版本 `f449118` 核对。

[总计划](README.md) · [上游原页面清单](pages.md) · [六次上游变更](upstream.md)

基线为上游 `7e67483`。以下 7 项来自上游代码本身。统一分支另有入口分流、身份适配和存储差异，见[接入差异](upstream.md)。P0 表示对应原操作连接正式数据前需要解决。只改服务端数据和现有操作的请求、校验、回读绑定，不新增控件或更改上游布局。涉及上游交互表述的偏差先反馈，等待上游决定。

| 顺序 | 受影响的上游操作 | 判断 | 负责的任务 |
|---|---|---|---|
| P0 | 教师按班发积分 | 服务器流水缺少课程归属。重开后重新发放有重复转账风险 | [D1](README.md#d1) |
| P0 | 市场付费会话中止、重发 | 后台和本地使用不同编号，可能已扣费但本地没有记录 | [D2](README.md#d2) |
| P0 | 作业发布时全选班级 | 未关联同名课被合并，发布和查阅范围不同 | [B2](README.md#b2) |
| P0 | 把题库题发给另一班 | 丢失题号、版本和知识点，错题复习无法定位原题 | [B2](README.md#b2) |
| P0 | 多选题答案解析 | 字符串索引会被推断为另一套答案，网关和客户端校验不一致 | [B2](README.md#b2) |
| P1 | 群聊中 @ 智能体 | 原问题仅贯穿部分步骤，预估、校验和来源记录的检索条件有差异 | [C5](README.md#c5) |
| P1 | 考前冲刺 | 提示有默认重练最近 5 道的入口，实际动作集合里没有 | [B3](README.md#b3) |

## 1　课程积分在另一设备上无法按班核对

[教师发放](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/teacher-course-credit-panel.tsx#L106)先按课程和班级计算多批记录，[请求](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/account-credits-client.ts#L52)只传首批编号、合并的学生、金额和备注，服务器成功后才保存浏览器记录。[服务器转账](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/server/account-credits.mjs#L201)没有保存课程、班级或子批次对应关系。即使正常成功，[学生流水筛选](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/student-wallet-panel.tsx#L24)也无法按指定课程匹配该收入，[教师历史](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/teacher-course-credit-records.ts#L7)依赖本机记录。

[同号重放测试](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/tests/account-credits.test.mjs#L71)已验证同一批次的幂等性。响应丢失或本地保存失败时，[关闭预览](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/teacher-course-credit-panel.tsx#L35)会清空待确认批次。用户重新生成编号并再次确认，余额充足时可能发生第二笔转账。未实测重复扣款。

**处理与回归**　复用本分支[课程转账及状态查询](../../server/account-credits.mjs#L259)和[正式名单校验](../../server/teaching/credit-transfer.ts)。一个发放意图下每门课有稳定子请求号、学生清单、名册版本和回执，跨班重叠学生沿用原去重规则。测试两个班、第二个子请求超时、教师换机、学生按课筛选和原号重放。已完成子批次不再转账，未完成项单独核对。

## 2　市场对话中止时无法依据本地状态断言未结算

[受管商品请求](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-managed-chat.ts#L56)每次生成 UUID。网关已按[请求编号查回执](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/server/skill-gateway.mjs#L858)，并在[返回前结算](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/server/skill-gateway.mjs#L947)。[原页中止与保存分支](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L246)在响应后仍可能退出，部分提示称本轮未结算。正常路径还会[另建本地用量号](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-conversations.ts#L207)并写入[服务记录](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-conversations.ts#L222)。本地没有记录不能证明后台未扣费。

**处理与回归**　将原发送意图、服务版本、任务和[统一市场回执](../../server/teaching/market-calls.ts)关联。浏览器取消等待后先按原号查状态，后端确认失败或未执行后才允许开始新交易。模拟结算成功后响应丢失、换设备打开服务记录、重新发送以及商品下架。首笔任务只产生一笔扣款、一笔对应分成。此处确定的是编号断开和结果不明，不能据此断言一次请求被服务端扣了两次。

## 3　同名课程在发布和查询时的分组标准不同

[解除关联](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/identity.ts#L262)会清除课程组。[发布候选班级](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L548)对无组课程按规范化课名合并，[全选班级](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L880)采用整个候选集。[作业列表](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/assignment-list.tsx#L9)和[学情分析](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/teacher-study-analysis.tsx#L13)却按各自课程 ID 分开。

**函数样本**　两门均可发布、同名、无课程组的课程 11 和 12 分别属于一班、二班。从 11 计算发布候选得到两个班，列表的分组键分别为 `course:11` 和 `course:12`。显式绑定同一组后两处一致。用户点全选才会选中两个班，不能据此推断系统会自动跨班发送。

**处理与回归**　发布、列表和统计共用学校稳定课程组 ID，缺失时按课程 ID 独立。提交时重验分组和名册版本。验证同名未关联、已关联、选班后解除关联三种状态。

## 4　作业仍能作答，错题却失去关联

[按班转换题目](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L671)对所有非基准课程清除 `sourceQuestion`，即使只勾选另一个班也如此。资料仅在目标班没有同名资料时清除。[题目快照](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/assignment-items.ts#L30)允许沿用草稿正文，因此题目仍能作答，但题源和知识点都可能消失。[错题关联](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/study-review.ts#L25)先按题号及版本，再按知识点找关联题，两者皆空就找不到对应自测。

**函数样本**　同组 A、B 班，教师选择一题 100 分的简答题。A 班快照保留 Q 的第 1 版及知识点。B 班校验也通过，保留题干和参考答案，丢失题源和知识点。对已停用的原题，草稿有完整题干时也能走独立副本分支。这种兼容处理有保留历史内容的价值，需要区分已经发布的历史快照和正在新发的题库题。

**处理与回归**　原选题、逐题校验与提示不变。[现有正式组卷](../../server/teaching/commands.ts#L90)逐班核对发布资格、题号、版本、资料标识与名册。允许发布的原题保留同一来源。失效或缺资料时通过现有错误反馈说明受影响班级和题目，禁止静默转成手填题。已发布试卷继续按历史快照评分。

## 5　多选题对索引格式的解释不同

[生成约定](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/student-quiz-ai.ts#L19)规定从 0 开始的整数数组。[页面解析](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/student-quiz-ai.ts#L66)会把部分数字字符串按从 1 开始转换，[网关校验](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/server/skill-gateway.mjs#L247)要求合法整数。使用相同题干、资料证据、选项甲乙丙丁和解析，调用两端原函数得到以下结果。

| 模型返回的 correctAnswers | 页面解析 | 网关校验 |
|---|---|---|
| `[1,2]` | 乙、丙 | 通过 |
| `["1","2"]` | 甲、乙 | 拒绝，correct-index |
| `[0,2]` | 甲、丙 | 通过 |
| `["0","2"]` | 拒绝 | 拒绝，correct-index |

**处理与回归**　统一采用零基整数契约，禁止对歧义输入自动改答案。复用上游已有的[校正流程](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/server/skill-gateway.mjs#L512)，校正后复验题干、选项、证据与答案。测试非法、重复、越界、缺失、顺序不同的索引。网关可以先拦截或修复，本样本只证明函数存在差异，未证明正式学生答卷已被错误计分。

## 6　小组检索在发送前后换了查询条件

上游 #136 已把[展示报价](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/room-composer.tsx#L72)和[模型消息](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/room-composer.tsx#L105)改为用去除 @ 名称的本轮问题检索。[发送校验](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/room-composer.tsx#L99)经[重新报价](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-conversations.ts#L107)、[回复归档](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/room-service.ts#L16)经[来源重算](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-conversations.ts#L194)仍用展开后的讨论上下文。[新增测试](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/tests/product-knowledge.test.mjs#L84)只覆盖报价和模型提示词两步。历史讨论与当前问题主题不同，可能命中不同资料，导致预检或来源记录与实际回答不一致。真实回复按实际用量计费，估价与实付不同本身不能说明计费错误。

**处理与回归**　同一轮保留原问题、上下文及授权版本，报价、预检、提示词和引用回执共用检索结果。权限或版本变化时重验。用两段主题无关的讨论验证同步和异步检索、断流续读及引用一致性。

## 7　考前提示与可用操作不一致

[考前冲刺说明](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L460)在有开放题和历史错题时提示默认重练最近 5 道。[动作定义](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/learning-scenes.ts#L9)只提供梳理重点、错题复习和开放自测。[动作处理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L467)虽有 `retryWrong` 分支，但现有场景未注册这个动作。选择错题复习会形成复习提问，不能视为完成了 5 道重练。

**处理与回归**　后台只为原选择器提供仍开放、版本一致的题目和历史作答记录。是否改变原默认选择或调整提示交给上游决定，本分支不增加重练按钮。覆盖无错题、少于 5 道、超过 5 道以及部分已撤题的场景。

## 证据边界

第 3、4、5 项从固定提交的源文件读取对应函数，在本机内存中用合成数据调用。分组样本只假定两门课程都允许发布，作业样本只替代生成的随机 ID。其余为源码路径核对。未执行浏览器端到端、服务器转账、模型推理、故障注入、压测或生产验收。
