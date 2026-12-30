# AI 调用额度与对账

上线前按[学校 AI 生产预算策略](ai-production-budgets.md)核对学校、课程和账号三层额度。用 `npm run ai:report -- --budgets` 查看当前签发方已配置的规则与 UTC 当日余量。该选项单独使用，不与滚动窗口或异常明细混用。

## 启用与权限

1. 按[教学库恢复流程](teaching-recovery.md)暂停写入和付费派发，在同一恢复点备份 PostgreSQL、Redis 钱包、回执和队列。保留旧版程序、配置与规则文件。
2. 在受信任的服务端配置 `TEACHING_DATABASE_URL` 和本校 `SKILL_SESSION_ISSUER`。新库运行 `npm run teaching:migrate`，已有库按恢复流程升级候选库。确认[迁移 021](../server/teaching/migrations/021_ai_accounting.sql)和[迁移 022](../server/teaching/migrations/022_provider_evidence.sql)均已生效，再切换网关和工作进程。
3. 统计和异常报表账号只读 `teaching` 下的 `studio_provider_calls`、`ai_settlements` 和 `ai_denials`。查看预算另需读取 `ai_limits`。规则维护账号需读写 `teaching.ai_limits`。命令仅操作当前签发方的数据。限制数据库凭据、规则文件和异常明细的访问，避免将其提交到仓库。

[统一计量](../server/ai-accounting.mjs)在配置 `TEACHING_DATABASE_URL` 后启用。运行账号需要读取上述四张表，并能插入和更新调用与结算、插入拒绝记录。只读检查会验证这些权限。缺少计量表或无法登记时会停止派发。未配置教学库的独立网关沿用原流程。

覆盖后台 Studio、教学和通用聊天、技能、供应商对话、记忆模型、受管语音与媒体、数字人声音生成。浏览器直连、本地独立模型桥、自带密钥的 Grsai 代理不经过这套计量。旧 Studio 记录可参与学校、模型和课程汇总，缺少账号摘要的记录无法追溯到个人。升级前已暂存的回复和媒体任务没有调用编号，恢复时沿用原回执，不补造历史用量。

## 试点项目的独立日账核对

[迁移 022](../server/teaching/migrations/022_provider_evidence.sql)保留历史账本，在后续派发时记录项目和供应商响应编号。旧调用的未知归属保持为空。升级前先按[恢复流程](teaching-recovery.md)准备旧版本和配套恢复点，旧版不能直接连接 022 库。未绑定的存量环境不得自动登记为试点学校。

### 付费入口

按[单校部署隔离](pilot-isolation.md)登记受校方管理的专用 OpenAI 项目。平台服务仅持有项目级调用凭据。启用试点后，未配置项目、没有计量上下文或学校缺少金额与并发上限时，平台拒绝新的受管 OpenAI 文本派发。额度规则维护与教务导入命令也会核对数据库归属，须有读取学校签发方和本校绑定的权限。课程、账号限额仍按[预算策略](ai-production-budgets.md)另行核准。

