# 单校交付与准入

接收版本时先按[候选包还原和核验](pilot-release.md)核对独立摘要、发布提交和锁文件。每轮单独建立[现场验收单](pilot-onsite.md)。隔离演练和真实试点的证据分别归档。

本手册覆盖一所学校、校园版或远程版、关闭模型派发的受限教学试点。学校、运维和独立复核人先约定测试账号、开放日期、停写窗口、退出日期、留存责任、回退负责人及批准渠道。所有会写入的演练都使用新建隔离资源。交付命令不会安装系统服务、更改流量、向校方发送通知或批准费用。

## 1. 学校接入参数表

将已核验 ZIP 解压目录中的 `site.example.json` 复制为外部受控目录里的 `site.json`，填写时保留其中的 `release`，核对它与 `manifest.json` 的 `release` 和工具检出的 `git rev-parse HEAD` 三者一致。[源码模板](../deploy/pilot-site.example.json)中的发布号仅为占位值。示例固定为模拟环境，使用虚构域名。不得在文件、Git、命令行参数或验收报告里写口令、令牌、学号或师生名单。命令使用 UTF-8 JSON。现场人员要在独立渠道复核信息来源。

| 提交人 | 填写项 | 配套核查 |
| --- | --- | --- |
| 校方信息中心 | `schoolId`、教学签发方 `issuer`、HTTPS 根域名 `origin`、学校独占供应商 `projectId` 或空字符串 | 域名、证书、DNS、学校独占 PostgreSQL、Redis、执行环境和对象目录。当前 Nginx 模板使用域名和标准 443 |
| 身份管理员 | `oidc.issuer`、`clientId`、`ttlSeconds` | 用检查命令输出的 `callback` 注册回调。核对稳定主体、两台测试设备、离校停用和紧急停用联系人。已有绑定的主体命名空间不能随意改变 |
| 教务管理员 | `feed.file` 或 `feed.url`，`maxDirectoryAgeSeconds` | 文件由受信投递端原子替换，调度用户只读。HTTPS 源使用独立令牌。确认完整名单、增量版本、心跳、撤权决定时间、重发规则和时钟同步。模板每分钟拉取 |
| 发布负责人 | `environment`、`target`、`release`、`configVersion`、`build`、`webPort`、`executionPort`、`rollback` | 用已批准的完整 40 位 Git 提交。新装时 rollback 为 null，升级填原 release 和 configVersion。即使只换配置也要换配置版本。隔离环境一律用 simulation |
| 监控负责人 | `monitor.receiver`、`instance`、`maxDeliverySeconds`、`maxNotificationSeconds` 及 `criteria.limits` | 确认 Prometheus 标签和 Alertmanager 接收组。分别约定停止更新到收件的总时限、触发条件满足后到收件的通知时限及恢复时限。核对目录有效期、采集、告警、同步、撤权和审计周期。示例门槛须按校方要求另行核定 |
| 试点负责人 | `criteria.ticket`、`requiredPeak`、`capacityArgs`、`maxRestoreSeconds`、`maxRecoveryAgeSeconds` | 容量以预先批准的目标机、数据库及网络为准。压测班级人数要覆盖批准峰值，登录峰值另行实测。恢复时长和恢复点年龄分开约定 |
| 学校和数据保管人 | `governance.endsAt`、`owner`、`exitTicket`、`retentionTicket` | 时间采用含毫秒的 UTC。清单到期后拒绝准入及 Web 和执行服务的新业务请求，存活探针仍可用。提前安排值班日历，核实工单并在截止前启动交接。已派发任务、定时器和后台进程仍需受控停写 |

运行工具需要独立的干净发布检出、Git、项目支持的 Node.js 和已准备好的 npm 缓存。首次使用先在新的工具目录执行 [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/)。不要在运行中目录执行。校方源文件、证据目录、安装目标、旧版目录必须相互分开。

```sh
set -euC
umask 077
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run --silent pilot:delivery -- check "$SITE"
npm run --silent pilot:delivery -- render "$SITE" "$NEW_REVIEW_DIR"
```

`check` 给出学校坐标、清单摘要、发布标签和回调。使用 `render` 复核代理、七个服务、定时器和公开环境文件。目标目录须不存在。签字前比对审批模板与发布包，不能直接使用模拟示例。禁止将学校环境文件当作 shell 脚本执行。

## 2. 准备候选安装目录

从与 `site.release` 对应的干净检出运行。确认 Git 提交来源、锁文件、离线依赖、目标 Linux 版本和 CPU 架构均已获批。安装使用本地 Git、新目录、锁定依赖和项目原有构建脚本。以无生产密钥的发布账号运行。以下命令二选一，输出保存到外部受控目录。

