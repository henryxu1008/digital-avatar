# P4　积分、订单与退款

财务切换以单校、独占 Redis 和同批备份为单位。统一服务复用 PostgreSQL、Redis Lua、SQLite、现有支付接入、费率引擎和应用的恢复定时器。真实站点由学校核实账户、期初、商户和审批人。演示数据不得导入真实账户。

## 4A　先核清旧账

1. 停止会写账的旧服务、调度和浏览器发放，等待正在执行的请求收尾。停止普通余额查询，它们可能释放到期预留。保存同一停写点的 PostgreSQL、Redis、`PAYMENT_DB`（含 WAL 或一致性备份）和旧调度凭据。先在隔离副本演练。
2. 用现有 `npm run teaching:migrate` 依次安装至 047，按[角色授权](pilot-grants.md)重新生成并核对 Web 和目录权限。保留完整旧版凭据。Web 可以读取核账结果，只有独立核账操作员能追加快照。试点应先通过既有校验和存储绑定，禁止把一校数据交给另一签发方。
3. 指定 `SKILL_SESSION_ISSUER`、`SKILL_REDIS_URL`、`SKILL_REDIS_TOKEN`、`TEACHING_DATABASE_URL` 及该站点的 `PAYMENT_DB`。快照有外部期初时，用审批过的 JSON 清单按账户提供万分之一积分的安全整数，例如 `{"S001":50000}`。已有初始化流水的额度不能重复计入。每次复核使用同一份期初。没有外部期初时省略 `--opening`。
4. 运行只读核账，核对每个账户、教学班、班级、订单和异常记录。终端输出含账号和财务摘要，应保存在受控目录。`--silent` 便于直接重定向 JSON。退出码 0 表示账目通过，2 表示存在待处理项，其他失败应视为核账未完成。
5. 确认使用同一停写点后用 `--record` 记录影子账本。它重新读取并核对源数据，在单个 PG 事务中追加批次、逐条摘要及缺失的已核清账户基线。它不操作 Redis 余额、预留或订单。即使发现差异也保存异常证据并隔离账户，不能定位归属时全局暂停。核清原始证据后重新出具批次，不覆盖旧报告。

```sh
npm run --silent wallet:audit -- --opening ./approved-opening.json
npm run --silent wallet:audit -- --opening ./approved-opening.json --record
```

### 核账权限与报告

操作员使用隔离的数据库连接。核对源时 Redis 只需 SCAN、SSCAN、MGET、LLEN 和 LRANGE。已绑定试点继续执行原有的隔离校验，SQLite 按只读方式打开。试点还需按现有权限核对 `teaching.schools` 与 `pilot.binding`。

从 047 起，预览也包含 P5 的计提与 P6 的实际到账对账。即使发放开关关闭，也要核对历史结算。示例中的 `wallet_auditor` 代表独立核账角色。以下授权只读取对账所需的市场与交付列，无需读取会话内容、校方身份或 `market_settlement_lines`。禁止把 Web 的市场写入权限授给核账角色。

```sql
GRANT USAGE ON SCHEMA teaching TO wallet_auditor;
GRANT SELECT ON teaching.courses,teaching.wallet_heads,teaching.wallet_entries,
 teaching.wallet_intents,teaching.wallet_confirmations TO wallet_auditor;
GRANT SELECT(iss,attempt,task_id,owner_id,author_units,charged_units,platform_units,commission_units)
 ON teaching.market_accruals TO wallet_auditor;
GRANT SELECT(iss,task_id,product_id,version,buyer_id) ON teaching.market_calls TO wallet_auditor;
GRANT SELECT(iss,id,owner_id) ON teaching.market_products TO wallet_auditor;
GRANT SELECT(iss,product_id,version,spec) ON teaching.market_versions TO wallet_auditor;
GRANT SELECT(iss,id,author_id,status,points) ON teaching.conversation_tasks TO wallet_auditor;
GRANT SELECT(iss,id,owner_id,product_id,version,line_count,units) ON teaching.market_settlements TO wallet_auditor;
GRANT SELECT(iss,batch,approved) ON teaching.market_settlement_decisions TO wallet_auditor;
GRANT SELECT(iss,batch,charge) ON teaching.market_settlement_claims TO wallet_auditor;
GRANT SELECT(iss,batch,attempt) ON teaching.market_settlement_payments TO wallet_auditor;
```

保存批次的操作员另需对 wallet_audits、wallet_shadow_entries 的 SELECT 和 INSERT，以及对 wallet_heads 的 INSERT。不要将这组导入权限并入 Web 角色。命令只会新增比对点，不能修改已有比对点。每次保存都会写入全量摘要，需提前核对容量和留存期限。

```sql
GRANT SELECT,INSERT ON teaching.wallet_audits,teaching.wallet_shadow_entries TO wallet_auditor;
GRANT INSERT ON teaching.wallet_heads TO wallet_auditor;
```

| 报告字段 | 处理方式 |
| --- | --- |
| `ok`、`runId`、`recorded` | 只有已保存且通过的批次可以交接自动发放。预览编号不代表已入库 |
| `wallet.accounts`、`wallet.groups` | 逐户及按课程、教学班核对。对历史上只有课程号的行，按同批课程目录查找班级，缺失的归属不能从姓名猜测 |
| `issues`、`blockedAccounts`、`blockAll` | 按账户和原业务编号核查。发现孤立证明、余额不符、历史改写或快照漂移时保留现场，停止受影响的命令 |
| `journal_pending` | 交给统一钱包按原尝试号核实。证明缺失且比对点不一致时须人工核查同批备份。正常恢复后再次保存核账报告 |

