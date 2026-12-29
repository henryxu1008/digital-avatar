# 单校教务目录调度与告警

[学校登录](school-login.md)启用后，先登记独立存储、升级到当前发布的全部迁移、初始化学校及教学资料。按[目录协议](school-directory.md)准备一份有效期内、版本高于当前学校版本的完整目录。上线前另行核准源端发布时间、名单变更生效时限和告警接收人。仓库提供 systemd 样例，安装依赖、构建和迁移都不会自动开启同步。

## 角色与配置

使用独立系统账号 `digital-avatar-roster` 和对应学校的 PostgreSQL 登录角色。该角色须能直连目标库或使用会话级连接池。调度锁与目录事务使用两个独立连接。不要授予数据库所有权、超级用户、应急停用、模型运维或目录策略管理权限。调度不需要 Web 签名密钥、校方 OIDC 客户端密钥或供应商密钥。

为已建立的独立登录角色 `directory_worker` 准备下列权限，命令由数据库管理员在核对学校绑定后执行。同步账号能写入教学目录，应限制在专用调度进程内使用。

```sql
GRANT USAGE ON SCHEMA teaching,pilot TO directory_worker;
GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO directory_worker;
GRANT SELECT ON teaching.migrations,teaching.schools,teaching.school_sync_policy TO directory_worker;
GRANT UPDATE(verified_at,last_digest,instance_started,database_oid,relation_oid)
  ON teaching.school_sync_policy TO directory_worker;
GRANT UPDATE(revision,source_digest) ON teaching.schools TO directory_worker;
GRANT SELECT,INSERT,UPDATE ON teaching.school_feed,teaching.accounts,
  teaching.classes,teaching.courses TO directory_worker;
GRANT SELECT,INSERT,UPDATE(active,permissions) ON teaching.school_identities TO directory_worker;
GRANT SELECT,INSERT,DELETE ON teaching.class_members,teaching.course_teachers TO directory_worker;
GRANT SELECT(iss,account_id,role,permissions),DELETE ON teaching.school_sessions TO directory_worker;
GRANT INSERT ON teaching.school_audit TO directory_worker;
```

在受控的 `/etc/digital-avatar/roster-sync.env` 中提供本校 `PILOT_ISOLATION=true`、`PILOT_SCHOOL_ID`、`SKILL_SESSION_ISSUER`、`PLATFORM_ORIGIN`、已登记的 `PILOT_OPENAI_PROJECT_ID`（如有）和独立的 `TEACHING_DATABASE_URL`。文件交给服务管理器读取，限制为 root 可读。不要复用平台环境文件。

| 变量 | 要求 |
| --- | --- |
| `SCHOOL_FEED_FILE` | 本地模式。填写受控目录下的普通文件绝对路径。不要使用符号链接、临时目录或用户主目录。仅允许上游写入，先写同目录临时文件，再原子替换 |
| `SCHOOL_FEED_URL` 和 `SCHOOL_FEED_TOKEN` | 远程模式。填写独立 HTTPS 地址及专用 Bearer 令牌。服务端直接返回 HTTP 200 和 `application/json`，15 秒内传输完成 |
| `SCHOOL_FEED_WEBHOOK` | 可选的本校专属 HTTPS 告警地址。POST 请求只携带告警 JSON，不转发校方令牌。接收端须在 5 秒内返回 2xx。地址按密钥保管 |

两种来源只能选一种。远程地址和通知地址都不允许用户信息、查询参数、片段或重定向。只接收 UTF-8 JSON，解压后的上限为 8 MiB。每次读取一个完整的目录、增量或心跳。生产接入前为调度进程配置受信任的校方证书链和出站目标限制，验证上游不会持续返回缓存中的过期文件。

## 启用和验证

1. 先用隔离资源验证校方数据格式、关联关系、时间戳和告警链路。由策略管理员配置本校时效。配置生效后需要新目录恢复访问，提前安排变更窗口。
2. 在对应角色的受控进程环境运行 `npm run teaching:school-sync`，再运行 `npm run teaching:school-sync-status`。确认 `policy.mode` 为 `current`，生效版本及源时间符合交付记录。服务端只输出脱敏摘要。
3. 经批准后由运维安装[单次任务](../deploy/digital-avatar-roster-sync.service)和[定时器](../deploy/digital-avatar-roster-sync.timer)。样例每分钟调度一次，服务执行上限 90 秒，错过的触发点在定时器恢复后补跑一次。运行期间不会并行启动同一服务。多主机同时触发时，PostgreSQL 会话锁只允许一台读取同一学校的数据，其余返回 `busy`。
4. 为服务失败、定时器停摆和长时间没有新的 `policy.verifiedAt` 单独配置校方监控。新鲜度窗口应覆盖上游生成间隔、调度周期、单次耗时和故障响应时间。重复提交完全相同的数据会返回 `unchanged`，不会延长目录时效。

## 诊断与恢复

调度任务结束时等待 PostgreSQL 确认释放锁。若出现 `unlock-unconfirmed`，任务会报错并丢弃连接。先核对数据库连接、实际导入版本和最新审计，再重新调度。同一份交付重试不会重复授权。

- `feed` 为 `null` 表示尚无调度记录。查看 `last_attempt_at`、`running`、`last_success_at` 和 `last_revision` 判断任务进度。超出服务执行上限仍显示运行中时，检查服务日志与数据库连接。下一次获得互斥锁时会记录上次中断。
- `policy.ageMs` 是数据库当前时间减去最近一次受理的校方发布时间，`policy.remainingMs` 是距时限截止的毫秒数。尚未获得有效时间戳时两者为空。有效授权要求 `mode=current`。负的 `ageMs` 说明时间异常，非正的 `remainingMs` 表示基线超期。调度本身反复成功也可能是同一份交付，必须独立监测源时间和[撤权时效](school-directory.md#撤权时效)。
- `failures` 为连续失败次数，恢复后清零。最近故障的 `last_failure_at` 和 `error_code` 保留。依次核对配置（`configuration`）、文件或 HTTPS 传输（`source`）、JSON 解码（`payload`）、来源和版本规则（`rejected`）、数据库及权限（`database`）、任务中断（`interrupted`）。
- 每次失败写入结构化日志并非零退出。配置通知后，首次故障发送 `failure`，持续故障每 15 分钟提醒一次。通知投递失败记录 `notification-failed`，后续调度间隔至少 5 分钟再重试。恢复后发送 `recovery`。接收方按专属地址区分学校，通知内容只有组件、事件、故障类别和连续失败次数。接收方应容忍消息重复。
- `alert_state` 可取 `off`、`pending`、`sent`、`failed`。Webhook 失败不回滚已完成的目录更新或账号撤权。数据库不可达、命令准入失败、进程无法启动时，状态表和通知可能不可用，须依靠服务管理器和外部监控。
- 同步中断时，先检查校方发布记录和 `policy`。目录事务与运行摘要分开保存，进程可能在提交后中断。不要根据旧摘要修改学校版本。目录过期、数据库重启或恢复后，按[目录协议](school-directory.md)提供新的完整快照，再核对策略状态、审计记录和已撤销账号。紧急情况采用[学校应急处置](school-emergency.md)。

隔离回归入口为 `node --experimental-strip-types --test tests/school-feed.test.mjs`。测试使用临时 PostgreSQL、受控文件、回环 HTTPS 服务和临时证书，不安装系统服务。
