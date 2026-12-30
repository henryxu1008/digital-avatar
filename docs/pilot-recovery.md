# 单校试点的联合备份与隔离恢复

自迁移 037 起，教学库备份包含私人分身文本。隔离恢复时，按[跨端验收步骤](unified-backend-p01.md#恢复与回退)核对当前版本、历史版本、来源和原请求回执。浏览器中的未提交草稿和本机迁移文件不在备份内。

[恢复工具](../deploy/pilot-recovery.mjs)处理已经完成学校绑定的自托管单校环境。它将一个停写批次的教学库、Redis 快照、执行库、启用的 Web SQLite 和指定的本地文件放在一起。恢复只向新目录和两个新容器写入，不接收目标数据库地址、目标 Redis 地址或现有容器。整个过程不启动应用、工作进程，不切换路由。

## 教学原件的备份范围

041–042 起还应检查[会话与 Studio](unified-backend-p3.md)的未交付任务、事件、成品版本和计费证明。先禁止新派发，再让在途回执完成核对，记录所有待核对编号并停止消费者。恢复时保持 PostgreSQL、BullMQ 与 Redis 属于同一冻结点。消息交付记录在 Redis 的 `campus-conversations:` 命名空间，由网关结算事务写入，保存最终消息后才可确认清理。禁止按普通临时缓存清空。

迁移 038 起，`teaching.resource_files` 的 `backend` 决定每份文件的实际存放位置。默认 PostgreSQL 保存原件分片。外部 S3 模式下，PostgreSQL 保存原件信息和逐片摘要，原始字节放入已配置的私有桶。切换存储设置不会搬迁已有原件。

1. 停止发起新上传，暂停上传、分片回收、知识处理及其他写入者。检查是否有进行中的上传，保留原请求号。外部模式下，向备份进程注入可信的 `TEACHING_FILES_S3_ENDPOINT`、`TEACHING_FILES_S3_BUCKET`、`TEACHING_FILES_S3_ACCESS_KEY`、`TEACHING_FILES_S3_SECRET_KEY`，如需指定区域则提供 `TEACHING_FILES_S3_REGION`。凭证只供私有桶读取，不写入计划和清单。
2. 联合备份工具核验已完成文件的长度、逐片摘要和整件摘要，保留未完成会话的已确认分片。它会写入 `resource-files/inventory.ndjson`，并把外部分片按对象键存入 `resource-files/v1/`。已取消、已过期的会话不会为清理中的对象索取副本。数据库清单与桶位置或内容不一致时，备份失败。只有通过末次检查才会签出联合清单摘要。独立的数据库备份无法取回外部分片。
3. 隔离恢复和升级演练从归档本地副本核验原件，不连接原桶。恢复输出的 `database` 保留完整回退检查点。若归档含在用的 S3 原件，`restore` 还会输出 `originalsDatabase`。这是同一隔离容器里的另一份独立恢复库，已逐片核验并改用 PostgreSQL 保存原件。核对原件下载与上传恢复时使用这份副本，保持原库和源桶不动。恢复环境另行预留原件及数据库日志所需空间。
4. 使用现有 [Testcontainers 测试](../tests/resource-files-s3.mjs) 和经批准的本地 MinIO 服务端镜像，可复现独立下载、原桶缺件、归档错配、整件校验和联合恢复。以下命令的镜像名需替换为本机已批准的版本，测试只操作新建的容器。

```powershell
$image='已批准的本地镜像名'
node --experimental-strip-types tests/resource-files-s3.mjs $image
node --experimental-strip-types tests/resource-files-s3.mjs $image --large
node --experimental-strip-types tests/pilot-recovery.test.mjs --with-minio $image
```

## 确认恢复范围

1. 先按[教学恢复手册](teaching-recovery.md)核对旧应用、构建、迁移与配置版本。安排独立人员保存恢复计划和清单摘要。将密钥、角色授权、证书、部署配置原件和对象存储版本单独保全。备份包含师生数据、文件名和业务凭证，使用受控加密存储，禁止放入仓库。
2. 核清提交、付费派发、扣款、答疑和任务，暂停全部写入方、消费者与定时恢复任务。确认停写后记录 UTC 时间，直至决定是否切换前都保持停写。工具不会替人停写。数据库前后两次检查点也不能证明其他存储始终静止。Redis 的绝对过期时间仍会推进。
3. 使用独立可信主机、本机 Docker、项目所需 Node 版本和已安装依赖。按[依赖部署](teaching-dependencies.md)准备本地 `postgres:16-alpine` 与 `redis:7-alpine`，预先核实镜像版本。恢复禁止自动拉取镜像。源 PostgreSQL 须能从主机回环端口访问，并允许容器内运行归档脚本的本地账号读取全库。Redis 容器内的 `redis-cli` 须有读取绑定和导出 RDB 的权限，使用该容器原有的认证配置。
4. 使用已核准环境中的 `PILOT_ISOLATION=true`、`PILOT_SCHOOL_ID`、`PILOT_BINDING_KEY`、`PLATFORM_ORIGIN`、`SKILL_SESSION_ISSUER` 及原有的 `PILOT_OPENAI_PROJECT_ID`（如配置）。同时注入原始 `SKILL_SESSION_AUDIENCE`、`SKILL_SESSION_SECRET`、`SKILL_CONFIG_ENCRYPTION_KEY`、`SKILL_EXECUTION_TOKENS` 和 `SKILL_EXECUTION_ADMINS` 供校验。备份另用 `PILOT_PG_PASSWORD` 连接指定源库。通过受保护的环境传入。不要在命令行、计划或台账中写入口令。工具不会为旧数据补写学校标识。
5. 备份环境要合并执行端的 `SKILL_EXECUTION_DB` 与 Web 端所有已配置的 `MEMORY_DB`、`VOICE_DB`、`PAYMENT_DB`、`SERVICE_SHARING_DB`、`CONTENT_SAFETY_DB` 和 `CONTENT_PUBLICATION_DB`，使用独立绝对路径。计划中的键必须与之吻合。恢复时只检查隔离目录中的 SQLite。把本校其他文件或目录逐项登记在 `files`，不嵌套、不混入数据库、环境文件或密钥。输入与输出父目录均由管理员独占。拒绝文件树中的软链接、硬链接和特殊文件。

6. 启用分享库时，备份和恢复都需原 `SERVICE_SHARING_ENCRYPTION_KEY`，至少 32 字符。支付库按初始化时的配置提供原 `PAYMENT_CONFIG_KEY`，若已配置则必须是 32 字节密钥的标准 Base64。原本未配置且没有已保存商户密文时可保持未配置。
7. `redis-cli --rdb` 会导出整个实例。试点只允许 DB0 非空，容器内的备份账号需能读取 `INFO keyspace`。工具在源预检、导出前后和恢复后都检查逻辑库范围。出现 DB1 等其他库时停止，保全原始数据，核实实例归属。不得靠删除其他库或只改客户端选择的逻辑库来通过检查。
8. 归档前将计划、来源文件、全部 SQLite、文件根目录和目标目录解析为实际路径。任何重合或父子嵌套都将被拒绝。其他位置的配置、口令和证书需要管理员预先移出文件归档范围。工具不扫描正文来识别密钥。

## 确认 PostgreSQL 角色

使用[学校 OIDC 登录](school-login.md)的站点还须提供登记时的 `SCHOOL_OIDC_ISSUER`、`SCHOOL_OIDC_CLIENT_ID` 和有效客户端密钥。检查清单不含密钥。恢复至新实例、新数据库或新会话表后，历史会话须失效。先复核快照以后的撤权记录，同步最新教务全量名单，确认离校账号不能重新登录，方可开放流量。Redis 中的登录流程暂存项最多保留五分钟，停写时先阻止新登录并等候旧流程到期。

采用自动教务目录或模型值班时，停写范围还包括两类定时器、已启动的任务和运维审批。在运维冻结点记录在途模型请求、最近一次已接受目录和未解除的应急工单。

- 还原前先在目标环境配置经批准的同名数据库角色，保留归档授权。不要对校验副本使用 [pg_restore 跳过授权的选项](https://www.postgresql.org/docs/16/app-pgrestore.html)。检查点会校验教学特权函数的所有者和执行授权。如果这些函数对 PUBLIC 开放，校验、升级和就绪检查均拒绝。另需核对角色成员、登录和表级权限。具体原则见 [PostgreSQL 函数授权说明](https://www.postgresql.org/docs/16/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY)。
- 新库中的自动同步学校需要重新接收源端较高版本的[完整目录](school-directory.md)。核对备份后的撤权、课程关系、[应急停用](school-emergency.md)和审计留存。验证身份源中断和恢复后的准入。
- 旧[模型值班授权](school-model-ops.md)不可直接续用，先关闭、逐笔核对 Redis 回执和对应请求，再独立审批。回退时须恢复配套版本和同批存储。旧版缺少应急停用及同步时效检查，须先在入口隔离并落实等效撤权措施。

在源库用只读查询核对集群初始角色和本库引用的非系统角色。逐项复核用途后，将准确名单写入 `roles`。不接受多余、重复、缺失、系统保留角色或复杂标识符。备份前后都要核对名单。示例使用归档所有者、应用运行角色和日账审计角色。

```sql
SELECT rolname FROM pg_roles
WHERE left(rolname, 3) <> 'pg_' AND
  (oid = 10 OR oid IN (
    SELECT refobjid FROM pg_shdepend
    WHERE refclassid = 'pg_authid'::regclass
      AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  ))
ORDER BY rolname;
```

恢复器仅创建受限的 `NOLOGIN NOINHERIT` 占位角色，让原归档保留对象所有权、表授权与逐列授权。新集群使用独立的随机演练管理员，不迁移登录口令、角色成员关系、集群特权或登录设置。

新检查点的 `access` 摘要使用 [PostgreSQL 的 ACL 查询函数](https://www.postgresql.org/docs/16/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE) 展开默认权限及授权记录，以稳定的对象名、角色名核对 `teaching` 和 `pilot` 的模式、表、视图、序列、列、函数及默认授权。旧版受控清单仍按原有检查范围验证。联合演练要求新摘要，缺少时须使用新工具重新归档，禁止向旧检查点手工添加摘要。

授权一致仅证明恢复保留了源库权限，源库本身的权限仍须审批。验收人员应用 `SET ROLE` 复验运行账号与日账账号的实际读写范围，尤其要确认日账账号只能读 `pilot.binding` 的四个公开字段，不能读 `tag`。正式登录、角色继承、数据库级授权和生产权限仍须独立核验。

## 归档和复验

下面为示例计划 `plan.json`。批次号每次唯一，`frozenAt` 必须替换为真实停写时间。按批准的最大恢复点年龄填写 `maxAgeSeconds`，包含归档与演练耗时。超期、未来时间和计划差异都会停止恢复，禁止为旧备份重写时间。版本字段是管理员核对后的引用。文件标签只用小写字母开头的英文、数字、下划线或短横线。无附加文件时写 `"files":[]`。

```json
{
  "batch": "school-a-drill-001",
  "frozenAt": "2026-01-01T03:00:00Z",
  "maxAgeSeconds": 3600,
  "release": "release-1",
  "configVersion": "config-8",
  "roles": ["postgres", "runtime", "daily_auditor"],
  "sqlite": ["SKILL_EXECUTION_DB", "MEMORY_DB"],
  "files": ["materials"]
}
```

仅备份使用 `sources.json`。将两个占位符替换为已核实的 64 位源容器完整编号。按实际情况填写数据库名和备份账号。文件标签须与计划一一对应，无附加文件时写 `"files":{}`。不要通过应用的 HTTP Redis 地址猜测源实例。

```json
{
  "postgres": "<postgres-container-id>",
  "redis": "<redis-container-id>",
  "database": "teaching",
  "user": "postgres",
  "files": {"materials": "/srv/school-a/materials"}
}
```

从项目根目录执行。父目录需提前准备，`$ARCHIVE` 和 `$TARGET` 必须尚不存在。源容器的 `/tmp` 需能容纳相应快照。留足主机存储空间用于归档、恢复副本及临时数据库。

```sh
umask 077
PLAN=/secure/controls/plan.json
ARCHIVE=/secure/archives/school-a-drill-001
node --experimental-strip-types deploy/pilot-recovery.mjs backup "$PLAN" "$ARCHIVE" /secure/controls/sources.json
```

成功返回 JSON 字段 `digest`。立即将该 SHA-256 摘要、计划原件、学校和操作记录保存在独立受控台账。恢复时从台账取回 `PLAN` 和 `DIGEST`，使用只读归档副本。任一校验失败立即停止。严禁从待检查的清单重新计算一个摘要作为可信输入。

```sh
TARGET=/secure/rehearsals/school-a-drill-001
node --experimental-strip-types deploy/pilot-recovery.mjs verify "$PLAN" "$ARCHIVE" "$DIGEST"
node --experimental-strip-types deploy/pilot-recovery.mjs restore "$PLAN" "$ARCHIVE" "$DIGEST" "$TARGET"
```

- `verify` 核对学校身份摘要、计划、时效、完整目录清单和逐文件 SHA-256。未连接数据库。独立摘要是信任依据，校验无法证明初始备份来源、人工停写真伪、文件归属或配置文件内容。
- `restore` 先完成同样的检查，再复制到 `$TARGET/restored` 并复核。SQLite 由原生 backup API 产生，含已提交的 WAL 数据。校验 `integrity_check`、`foreign_key_check` 和绑定。Redis 经 `redis-cli --rdb` 和 `redis-check-rdb` 处理，在全新无网络容器加载。PostgreSQL 通过 [teaching-archive.sh](../deploy/teaching-archive.sh) 在新实例新库恢复，再核对结构、内容、序列及学校绑定。
- 恢复成功返回新容器编号 `postgres`、`redis`、库名 `database` 以及演练管理员名 `admin`。Redis 不映射端口，PostgreSQL 只映射本机随机回环端口。恢复主机应隔离业务网络，屏蔽出站访问。按批准范围用容器内的 `psql -U "$ADMIN" -d "$DATABASE"` 和 `redis-cli` 复核，避免导出学生内容或凭据。核对 `restored/sqlite` 与 `restored/files` 的访问权和实际内容。
- 核清[业务恢复与回滚](pilot-acceptance.md#恢复和回滚)，包含成绩、权限、余额、预留和待核账凭证。缺失或异常时保留原始记录，不重复派发。记录实际耗时和允许丢失的数据窗口。保存证据后，仅对本次返回的新容器完整编号执行 `docker stop "$RESTORED_REDIS" "$RESTORED_POSTGRES"`。两个容器均设为停止后自动移除，主机上的恢复目录和原始归档继续保留。中途失败时保留不完整目录，核实本次临时资源后单独清理，重试使用新目录。

容器内归档临时文件只写在本次创建的专属目录内。正常结束或命令报错时工具会清理这些临时文件。若进程被强制终止、主机中断或容器离线，需人工确认本次残留的临时目录，禁止批量清除其他任务文件。缺少完整清单和独立摘要的目录不可用于恢复。

## 单校准入前的恢复与回退演练

在受控隔离主机准备已核准的目标发布包、原回退版本的完整教学迁移目录、同批归档、独立保管的计划和清单摘要。站点须已启用 OIDC、教务自动同步及应急控制。核实目标提交的完整 40 位小写 Git SHA 和构建来源，按目标配置提供 `STUDIO_BATCH_ENABLED`。使用全新演练目录和独立的新报告文件，示例如下。

```sh
umask 077
set -C
node --experimental-strip-types deploy/pilot-recovery.mjs drill \
  "$PLAN" "$ARCHIVE" "$DIGEST" "$NEW_TARGET" \
  "$ROLLBACK_MIGRATIONS" "$TARGET_SHA" "$TARGET_CONFIG_VERSION" > "$NEW_REPORT"
```

R 交付时最后一个参数为目标配置版本。归档计划的 `release` 和 `configVersion` 保留原版信息，分别写入 `rollbackRelease` 和 `rollbackConfigVersion`。原有命令省略末参数时仍沿用归档的配置版本。初次安装的恢复基线和退出演练均使用同一版本及配置。验收先独立核准新旧版本，回退时同时恢复匹配的公开配置和私密配置。

1. `drill` 复用上述联合恢复流程，再次检查归档学校、SQLite、Redis 和文件清单。它只在本次创建的临时 PostgreSQL 实例内还原两个不同名称的数据库。根目录留在指定的隔离位置，须按学校规定保管或清理。
2. 两份库均核对原回退迁移清单和完整检查点。保留第一份，第二份用原教学模式所有者执行目标的常规升级流程，随后复核当前迁移、学校绑定及检查点。最后重新检查第一份回退库。原角色须具备完成迁移所需权限，演练只在第二份库为该占位角色补充数据库级 CREATE。
3. 对所有原表核对行数和全部旧列的行摘要集合，保留重复行，同时核对全部原序列。新增列按旧列投影复核，`teaching.migrations` 仅允许追加高于原版本的记录。删列、改类型、改动历史行、推进原序列，或更改 `teaching`、`pilot` 模式内原对象的授权均会停止演练。目标目录须处于 `pending`，不允许未完成的模型运维请求。回退库和升级库均检查学校会话、访客会话及模型值班授权失效。遇到差异时保全证据，按工单核对备份后的变更，禁止自动补发。原应急停用仍需逐条复核。
4. 命令只清理本次新建的容器。仅接受命令成功且通过独立核验的 JSON。报告包含批次、学校、归档摘要、回退版本、目标提交、配置版本、前后检查点摘要和时间等，需另存于受控证据库。目标提交来自运维输入，工具不证明运行二进制的来源。准入核验应独立提供学校、目标提交、配置版本、归档摘要、最大恢复点年龄和最大演练秒数，切勿直接采用报告中的数值作为阈值。
5. `maxAgeSeconds` 以实际停写时间至核验时刻计算。`maxRestoreSeconds` 约束本次命令从校验归档到清理临时容器的时长。业务恢复时间还要计入重新核实名单、审核外存审计、复核密钥及账本、启动依赖和应用、实测业务、审批及切换流量所需的时间。演练不开放登录，也不切换路由。

### P6 迁移核对和回退回归

执行 `node --experimental-strip-types --test --test-concurrency=1 tests/migration-projection.test.mjs tests/pilot-recovery.test.mjs`。测试使用 Testcontainers 启动 PostgreSQL 16 和 Redis 7，模型仅返回合成内容。先从 044 演练新增列、旧字段损坏、重复行丢失、迁移记录改写和序列偏移，再从 046 建立已审核商品、已撤销的开放平台授权、调用完成的会话、钱包扣款和作者分成。原件、执行输入、SQLite WAL、学校及访客会话随同一批次归档。执行联合恢复后核对 Redis 凭据与 PostgreSQL 入账记录、余额和撤权状态，再在独立副本执行到当前迁移版本的升级和回退检查。

如需留存合成演练结果，将 `P6_DRILL_REPORT` 设为新的本地文件路径。测试只在完成所有验证后创建该文件，不覆盖同名文件。核对 `migration.from`、`migration.to`、`tables`、`rows`、`sequences`、`projectionDigest` 和 `validVisitorSessions`。测试使用虚拟版本号和学校，归档在测试结束后清理。真实站点应重新运行上方 `drill`，使用独立核准的真实版本及归档摘要。旧报告缺少迁移字段时需重做 P6 演练。

## 验收边界

本工具验证 RDB 恢复，即使源 Redis 已启用 AOF，也需单独验证 AOF 回放、持久化配置与过期键的业务影响。PostgreSQL 集群角色、跨实例对象、托管 Redis、云对象版本、文件 ACL、密钥轮换、旧非试点数据和真实发布包兼容性均需另行验收。新实例缺少原有角色或扩展时应停止，保留证据并在专门环境恢复完整依赖。不能以跳过权限、修改归档、重新绑定或补发付费请求绕过检查。

在隔离主机执行 `node --experimental-strip-types --test --test-concurrency=2 tests/pilot-recovery.test.mjs tests/pilot-recovery-grants.test.mjs tests/pilot-wallet-recovery.test.mjs tests/teaching-recovery.test.mjs`。测试仅使用临时容器、临时目录与合成身份，验证联合归档、授权变化、核账业务和回退。不得将此结果记作真实生产恢复或上线批准。
