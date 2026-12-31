# 单校试点退出与数据交接

启用[私人分身](unified-backend-p01.md)后，交接清单包含 PostgreSQL 中的现行和归档分身、不可变文本版本、来源标识和回执，以及 Redis 中的课程发放记录。按校方约定处理每份副本、浏览器未提交草稿和用户已下载的文件。撤销登录不会远程清除个人设备上的文件。

启用[资源与挂载](unified-backend-p2.md)后，还要交接上传清单与分片、原件、技能包、笔记、音色、工作区快照、版本与挂载、索引、复核记录和回执。使用 S3 时核对私有桶、恢复归档中的原件副本及校验结果。交接完成后按学校留存约定处理桶内分片和独立执行服务的输入输出，收回存储凭据。

适用于试点结束、学校要求撤回或验收失败后的有序退出。紧急情况先按[应急停用](school-emergency.md)封闭入口并通知负责人。退出命令只读核对冻结源库及证据，不会切流、停机、改权限、导出师生数据或删除数据。即使返回 `eligible-for-exit-review`，仍需学校和运维复核。实验标记 `simulation` 始终阻断真实退出。

## 1. 先封闭入口并收回授权

以下操作由各自授权人员按审批工单执行。在试验中只操作独立副本。每次操作先确认学校、目标、发布、配置和实际账号。保留只读审计、恢复和监控能力直到交接完成。

1. 校方冻结新增名单和变更，登记退出工单、影响范围、留存责任人和最迟恢复时间。运维关闭普通师生入口，保留仅供批准的测试设备核对主动撤权的受控连接，停止接收外部写入，停教务调度并确认没有未结束的导入。通知独立值班人员，记录预期的就绪告警及实际送达情况。数据库不可用时维持入口封闭。
2. 值班员按[全校停用](school-emergency.md)执行 `npm run teaching:school-control -- "$SUSPEND"`。例如文件内容为 `{"scope":"school","action":"suspend","ticket":"EXIT-101"}`。保持校级停用有效，核实两台以上原设备的会话被拒绝，核查重新登录也被拒绝。记录设备凭证后关闭剩余测试入口。由校方撤回 OIDC 客户端、身份源、同步凭据和外部访问权。
3. 额度管理员核对原规则并保存原值，按[权限初始化](pilot-grants.md)使用独立的 `budget` 登录执行 `npm run teaching:school-stop-dispatch`。核对 `dispatchStopped` 为真，确认学校级每日次数、并发和金额均为零。只设置金额为零仍可能允许零成本派发。按[模型值班手册](school-model-ops.md)逐项撤销授权，包含未显式收回的过期记录。让受控后台完成工单处理并核对供应商端的在途调用。
4. 先处理已接收的任务和账务，再停止后台写入。检查 Studio、排队和失败保留任务、Redis 答疑待投递、实验奖励、部分响应、预留和异常结算，按[核账手册](ai-accounting.md)核清供应商与平台记录。保留原始收据，不重发请求。出现未确认费用、无法交接的任务或证据缺失时维持停用并上报。停掉应用及可自动重启的写入进程，收回其连接权限并核实在途写事务已经结束，记录实际停写时间。
5. 仅在停写后按[审计外存](audit-export.md)导出，再由独立账号核验。按[联合备份恢复](pilot-recovery.md)对本次冻结点创建归档，执行 `drill`。退出复核须用退出时同一发布 SHA、配置版本及迁移目录进行原版恢复，归档的 `release` 写完整 SHA，不能混入升级演练。冷恢复失效的旧会话不能证明原库已经撤权。

上述设备验证须在站点到期时间 `endsAt` 之前完成。原库同一校级停用工单记录的撤销量 `revokedSessions` 须覆盖所有实测设备。退出前核对每台设备的会话有效且互不相同。若紧急停用或到期时未能完成观察，继续封闭，记录缺失证据并提交人工处置。禁止为补取凭证延长期限或重新开放。

## 2. 按工单交接

启用[会话和 Studio](unified-backend-p3.md)的站点同时交接会话、群成员、原讨论引用、消息、附件版本、增量事件、后台任务和交付状态、作品版本与引用、复习记录。逐项核清已派发但结果未知的任务并保留供应商调用凭据、钱包回执及原始编号。迁移历史不得重新发起推理。

按[Q 的六项站点标记](pilot-admission.md)逐项核对 `schoolId`、`binding`、`release`、`configVersion`、`target` 和 `environment`。在独立受控空目录中准备以下文件，时间使用含毫秒的 UTC ISO 格式，摘要使用 64 位小写 SHA-256。只记录工单号和摘要，原始档案、名单和凭据另行保管。

