# 单校试点自动验收与独立监控

使用 R 交付清单的站点按[单校交付手册](pilot-delivery.md)收集下列六份证据，再通过 `pilot:delivery prepare` 和 `pilot:delivery review` 一并核对现场版本、授权和告警。R 的进程和巡检报告还包含 `deliveryId`，巡检核对实际截止时间。未绑定完整交付的六份材料只能用于诊断，检查通过仍返回 `diagnostic-only`，命令以非零状态退出。开放审批仅接受完整交付复核结果。

学校批准的第一批范围为准。工具核验材料后最多输出 `eligible-for-school-review`，交由学校决定是否开放。模拟、缺项、错校、版本不一致、过期和未授权的清单均返回 `blocked` 并以非零状态退出。审核范围只含关闭付费派发的教学流程。需要付费服务时，另行执行[预算](ai-production-budgets.md)与[独立核账](ai-accounting.md)。

## 1. 统一环境和权限

按[站点绑定](pilot-isolation.md)设定 `PILOT_ISOLATION=true`、`PILOT_SCHOOL_ID`、`SKILL_SESSION_ISSUER`、`PLATFORM_ORIGIN`。若已登记模型项目，各进程也要使用同一个 `PILOT_OPENAI_PROJECT_ID`。以下四个公开变量同时配置到 Web、执行和监控进程。请从受控发布系统取得这些值。

| 参数 | 取值 |
| --- | --- |
| `PILOT_RELEASE` | 已核验部署包的 Git 提交，40 位小写十六进制 |
| `PILOT_CONFIG_VERSION` | 配置版本编号，与归档计划一致 |
| `PILOT_TARGET` | 已批准的目标机器或集群编号 |
| `PILOT_ENVIRONMENT` | 隔离预演使用 `simulation`。实际目标环境审核使用 `target` |

缺少任一标记会使该组配置失效。四项均未设置的已有站点仍可用旧方式运行，不能生成准入报告。相同标记及站点坐标应生成相同的健康响应头 `x-pilot-release`。独立监控通过实际 HTTPS 站点检查这个值，可发现代理误接另一所学校或旧进程。摘要只标识声明的配置，不能替代对二进制来源、主机身份和变更工单的核查。正式切换采用一整组新进程，避免混用新旧版本。

- 使用 OIDC 和[教学目录](school-directory.md)，为各服务提供各自所需的连接信息。具名操作登录和 Web 运行账号均须独立，禁止数据库所有者、超级用户、角色成员关系和越权执行特权函数。DBA 仍需复核数据库层面的实际授权。远程运维连接和启用上述标记的远程 Web 数据库连接须使用 `sslmode=verify-full` 和可信的根证书，不接受重复连接参数。
- Web 沿用教学读写授权、单校绑定读取和[学校会话权限](school-emergency.md)。校级及课程行锁使用 `UPDATE(revision) ON teaching.schools` 和 `UPDATE(course_id) ON teaching.courses`。不能授予整个表的更新权，不能写教务成员、身份映射、同步策略、应急停用、审计、模型工单或预算。运行前用校方测试账号验证全部启用的业务。隔离夹具中的建角语句仅为测试使用。
- 同步、应急、模型、审计外存和巡检各自使用独立系统和数据库登录。只在环境对应的受控主机上运行命令。外存写入者和核验者分开，按[双库配置与恢复](audit-export.md)设置归档库和核验文件。独立监控只需校方公开坐标、发布标记、只读监控数据库凭据、阈值及核验文件，不得加载平台环境文件。

## 2. 独立监控

在独立监控主机上生成巡检授权清单，交 DBA 对已批准的具名登录核准。下列命令仅打印 SQL，默认角色名为 `school_monitor`。不授予原始名册、可识别的审计账号列、会话、成绩或模型参数读取权。

```sh
node --experimental-strip-types deploy/pilot-watch.mjs --grants
```

以下示例使用单校专用监控目标。实际值按校方约定的时间窗口调整。

```ini
PILOT_ALERTS=external
PILOT_MAX_SYNC_GAP_SECONDS=180
PILOT_MAX_REVOCATION_SECONDS=600
PILOT_MAX_AUDIT_AGE_SECONDS=300
AUDIT_STATUS_FILE=/var/lib/digital-avatar-audit-verify/verified.json
PILOT_METRICS_FILE=/var/lib/digital-avatar-watch/school.prom
```