`wallet-audit.mjs` 通过 SCAN、SSCAN 和分页 LRANGE 全量读取分户与全局记录，两轮校验源摘要。动态扫描不能取代同批停写快照。旧流水按列表尾部序号和原文摘要对齐，新增记录不改变旧序号。页面最近 1,000 条和支付页面最近 100 条只用于展示。核算规则如下。

- 期初加已确认入账减实际扣款，应等于可用额加有效预留。`differenceUnits` 单独暴露未释放的到期冻结，扣除已解释的到期冻结后得到 `unexplainedUnits`。过期项须由正常钱包回补再复核。
- `account:ledger` 包含初始化、发放、兑换、转账及实验奖励。按原发放主体、业务号、名单版本、课程、收款人和凭据校验。转账借贷相抵。兑换按人去重。
- `skill:usage` 和 `voice:usage` 核对全局与分户副本，免费测试和平台承担的用量单列。`wallet.performance` 独立列出可核算的作者计提和资料不足的历史用量，使用原发布版本与费率，计提不产生付款。供应商成本保留在原计量记录。
- `payment:ledger` 正数充值、负数退款。订单法币以分计，积分用整数单位。`payments` 单列实收、到账、外部退款、积分冲正和财务登记。订单已付但未入账、到账后状态待回填、退款待冲正或待登记会保留为未结事项，允许按凭证继续处理。不能把它们视作已核清。

## 4B　交接统一钱包

`server/production.mjs` 将同一个钱包交给管理员发放、教师转账、兑换、实验奖励、模型、媒体、语音、支付和退款。旧账户没有核清基线时拒绝写入。新空账户从零开始。校园积分管理员需要明确的 `credits:manage`，教师仍需匹配当前课程与名单版本。

- `wallet_intents` 先提交意图。按账户排序获取 PostgreSQL 会话锁，钱包使用独立直连池，不能使用会在语句间更换后端连接的事务池。Redis Lua 在同一操作中校验版本、金额和预留，执行原有脚本、写业务凭据与不含回复正文的永久证明。`wallet_confirmations` 和 `wallet_entries` 在同一事务确认，`wallet_heads` 保存最新比对点。预留、续额、释放只在可用额和在途额间移动。
- 托管通用对话、独立复核、课程答疑、分身试问、市场与群聊服务、语音及媒体生成核对服务端用量回执，保存回答或产物，再刷新账户余额。客户端不再从已刷新的余额扣一次，也不据本机分成计算给作者入账。自带连接和演示按各自原有规则处理。
- Redis 响应丢失时按尝试号取证。未到达 Redis 的尝试在原版本、原余额和原预留仍匹配时封存为未执行，延迟到达的旧请求无法再次生效。无法证明时停止相关业务。不要手工删去凭证、按单次超时重发模型请求或直接改余额。短期内容回执到期后，原调用记录仍可防重。
- 由当前工作台启动[自动发放](credit-automation.md)。旧编号跨管理员核验通过、服务端预览与当前名单一致后才能确认启用。关页、重启、重复启动或跨日补录都用原批次。后台缺少可信访客目录时不自动发放访客积分。
- 正式完整链路需要 PG。显式关闭教学库的兼容部署仍使用 Redis 原子脚本与原凭据，没有 PG 跨库证明、影子批次或新版自动发放。只读 CLI 可检查 Redis 与 SQLite，但不能据此批准完整切换。

## 4C　支付、回补与退款

参见[支付配置及操作流程](payments.md)。只有已核验且与钱包完全一致的访客编号可进入真实充值路径。校园 OIDC 模式没有该访客映射，保持禁用。`PAYMENT_WALLET_READY` 默认关闭。

保留原订单号与渠道交易号。已验证收款的订单先记入 `paid_pending_credit`，原单入账成功后回填 `credited`。服务启动及每分钟检查已受理的待到账和待冲正记录，不重新发起支付或现金退款。缺通知时通过原单发起验签查单。全额退款依次记录人工核验的外部回单、显式确认的钱包冲正和财务凭据。可用额不足转人工，不能消耗其他任务的预留。旧线下财务记录缺少外部证明时保留待核。

## 验收与恢复

运行 `npm run test:backend:p4`。测试使用 Docker 中的 PostgreSQL 16、Redis 7、临时 SQLite、本地模型响应、模拟签名和 Playwright。Windows 可设置 `DIGITAL_AVATAR_BROWSER_CHANNEL=msedge`。服务端和浏览器可分别运行 `test:backend:p4:server` 和 `test:backend:p4:browser`。

恢复时保持外部调用、真实支付与自动发放关闭。先核对数据库检查点及同批 Redis 和 SQLite，运行只读报告并保存原凭据。仅对有证明的在途交易执行正常恢复，重新停写并核账，确认差额为零、无未决证明及异常订单后再开放。旧版本不能识别新冲正及去重记录时保持只读，修正后前移。仅在没有新增交易且能恢复同一完整停写点时才可整体回退。
