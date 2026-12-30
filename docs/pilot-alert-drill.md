# 单校告警送达及恢复演练

由学校值班人、监控管理员和现场验收人共同完成。沿用 [Q 独立巡检](pilot-admission.md)、[告警规则](../deploy/pilot-alerts.yml) 和 `field.json` 的六张独立故障工单和一张恢复工单。实测前在审批单中固定学校、目标、发布标签、接收组别名、采集实例别名、目录有效期及两项时限。故障记录主机、目录源、监控主机、Prometheus 和接收端均须校时。

## 事前核定时限

- `monitor.maxDeliverySeconds` 保留原有端到端口径，从实际停止续期、断开连接或暂停巡检的时刻开始，直到接收端收到告警。恢复从开始恢复操作计至收到恢复通知。两者分别核对，不能将计时起点推迟到规则触发时。
- `monitor.maxNotificationSeconds` 单独限制告警条件成立后到接收端收到通知的时长，包括巡检、采集、规则评估、分组和通知传输。数据库从断开时算起，预算和账本从异常出现时算起。队列以持续 15 分钟无更新为积压判据。六项恢复都从开始恢复操作计时。
- 校方批准的端到端时限必须长于目录有效期和 120 秒巡检过期阈值，以覆盖刚续期即中断的情况。两项时限都要通过。示例模拟站点目录有效期 600 秒，端到端限 720 秒，独立通知限 60 秒。例如刚续期即停源，若第 665 秒收到通知，端到端合格但通知耗时 65 秒，整体验收阻断。真实站点只能使用事前批准值。原计划与当前监控方式不相容时应调整监控或同步方案并重新审批，不能自动放宽时限或复用缺少时效证据的旧报告。

## 本机断开外部通知的演练