```sh
# 新装
npm run --silent pilot:delivery -- install "$SITE" "$NEW" > "$RECORDS/new-install.json"
# 升级或更换配置，OLD_APP 指向原 Git 工作目录及其 dist
npm run --silent pilot:delivery -- install "$SITE" "$NEW" "$OLD_APP" > "$RECORDS/new-upgrade.json"
```

1. `$NEW/app` 是候选运行目录，`$NEW/config` 是生成的受控配置。安装中断时保留现场，使用新的目录重试。升级不覆盖旧目录、数据库或任何在用配置。保留 `$OLD_APP` 同级的完整 `config`，逐项核对原安装记录的 `assets`、`profiles`、`deliveryId` 与新报告的 `prior`。工具会在升级前后验证原发布、配置号、学校、身份源及各单元引用。旧部署缺少 Git 来源、配置或部署标记时，先独立核实原发布并还原到可验证的副本。学校身份源或客户端变更需单独迁移评审。
2. 复核运行主机、镜像、存储及绑定。用审批过的 OS 账号管理方式创建模板所列用户和组。新目录默认为私有，发布管理员核对后授予指定服务账号父目录穿越和 app 只读权限。逐个账号实测读取和执行，禁止赋予应用目录写权限。密钥、状态目录和发布目录分开。
3. 每个服务继续使用原有私密环境文件。将公开文件按生成单元中 `/etc/digital-avatar/<deliveryId>/` 的位置准备在相应主机。[systemd 的 EnvironmentFile](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#EnvironmentFile=) 按声明顺序读取。公开文件最后加载，同名的公开键只在这里维护。日常控制台和验收命令必须通过同一个受控加载机制使用对应的两份文件。
4. 在隔离候选主机将 `/opt/digital-avatar` 映射至已核准 app。使用 `systemd-analyze verify` 检查适用的服务和定时器。按主机职责选择单元，监控与归档核验不能依赖 Web 存活。用 `nginx -t` 检查配置，复核已加载的证书、代理目标、回调日志、请求上限和超时。真实切换由授权值班人执行。
5. 升级前先冻结全部写入并执行[联合备份](pilot-recovery.md)，保留原应用、数据库、Redis、密钥版本、SQLite、对象和代理配置。把备份恢复到新目标，按[教学库升级](teaching-recovery.md)复核原检查点后执行升级。只对候选副本操作，保留原库停写。旧版和候选不能同时接收写入。

### 各职责私密参数

| 运行职责 | 独立提供或核对 |
| --- | --- |
| Web | 按 [平台模板](../deploy/platform.env.example) 提供受限教学连接、校方 OIDC 口令、会话及配置密钥、学校绑定密钥、独立 Redis、已启用的 SQLite 与对应密钥。首批关闭 Studio 后台批量生成和未验收付费功能 |
| 执行服务 | 按 [执行模板](../deploy/execution.env.example) 提供对应绑定密钥、独立 SQLite、受控镜像和每账号独立执行令牌。隔离 Docker 权限，确保 Web 主机只能通过受控本地地址访问 |
| 目录与预算 | 各自使用 `TEACHING_DATABASE_URL`。网络目录源另给 `SCHOOL_FEED_TOKEN`，双通知模式按[同步指南](school-feed.md)配置 webhook。预算账号无需平台签名密钥 |
| 模型后台 | 按[模型授权](school-model-ops.md)准备独立凭据。未获审批不发放模型操作许可。不得把供应商管理密钥交给 Web |
| 审计与巡检 | 按[审计外存](audit-export.md)分配两个源库只读登录、两个外存登录。只有核验者写状态文件。巡检只持有监控库登录及只读状态文件。分机时须单独验证文件传递和时延 |
| 退出验收 | 独立 `PILOT_EXIT_DATABASE_URL`，保留审计、交接和恢复所需的只读核验能力 |

## 3. 初始化并验证权限

1. 新装按[首次绑定顺序](pilot-isolation.md)完成教学迁移、执行服务登记与检查、空教学库及钱包绑定、初始完整名单导入。维护凭据只在初始化窗口使用。升级只复核已有绑定，不重新登记，不覆盖名单。
2. 按[权限初始化](pilot-grants.md)备齐 13 个独立登录，先审查生成的 SQL，再由 DBA 在批准的教学库事务内执行。每个登录均生成独立 `grant-<职责>.json`，核对试点版本。归档库、操作系统、Redis 与云平台权限单独验收。
3. 保存原有额度规则和审批凭证。在受控窗口仅由 budget 登录使用 `npm run teaching:school-stop-dispatch`。该命令用现有额度接口把学校级次数、金额和并发三项全部设为零。恢复费用必须另经预算审批，不能通过撤销停用或版本回退顺带开启。原有在途请求仍需核账。
4. 由策略账号按 site 中的目录年龄配置同步策略。由调度账号导入更新版本的校方完整源，核对目录当前有效、增量变动和离校停用。恢复过的数据库先核对备份后的停用清单、模型授权和未决任务。
5. 先用 `npm run check:execution` 核对执行服务，确认已启动且就绪。完成上述授权、停派发和目录同步后，以实际 Web 运行账号执行 `npm run check:production`，通过后按获批窗口启动 Web。检查两个进程实际的存活与就绪、外部 HTTPS 的 `x-pilot-release`、`x-pilot-delivery` 和 `x-pilot-ends-at`，再做跨设备登录、教师批阅和学生查分。R 标记启用后，缺少学校级派发阻断会使 Web 就绪检查失败。

## 4. 交付验收和退出

把本轮报告存放在新建受控目录，始终保留原始文件。任何命令非零退出均停止放行。按下列顺序采集，避免用旧材料重新签字。

1. 收集 `site.json`、`roles.json` 与逐岗位的 13 份验证报告。用 `npm run --silent pilot:delivery -- inspect "$SITE" "$NEW"` 重新检查安装目录，升级再追加 `"$OLD_APP"`。将输出存为 `installation.json`。将前端、锁文件、配置和回退版本摘要与安装时独立保全的记录逐项比较。工具不证明机器身份或全部已安装依赖的完整性。
2. 按[告警演练](pilot-alert-drill.md)获取 `alerts.json`。在受控隔离环境观察六组故障及恢复，实际接收端独立保存凭证。核对接收组、实例、送达时限及原始工单。按[历史授权核查](graph-history.md)逐班核对历史教师、教材和关联成品。空校也须核实空范围。正式补录限批准的维护窗口，预演与复验只读。完成本轮撤权演练后重新复验至 `history.json`，核查时间在安装后和现场签字前的 24 小时内。若目录版本再次变化，重新复验并签字。
3. 仍需 [Q 的全部六份证据](pilot-admission.md)。容量使用批准的并发参数、版本标签和目标资源。恢复演练使用批准的同批归档，额外传入候选配置版本。新装以初始化后的冻结基线做同版本恢复。升级的回退版本和回退配置必须对应原库。现场签字前核实外存追上本次撤权，按[跨设备撤权](teaching-revocation.md)观察两台以上已打开页面的主动失效，保留逐台凭证和首次拒绝时间。
4. `field.json` 由校方与现场运维分别核实。验收主机使用同一版工具，最后采集 `watch.json`。巡检有效期 120 秒，计划时限五分钟，审批准备须提前完成。过期后使用新的目录重新采集。
5. 复用 Q 的清单和时效核对。R 额外固定上述交付材料原始摘要。归档摘要与审批摘要都应从独立受控渠道取得。不要把准备命令的输出直接传给审批命令。

```sh
npm run --silent pilot:delivery -- inventory "$BUNDLE"
npm run --silent pilot:delivery -- prepare "$BUNDLE" "$APPROVED_ARCHIVE_SHA256"
# 独立审核人复核 plan.json、工单和原件，另行记录计划摘要
npm run --silent pilot:delivery -- review "$BUNDLE" "$APPROVED_PLAN_SHA256"
```

`inventory` 只读清点本轮 24 份报告。缺失、无法读取或不是有效非空 JSON 对象时，返回阻断文件名和非零退出码。`collected` 只确认文件收齐，字段、时限、授权及交叉核对仍须执行完整的准备和复核流程。

`blocked` 表示禁止开放。R 的 review 会拒绝缺少交付材料的旧计划。模拟资源即使其余项目全部通过也会被阻断。只有 `eligible-for-school-review` 才能提交学校审核，最终开放须另行批准。付费模型不在本次范围。

开放后出现错校、权限异常、撤权超时、外存失联、数据不一致或费用异常，先封闭入口并保全证据。尚无新写入时可在核对停用、凭据、账本和回退包后按原批次整体回退。已有新写入时先冻结取证、核对差额并制定数据前移或补偿方案，不能直接切换到旧备份。试点到期或永久撤回时执行[退出和交接](pilot-exit.md)，保留独立复核的退出清单，不自动销毁任何数据。