网关和 Studio 复核统一发送 [OpenAI-Project 及请求追踪头](https://developers.openai.com/api/reference/overview/)。异常报表的 `call_ids` 与 `provider_request_ids` 依次对应。超时或没有有效响应编号时保留空值。试点未纳入 OpenAI 向量和重排序收费，禁止通过这些路径派发。其他供应商和浏览器直连仍需单独核实，未核准的付费入口应保持关闭。

### 独立报表账号

使用单独的对账进程和只读数据库账号。由学校登记台账提供 `PILOT_SCHOOL_ID`、`SKILL_SESSION_ISSUER`、`PLATFORM_ORIGIN`、项目编号和已结束的 UTC 日期。报表进程不需要平台签名材料、钱包令牌、模型调用密钥或学校绑定密钥。所需 PostgreSQL 权限除连接目标数据库外如下。示例角色需预先创建。

```sql
GRANT USAGE ON SCHEMA teaching,pilot TO daily_auditor;
GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO daily_auditor;
GRANT SELECT(iss,provider,model,price_version,provider_project_id,provider_request_id,http_status,
 input_tokens,cached_tokens,output_tokens,cost_nano_usd,pricing,responded_at,started_at,outcome,lease_until)
 ON teaching.studio_provider_calls TO daily_auditor;
```

以下两种方式均要求项目、签发方、站点和学校编号与已登记信息一致。

```sh
npm run ai:report -- --openai-export /private/day --project proj_sample --utc-day 2026-04-01
npm run ai:report -- --openai-api --project proj_sample --utc-day 2026-04-01
```

- 离线方式只读取目录内的 `usage.json` 和 `costs.json`，须为未经改写的两个 API 响应。保留原始来源、导出时间与 SHA-256，审核账号无需供应商密钥。
- 联网方式须由授权人员在独立对账进程临时注入 `OPENAI_ADMIN_KEY`。禁止在平台、执行服务和浏览器设置该凭据。命令通过已锁定版本的官方 SDK 各读取一次[用量](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/completions/)和[费用](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs)，只允许官方地址，不重试、不跟随重定向、不调用模型。

两个查询均使用一个项目、UTC 零点至次日零点的左闭右开区间，`bucket_width=1d`，`limit=1`。用量按 `project_id,model,service_tier,batch` 分组，费用仅按 `project_id` 分组。支持标准档非批处理文本、明确快照和完整的项目美元总额。账单需要分页、有其他分项或调整、费用精度超出十亿分之一美元时，请转人工核查。计入缓存的输入和输出中的推理部分不再重复相加。

退出 0 表示输入的数字相符，1 表示输入、范围或服务无法核实，2 表示金额、用量、派发项目或请求凭证存在差异。独立核账会检查本库中同一项目出现在其他签发方、当日请求号在同校或同项目跨日重复的情况。大库先在只读副本评估扫描开销。仅直连读取时 `sourceVerified` 为真。绑定核对只证明登记信息与本库账本匹配，无法证明项目独占。

供应商汇总没有逐笔请求映射，`requestLevelVerified` 和 `paymentVerified` 均保留为 false。即使总额相符，其他收费与优惠也可能恰好相抵。放行前由财务另取费用明细，按项目和 `line_item` 逐项核实调整、抵扣、结单和实际扣款。遇到报表延迟须待供应商数据入齐再核对。

## 供应商日账核对

原有 `--statement` 适用于人工整理的汇总表和历史估价复核。此命令只读教学库，不连接 OpenAI，不读取供应商密钥，也不改变积分、预算或核账状态。旧记录可按数字比较，已明确记录在其他项目的派发会阻止一致判定。跨日检测可能读取较早的账本记录，大库先用副本评估开销。

1. 由财务或运维独立核实学校、项目和密钥的历史归属。021 的普通调用记录没有项目编号，须确认该校所有受管 OpenAI 调用只使用该项目，项目也没有其他调用者。共用项目、跨校共用凭据、服务档位不明或导出不全时，保留原件并转人工核账。
2. 从[供应商用量和费用页面](https://help.openai.com/en/articles/10478918-reviewing-api-usage-and-costs)取得同一项目、完整 UTC 自然日的用量和费用。等数据入齐，保留导出范围、原件及其摘要。每日按确切模型快照合并各接口和各阶段的请求、输入、缓存输入、输出。缓存已包含在输入里，推理已包含在输出里。金额用整个项目当日的美元金额，不能用平台估价或钱包积分反填。
3. 将两份导出人工整理为如下 UTF-8 JSON。这里用的是演示数字，命令不直接读取原始 CSV。金额按十亿分之一美元的非负十进制整数字符串填写，用十进制定点换算，精度不足或含不明调整时保留差异。文件放在代码库以外。

```json
{
  "issuer": "https://school.example",
  "provider": "openai",
  "project": "proj_sample",
  "day": "2025-06-09",
  "complete": true,
  "exclusive": true,
  "currency": "USD",
  "spendNanoUSD": "286500",
  "usage": [
    {"model":"gpt-5.4-mini-2026-03-17","requests":1,"input":100,"cached":20,"output":50}
  ]
}
```

从学校部署清单取得项目编号，从核账任务取得日期，并与文件独立比对。签发方来自当前服务端配置。

```sh
npm run ai:report -- --statement /private/statement.json --project proj_sample --utc-day 2025-06-09
```

| 退出码 | 判断和处理 |
| --- | --- |
| 0 | 声明范围内的请求数、各项用量及项目合计估价都与输入一致。仍须独立复核项目归属、文件来源和实付凭证。 |
| 1 | 文件、签发方、项目、日期、快照或数据库配置不合要求。检查原始资料，禁止补造数据。 |
| 2 | 差额或证据不全。正数代表供应商侧较多，负数代表平台侧较多。缺账、缺价、历史费率不明、跨日响应或跨日未收回的调用租约都会阻止一致判定，金额差为 `null` 时不得按零处理。 |

程序逐次统计派发，包括续写、修复和复核。项目日费用无法单独证明某笔请求的实际扣款。`projectBindingVerified`、`sourceVerified` 和 `paymentVerified` 均保持 false。发生差异时检查导出延迟、跨日、其他流量、折扣和费用调整，结合异常报表、钱包凭证及财务原件处理。禁止因差异重新派发模型请求、自动补扣或退款。

## 设置或撤销额度

每个 UTF-8 JSON 文件只放一条规则。例如将全校限制为每天 100 次、同时 2 次。

```json
{"scope":"school","subject":"*","dailyCalls":100,"concurrency":2}
```

```sh
npm run ai:limit -- /srv/ops/rule.json
```

将路径替换为服务端规则文件的实际路径。`scope` 与 `subject` 支持四种组合。

| 范围 | 填写的字符串 |
| --- | --- |
| `school` | 固定为 `*` |
| `course` | 课程编号，如 `"42"` |
| `account` | 账号标识，服务端按学校散列后存储 |
| `model` | 报表中的模型名，同名模型跨供应商合计 |

匹配的规则同时生效，任一超限即拒绝派发。同校同范围同对象的写入会**整条覆盖**，省略的限制随之清除。至少指定一个非负整数限制，填零仍生效。要撤销上述规则，将文件内容改为 `{"scope":"school","subject":"*","remove":true}`，再运行同一命令。恢复旧规则时重新提交保存的完整文件。

- `dailyCalls` 和 `dailyNanoUSD` 按 UTC 自然日计算。生成、续写、修复和复核逐次登记，失败也占次数。读回执、轮询已有媒体任务和额度拒绝不增加次数。
- `dailyNanoUSD` 以十亿分之一美元计。派发前先预留，取得可估价用量后用估价替换预留。若本次付费请求无法预留，或匹配范围内当天已有付费请求既无估价也无可靠预留，启用金额限制会阻止新的付费请求。本地模型仍受次数和并发限制。
- `concurrency` 统计尚未收到响应且租约有效的请求，跨 UTC 午夜继续占用。租约到期只释放并发名额，不能据此判断供应商是否扣费。

金额仅适用于有可信价格上界的调用。当前复用 Studio 固定的 OpenAI 文本价格快照和 TokenLens。预留按请求字节数加格式余量和输出上限估算，不计缓存折扣。已知标准档、模型快照和用量细节才结转估价。对于语音、图像、视频或其他无适用费率的远程服务，可先按模型设置次数、并发限制。全校金额额度会同时阻止这些服务。模型名匹配配置中的实际名称，别名和快照名称要分别设置。课程额度仅覆盖经过身份授权并附带课程编号的请求。

异步视频提交后继续占用并发名额。轮询临时失败仍保留原任务，明确失败或成功后结束占用。若停止轮询，租约最长覆盖 90 秒提交、20 分钟任务保留期及 15 秒余量。停止轮询无法保证供应商取消生成。

## 查账与异常处理

```sh
npm run ai:report -- --days 7
npm run ai:report -- --days 7 --exceptions
```

`--days` 可省略，默认 7，范围 1–365。报表从当前时刻回看指定天数，每天按 24 小时计算，以派发时间筛选。**`--days 1` 与当天 UTC 额度的起算时间不同。** 迁移保留旧 Studio 记录和原费率版本，不补录历史网关请求或积分。原有 [Studio 报表](studio-quality.md)仍只查 Studio。

| 查看项 | 核对方法 |
| --- | --- |
| `rows` | 按渠道、供应商、模型看 `attempts` 和 `failed_attempts`。`estimated_usd` 只合计可估价请求，已包含 `failed_usd`。`reserved_usd` 单列尚无估价的预留。全组无估价时金额为 `null`，实际费用以供应商账单为准。 |
| `confirmed_points` | 同一 `invocation_id` 的已确认积分只归到窗口内首个非复核请求。每 10,000 个 `confirmed_units` 等于 1 积分。未确认金额不能计入已扣积分。 |
| `health24h` | 固定回看 24 小时。未收到响应或 Studio 已收到响应但尚未记录校验结果的调用，租约有效时计入 `active`，否则计入 `stale`。`unknown` 为排除在途后缺少有效用量，`unpriced` 为已知用量但费率不明。`blocked` 为已登记的额度拒绝次数，顶层同名字段覆盖所选天数。 |
| `denials` | 按规则范围和原因汇总拒绝。每次只记一个命中原因，区分次数、并发、金额上限和费用未知。 |

出现异常时加 `--exceptions` 按调用组查看时间、状态和失败次数。队列积压、续写和回执冲突按 [Studio 运维手册](studio-pilot-operations.md)核对。

- 核对**供应商费用**时，注意 `unknown_usage` 包含仍在途的请求。先查 `health24h.unknown` 和 `stale`，再核对供应商记录。即使修复成功，先前失败的尝试仍可能产生费用。
- 核对**积分**时，先查原回执和钱包流水。`unconfirmed` 包含待核实的 `pending`、凭证不符的 `mismatch`，以及无结算行且通过校验但未确认回执的 Studio 生成项。免费渠道缺少结算行不会单独触发告警。`declined` 表示结算被拒绝。凭证缺失或不符时保留现场，禁止盲目重发、再次扣款或退款。

在受限运维环境内，用 `invocation_id` 对照 Redis 原有 `skill:usage` 或 `voice:usage` 流水的 `aiInvocation`，再核对金额、账号与时间。该标识不会随用户流水返回。`call_ids` 按供应商调用时间排列。OpenAI 文本调用同时将此标识作为 `X-Client-Request-Id` 发送。调查时仅共享必要的调用编号，不导出钱包流水、题目或音视频内容。

## 运行监控

生产服务启用教学钱包后，在启动时和每 60 秒执行一次核账。网关在扣积分前登记结算意图，原 Redis 脚本同时写入保留 7 天的核账凭证。每轮读取最多 100 笔已等待 30 秒的记录。只有凭证匹配才自动确认。无凭证会轮转到后续批次，凭证不符转入人工核查。Studio 也可凭原步骤的私有回执确认。原回执丢失后，已确认和待核查的同一请求仍会被阻止再次扣款。不同 Studio 步骤独立结算。

- `ai-settlements` 报告 PostgreSQL 或 Redis 核账依赖异常和恢复。Redis 暂不可用时仍读取教学库积压。
- `ai-accounting` 以 `snapshot`、`backlog`、`unavailable`、`recovered` 报告健康变化。待核实、凭证不符、未确认、在途与租约过期统计不设 24 小时截止线。未知用量、无价调用和额度拒绝滚动看 24 小时。采样失败时不能推断积压为零。
- 出现持续积压时，先确认依赖与数据库权限，再用 `--exceptions` 扩大时间范围核对。超过凭证保留期或有冲突时，依照钱包流水和供应商账单逐笔人工确认。后台不会重新调用模型、补扣积分或退款。

## 真实模型费用验收

常规 `npm run test:ai-accounting` 用临时数据库、Redis 和模拟模型测试，不需要供应商密钥。独立验收入口会发出付费请求。先核对 [GPT-5.4 mini 官方报价](https://developers.openai.com/api/docs/models/gpt-5.4-mini)，确认当前费率与[计量目录](../server/teaching/studio-cost.ts)和[独立验收公式](../tests/ai-cost-fixture.mjs)一致。费率变化时先暂停验收并复核两处计算。

在独立工作副本和可用的本机 Docker 环境中，沿用批阅验收的 `REVIEW_OPENAI_ENV` 指向已授权的配置文件。也可由受信任的进程提供 `OPENAI_API_KEY`。仅在获得本次费用授权后执行，输出文件须是仓库外受限目录中的新文件。

```sh
node --experimental-strip-types tests/ai-cost-live.mjs --live-openai /private/evidence/one-call.jsonl
```

- 只允许一次官方 Chat Completions 文本请求，固定模型快照、标准服务档位、合成课程材料、请求字节数及输出上限。脚本独立检查单次预留不超过 0.05 美元，再用供应商返回的模型、档位、输入、缓存、输出和推理计数核对账本。已定价的 OpenAI 请求显式使用标准档，避免项目默认档位与预算价格不一致。[服务档位说明](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
- 同一次调用模拟 Redis 扣款后的响应丢失。检查结算由 `pending` 恢复至 `confirmed`、两个网关重放原回执、钱包仅扣一笔、三级额度只保留实际估算。按每千 token 的积分费率定点计算，两类费用合计后舍入至 0.0001 积分。旧回执按原金额核对，不追补差额。
- 输出只包含核账元数据，含内部调用编号和供应商请求编号。出现超时或只留下预留记录时，请先核实原请求；不要更换文件名自动重跑。每个新文件对应一次单独的费用授权。请求的用量与估价不能证明最终实付，`invoiceNanoUSD` 留空表示尚未独立核实账单。按 [OpenAI 用量与账单说明](https://help.openai.com/en/articles/10478918-reviewing-api-usage-and-costs) 对照同一项目、模型、档位及 UTC 时段的 Usage 和 Spend，并扣除其他流量影响。

## 版本回滚

先停写并保留新库和异常明细。按[回滚判定](teaching-recovery.md#回滚判定)校验配对检查点、旧版迁移清单及对应的 Redis 状态。若已有新增调用或扣款，先逐笔核清增量，再决定是否切回配套旧库和旧程序。不要删除迁移记录或让旧程序直接连接升级后的库。