在已核验的 v2 工具检出根目录准备离线依赖。使用 [官方发行包和 SHA-256](https://prometheus.io/download/) 或学校已核准的二进制，使用绝对路径。以下命令从工具检出根目录运行。将 `DRILL` 指向检出之外新的独立模拟目录，和正式验收材料分开。核对退出码及每个场景的时间线，失败时保留本轮输出。

```sh
set -euC
umask 077
: "${DRILL:?}" "${PROMETHEUS_BIN:?}" "${ALERTMANAGER_BIN:?}"
mkdir -- "$DRILL"
promtool check rules deploy/pilot-alerts.yml
promtool test rules tests/pilot-alerts.yml
node --experimental-strip-types tests/pilot-alert-drill-loopback.mjs "$PROMETHEUS_BIN" "$ALERTMANAGER_BIN" > "$DRILL/alerts.json" 2> "$DRILL/timeline.log"
```

脚本只监听本机回环地址，随机分配端口。它使用项目实际巡检指标输出函数、合成状态、原有 15 秒评估规则、全新临时存储和临时接收器。启动两个独立进程，不读取在用配置，不访问在用服务和真实师生数据。依次模拟源异常、数据库异常、预算未停派、计量异常、任务积压和巡检时间戳过期，等待每次通知和恢复抵达后才进行下一项。按退出码检查成功，异常时保留命令输出并查明原因。正常结束及脚本捕获失败时关闭自建进程并回收临时目录。

此命令固定输出 `simulation`。隔离样本的目录有效期为 122 秒，观察器阈值为生产规则中的 120 秒。脚本冻结最后一次有效样本，按真实时钟等待超时，依次收齐六对告警和恢复通知。它使用模拟指标，每秒抓取一次。正式交付仍需按目标部署的目录有效期、抓取周期、真实通知链路和接收人重新验证，不可改写模拟结果用于准入。

## 目标环境的受控演练

1. 使用已批准的同配置隔离副本、独立采集目标和专用演练路由。禁止停掉在用数据库、教务同步、真实监控或修改生产证书。监控自身故障另由外部渠道发现。
2. 采用 `job_name: school-pilot`。为目标配置固定的 `instance`、`school_id` 和 `pilot_release` 标签。后两者对应单校公开标识和由发布清单独立核准的 `x-pilot-release` 摘要。标签不得从被测实例直接覆盖。实例别名和接收组名称用字母或数字开头，只含字母、数字、点、短横线、下划线，最多 101 个字符。确保站点间名称互异。
3. Alertmanager 为本次演练指定接收组和可信回执归档。使用 [标准 webhook](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config)，启用 `send_resolved: true`，关闭截断，按 `school_id`、`pilot_release`、`instance`、`alertname`、`check` 分组。不得把演练消息发到未批准的真实用户群。演练路由仅筛出具名目标的六类通知。不要在正式路由中丢弃整组目标消失的无实例告警或其他巡检失败。
4. 确认健康后，分别执行下表六种故障。记录实际故障发生时刻 `faultAt` 和接收侧首次收到告警的时间。值班人核对目标、严重度及处置人后，在工单中记录恢复操作时间 `restoredAt`。等待接收端收到同一告警指纹的恢复通知，确认指标和业务就绪已恢复。每个场景保存一份故障工单，恢复工单须关联六份恢复回执。每项从发生故障至收到恢复通知的区间都要独立，收齐本项恢复回执再进行下一项。工单号和每条消息摘要都不可复用。数据库巡检失败时，依赖数据库的业务指标将暂时缺失，不能把断库当成预算、账本或任务故障。

| 场景 | 只操作隔离副本 | 接收端告警 |
| --- | --- | --- |
| `source` | 记录最近一次已验证的目录签发时间并暂停隔离源续期，等目录到期，收到告警后重新导入经核准的完整快照 | `SchoolCheckFailed` 且 `check=source` |
| `database` | 断开演练监控账号到专用教学库的连接，再恢复连接并验证读取 | `SchoolCheckFailed` 且 `check=database` |
| `budget` | 在没有供应商凭据、没有外部流量的演练副本模拟缺失一项零额度。用原有停派命令恢复三项零额度，复核巡检 | `SchoolCheckFailed` 且 `check=budget` |
| `ledger` | 用模拟钱包和合成回执复现扣款后中断，确认待核账计数。核对同一调用凭证后恢复，禁止重发付费请求 | `SchoolCheckFailed` 且 `check=ledger` |
| `studio` | 让合成任务在等待或运行状态超过 15 分钟无更新，按[核账手册](studio-pilot-operations.md)恢复。记录最后进度时间，`faultAt` 取越过积压阈值的时刻 | `SchoolCheckFailed` 且 `check=studio` |
| `observer` | 记录最近一次巡检指标时间戳并暂停演练巡检，保留采集器，待旧时间戳超过 120 秒且收到告警后恢复 | `SchoolObserverMissing`，无 `check` 标签 |

目录和巡检在操作前必须仍有效。目录告警条件从最后一轮目录签发时刻加 `maxDirectoryAgeSeconds` 起算。巡检告警条件从最后一轮指标时间戳加 120 秒起算。若规则在到期前触发，保留现场并排除其他原因。任一时限超标均需保留本轮结果并重新演练。

## 提交脱敏证据

接收端按原始字节独立保存消息体、收到时刻和处置凭据。原始通知可能包含内部地址或其他标签，禁止直接提交。每条消息可用下列只读命令产生回执数组，时间参数来自接收端记录。选择与该场景相符的一条。首次故障与最终恢复使用各自的原始通知，故障通知中的预计结束时间会被清空。

```sh
node deploy/pilot-alert-drill.mjs --receipt "$RAW_WEBHOOK" "$RECEIVED_AT_UTC"
node deploy/pilot-alert-drill.mjs alerts.json field.json
```

在 `alerts.json` 中填写以下字段。可参考回环演练 JSON 的结构，所有 UTC 时间均使用 ISO 8601，建议保留毫秒。实际工单和原始证据由独立复核方保管。

| 字段 | 要求 |
| --- | --- |
| `schoolId`、`binding`、`release`、`configVersion`、`target`、`environment` | 和 Q 现场报告完全一致 |
| `receiver`、`instance`、`maxDeliverySeconds`、`maxNotificationSeconds` | 与接入清单的 `monitor` 四项相同，两项时限均为 1 至 86400 秒的整数，通知时限不得宽于端到端时限 |
| `maxDirectoryAgeSeconds` | 与接入清单和演练时实际目录策略相同的有效期秒数 |
| `alerts` | 对照 Q 的 `field.alerts` 核准 `source`、`database`、`budget`、`ledger`、`studio`、`observer`、`recovery` 工单号 |
| `cases` | 含 `source`、`database`、`budget`、`ledger`、`studio`、`observer` 六个对象。每个对象各含 `faultAt`、`restoredAt`、`firing` 和 `resolved`，后两者分别取上面命令生成的一条回执对象 |
| `cases.source.lastSampleAt`、`cases.observer.lastSampleAt` | 分别将目录的 `verified_at` 和巡检的 `digital_avatar_watch_timestamp_seconds` 转为 UTC 时间。保留故障前的原始记录，不能事后回拨时间戳或用接收时间倒推 |
| `checkedAt` | 全部十二条消息接收及核对完成时间，不晚于现场确认。所有演练须在本轮核验前 24 小时内完成 |

验收人从独立存储复算原始消息摘要，核对工单、接收人、批准时限和目标。程序核对两条消息的时间顺序、告警名称、校方标签、实例、接收组、指纹及工单对应关系，不能单凭一份 JSON 证明接收人已处置或原始记录真实。标准输出仅返回环境、核验时间及工单号，退出码非零时不能提交。最后还要按 Q 复核六份证据和独立审批摘要。