1. 注入独立的 `PILOT_MONITOR_DATABASE_URL`。运行 `npm run --silent pilot:watch`。它在只读快照内查询当前数据，独立检查外部 `/healthz` 与 `/readyz`。一个端点或数据库失败时仍输出其他检查结果。不要让监控通过运维隧道绕过校园代理。Web、执行、巡检和校方源必须保持校时。
2. `external` 由独立 Prometheus 负责告警。选择 `external-and-webhook` 时，还要求[同步任务](school-feed.md)提供成功的通知记录，首次验收前要演练故障和恢复。两种方式均须实际验证告警收到和恢复。监控检查调度间隔、卡住的同步、校方数据剩余有效期、过去 24 小时撤权记录、外存核验时效、全校停用和超过 5 分钟未处理的模型申请。监控失败会非零退出。停机期间还应按 J、K 的日志检查任务与账本积压。
3. 使用 [service](../deploy/digital-avatar-watch.service) 和 [timer](../deploy/digital-avatar-watch.timer) 模板。核对 Node 路径与运行目录，预建仅巡检用户可写的指标目录，授予采集进程只读组权限。核验文件需通过独立只读路径提供。分机传输时验证权限、内容和同步间隔。监控不写审计文件。
4. 使用 [node_exporter textfile collector](https://github.com/prometheus/node_exporter#textfile-collector)，将上述目录设为 `--collector.textfile.directory`。配置独立 Prometheus 抓取任务 `job_name: school-pilot`，每目标只监测一所学校。为目标配置校方标识标签，使用单独管理的固定目标清单。加载[告警规则](../deploy/pilot-alerts.yml)并通过学校批准的 Alertmanager 路由通知值班人。轮询模板每轮结束 30 秒后再运行，建议抓取间隔 15 秒。规则检查采集失败、采样过期或缺失、巡检项失败及整组目标缺失。目标从服务发现错误消失时还须对照校方资产清单，监控系统自身停机需由另一个独立渠道发现。
5. 在隔离副本停掉调度、模拟旧核验文件、数据库不可达、错校反代和采集进程中断。核实触发及恢复时间、接收人和工单号。不要为制造故障操作在用服务。按 [Prometheus 官方规则测试](https://prometheus.io/docs/prometheus/latest/configuration/unit_testing_rules/) 执行 `promtool check rules deploy/pilot-alerts.yml` 和 `promtool test rules tests/pilot-alerts.yml`。

## 3. 收集六份独立证据

巡检通过同一只读事务核对目录、审计、学校预算、模型账本和 Studio 任务。迁移后按[岗位清单](pilot-grants.md)重新生成并核验 `monitor` 与 `exit` 的列授权。不要为方便查询授予整表权限。

- `budget` 要求学校级每日次数、金额和并发都为零。核对 `dispatch_stopped=1`。缺项、非零值或额度被撤回时，检查预算变更工单并由额度管理员重新停派。
- `ledger` 检查未结束、已超期和未确认的模型调用。进入复核前，`ai_active`、`ai_stale`、`ai_pending`、`ai_mismatch`、`ai_unconfirmed` 都应为零。待核账和凭证不符包含在未确认项中，不能把这些数字相加计费。
- `studio` 在排队或运行中超过 15 分钟无进度时告警。准入还要求 `studio_waiting`、`studio_running` 和 `studio_overdue` 均为零。核对 `studio_failed` 留存任务，按[恢复手册](studio-pilot-operations.md)逐项登记，不自动重发。

每轮使用新的空目录，限制写入主体。报告不包含数据库地址、凭据或师生名单。使用单独会话分别运行以下三个命令，输出各自的 JSON 并核对退出码。使用 `--silent` 避免把 npm 说明行混入文件。不要在同一进程汇集服务凭据。

```sh
npm run --silent check:execution -- --pilot-report > execution.json
npm run --silent check:production -- --pilot-report > web.json
npm run --silent pilot:watch > watch.json
```

- `execution.json` 和 `web.json` 使用常规配置解析器及已有存储检查。执行服务需实际返回正确站点的就绪响应。Web 须通过 OIDC、教学库、独立运行账号和执行服务检查。两份报告在 15 分钟内有效。正式启动的 `--startup` 不代替验收。
- `capacity.json` 是[目标规格隔离负载](pilot-capacity.md)的原始 `PILOT_REPORT` JSON，剥离日志前缀。在压测主机先独立核对发布包和目标规格，将已核准的站点 `/readyz` 响应头 `x-pilot-release` 作为 `PILOT_CAPACITY_TAG` 注入隔离 Compose。该标签不提供网络访问，也不能证明主机规格。默认标记为本地模拟，不满足现场审核。必须以学校模式运行，覆盖所有登录会话、九项操作、成绩、事件和回执。目标参数来自事前批准的计划，要求指定持续时间和 P95 上限。复算结果与实测峰值均须过关。只在全新隔离环境运行模拟写入。
- `recovery.json` 来自[联合恢复演练](pilot-recovery.md)的 `drill` 输出。按原批次独立核对归档摘要、冻结时间、两份检查点、目录和会话状态及回退版本。现场工单还要确认归档后的新增停用、撤权和在途任务。恢复验证不执行正式回切。
- `field.json` 由校方与运维人员按现场记录填写。下表示例的公共部分取自 `web.json` 中的 `schoolId`、`binding`、`release`、`configVersion`、`target`、`environment`，与发布清单交叉核对。时间均为含毫秒的 UTC ISO 字符串。审批和验收工单号只写编号，原件另行保全。
- `watch.json` 在完成现场验证后最后采集，有效期 120 秒。准入时同时扣除采集以来的时间，重新检查源、审计和队列时限。监控报告须能看到过去 24 小时实际撤权记录。最近一次 `sync.revoked` 的版本和签发时间须与现场演练相同，且删除会话数至少覆盖实测设备。请使用单独的停用批次，确认每台设备与原会话一一对应。在另一次撤权覆盖最新证据后须重新演练。等待独立核验覆盖本次撤权，巡检快照中的审计计数和最高编号须与外存核验一致（`audit_current=1`）。日常巡检允许在时限内追赶新事件，存在差额时不能通过准入。无撤权的平稳运行期可以巡检正常，但不能作为撤权验收。

| 现场字段 | 记录方式 |
| --- | --- |
| `checkedAt`、`evidence` | 在恢复演练、容量测试和撤权验证均结束后填写复核完成时间和受控原始记录的 SHA-256 |
| `capacityAt`、`capacityDigest`、`loginPeak` | 报告的 `checkedAt`、`capacity.json` 原始文件 SHA-256、独立测得的登录峰值人数 |
| `historySource`、`historyPlan` | 分别取独立批准的授权来源、补录计划 SHA-256。与[历史授权复验](graph-history.md)的 `history.json` 比对，核实 `rosterRevision` 与巡检 `roster_revision` 相同 |
| `deviceProofs` | 按 `deniedAt` 的顺序逐台填写对象数组。每项含本轮唯一正整数 `device`、独立脱敏凭证的 SHA-256 `evidence`、`signal` 固定为 `notification`、旧内容遮蔽时间 `hiddenAt` 和首次拒绝时间 `deniedAt`。遮蔽发生在服务端记录撤权后、首次拒绝前或同一时刻。仅心跳、刷新或切换窗口的结果不能证明主动失效 |
| `devices`、`revision`、`decidedAt`、`issuedAt`、`deniedAt` | 两台以上实际设备、本次停用的正整数目录版本、校方批准停用时间、源签发时间、按设备列出撤权写入后首次被服务器拒绝的时间数组。总耗时从批准时刻计算 |
| `alerts` | 包含 `source`、`database`、`budget`、`ledger`、`studio`、`observer`、`recovery` 七个实际告警或恢复工单编号的对象 |
| `schoolApproval`、`operatorApproval` | 分别填写校方、运维的不同工单编号 |
| `roleReview`、`nginxCheck`、`rollbackReview`、`holdsReconciled`、`paidDispatchDisabled` | 具名权限核准、实际 Nginx 配置与代理限制验证、回退复核、停用清单补齐、付费派发关闭的工单编号 |

## 4. 独立复核

`policy.json` 含上述六个公共字段，以及下例中的全部字段。归档摘要必须来自已批准的同批归档，示例中的全零值必须替换。撤权上限要覆盖校方决定至源发布、平台提交及设备验证。同步间隔应短于目录有效期，目录有效期不得超出撤权上限。容量参考下例，实测前由校方批准。

```json
{
  "limits":{"alerts":"external","maxSyncGapSeconds":180,"maxRevocationSeconds":600,"maxAuditAgeSeconds":300},
  "archive":"0000000000000000000000000000000000000000000000000000000000000000",
  "maxRestoreSeconds":1800,
  "maxRecoveryAgeSeconds":86400,
  "requiredPeak":52,
  "capacityArgs":["--students=48","--teachers=4","--levels=8,16,32","--rounds=3","--min-duration-seconds=60","--p95-ms=1000"],
  "ticket":"CHG-100"
}
```

```sh
npm run --silent pilot:admission -- --prepare "$BUNDLE" "$POLICY"
# 换到审核主机，从独立工单取得已经复核的 plan.json 摘要
npm run --silent pilot:admission -- "$BUNDLE" "$APPROVED_SHA256"
```

准备步骤独占创建 `plan.json`，拒绝覆盖已有清单。将阈值、发布包、校方实测、归档与工单提前复核，最后采集巡检报告并确认各文件摘要。清单有效期五分钟，仍受更短的巡检及业务时效约束。审批系统须通过独立可信渠道固定清单摘要，不能从同一目录自行取值并自动批准。晚于时限时重新采集。工具可以验证证据间的一致性，无法证明人工输入、现场签字、目标主机标签和外部工单的真实性。出现阻断项时保留该轮证据，修复并用新的目录复验。