| 材料 | 取得方式 |
| --- | --- |
| `policy.json` | 由审批方提供上述六项、校级停用 `ticket`、本次联合归档 `archive` 摘要、审批时指定的正整数 `maxRestoreSeconds` 与 `maxRecoveryAgeSeconds`。后者从停写时间计至核验时刻。 |
| `audit.json` | 使用独立核验任务发布的核验文件。保留其原始摘要、签发方、事件总数、最大事件编号和核验时间。 |
| `checkpoint.json`、`recovery.json` | 取同批归档内的原始检查点与成功完成的恢复演练 JSON。 |
| `inventory.json` | 双方核实的脱敏交接清单。清单与交接回执分别纳入本次审批摘要。 |
| `handover.json` | 由校方和运维在恢复、审计均完成后复核并留证，字段如下。 |
| `snapshot.json` | 最后采集冻结源库，使用独立只读账号。 |

`handover.json` 包含六项站点标记、同一 `ticket`、同一 `archive` 及以下字段。

- `checkedAt` 为交接复核完成时间，`auditDigest` 取核验文件的 `digest`，`inventoryDigest` 是双方签收的 `inventory.json` 原始文件 SHA-256。清单应按学校约定覆盖名单、作业、成绩、教学材料、对象文件、账务、审计和备份，记录数量、加密传输及接收方独立校验结果。
- `schoolApproval`、`operatorApproval` 是两张不同审批单，`received` 是接收回执，`ingressClosed`、`credentialsRevoked`、`queueDrained`、`ledgerClosed` 分别记录入口关闭、授权收回、任务清点和账务核清的工单号。上述编号使用字母数字开头，可含点、下划线和短横线。`devicesDenied` 为已核对的设备数。
- `retentionOwner` 填责任组织编号，`retentionUntil` 填未来的批准留存截止时间。单独登记保管位置、读权限、恢复密钥封存、备份副本及到期复核流程。工具不核实外部工单原件、实际接收人或实物保管位置，须交独立审批方验证。

在交接回执另填 `deviceProofs`，格式与[准入现场记录](pilot-admission.md)一致。设备数须与 `devicesDenied` 一致。每台设备在校级停用生效后、最终停写前收到通知，旧页面遮蔽后核对服务端拒绝。另填同一时段重新登录被拒的时间 `reloginDeniedAt`。不可用代理断开、停机或清除浏览器缓存代替服务端撤权。

在审计核验、恢复演练均结束后准备 `inventory.json`，双方确认后签收 `handover.json`。清单沿用六项站点标记、`ticket`、`archive`、`auditDigest`、`retentionOwner`、`retentionUntil`，填写清单完成时间 `checkedAt`。从恢复报告取 `rollbackCheckpoint` 填入 `checkpointDigest`，原样抄录 `sqliteCount`、`fileSets`。将检查点的所有 `tables` 项按原 `relation` 和 `count` 转成同名表行数对象，含空表。把独立源库快照中 `failed` 的数量填入 `retainedFailed`，逐项安排交接，最终重采源库快照。任务未排空、待核账、凭证冲突和超期调用均阻断退出。清单不记录数据正文。

## 3. 只读验收与封存

使用[权限初始化](pilot-grants.md)的 `exit` 职责。仅给采集进程注入 `PILOT_EXIT_DATABASE_URL` 和公开站点、发布配置，远程连接须校验证书。不能给它 Web、Redis、供应商、归档库或 OIDC 密钥。不得使用恢复库替代源库。

```sh
set -euC
umask 077
npm run --silent pilot:exit -- --snapshot > "$BUNDLE/snapshot.json"
npm run --silent pilot:exit -- --prepare "$BUNDLE" "$BUNDLE/policy.json"
# 审批人复核 exit-plan.json 和原始材料，独立渠道固定清单摘要后，在复核主机执行
npm run --silent pilot:exit -- "$BUNDLE" "$APPROVED_SHA256"
```

采集检查全校停用工单、实际删除会话、全部模型授权撤销、派发阻断和数据库内待办。核验还比对外存进度、归档检查点与恢复时序。清单有效五分钟，源库快照只在两分钟内有效。事先完成审批准备，超时、资料不符或命令非零退出时保全本轮材料并重新采集到新目录。不得直接以同目录提供的摘要自动批准。

审批完成后由现场人员复核入口仍关闭、后台无写入，封存最终材料并收回临时核验权限。到期时先核对续存、争议和审批，再按学校流程单独处理副本并取得处置证明。需要恢复服务时继续保持停用，补齐冻结后变更并重新执行完整的[准入验收](pilot-admission.md)，不得仅凭回退成功恢复流量。
