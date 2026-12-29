# 校方审计外存与独立核验

沿用[应急操作和身份审计](school-emergency.md)的脱敏字段。导出任务从学校独立教学库读取已提交事件，写入独立 PostgreSQL 归档。另一个只读任务从头比对两端，并原子发布不含事件详情的监控文件。归档包含内部账号和工单编号，按学校批准的权限及期限保管。独立监控不需要归档口令和审计详情。

## 部署前准备

1. 档案管理员在独立故障域准备空的 PostgreSQL 归档集群，单独配置管理人员、加密、归档备份、留存和访问记录。先在归档库执行一次 [初始化 SQL](../deploy/digital-avatar-audit-export.sql)。此脚本不在教学迁移序列内。不要在教学库中执行。运行账号无建表或登记学校权限。
2. 按照已批准的四项公开绑定填写下面的单行记录。与教学库的 `pilot.binding` 一致，缺省的供应商项目写空字符串。程序通过 [pg_control_system](https://www.postgresql.org/docs/16/functions-info.html#FUNCTIONS-PG-CONTROL) 的集群标识拒绝同集群及其物理副本。这项检查不能证明两个集群位于不同机房。实际异地位置、管理员隔离和不可改写的备份仍需单独核实。
3. 分配四个独立普通数据库登录。下方以 `audit_source` 和 `verify_source` 表示教学库上的导出及核验账号，`delivery` 和 `verification` 表示归档库上的对应账号。禁止集群高权限、继承角色、所有权及共享口令。教学库的两个账号只能查看公开绑定字段和审计，不可查看名单、会话、密钥或成绩。禁止将归档写入授权与核验授权混用。
4. 先运行一次导出，成功后用独立凭据核验。真实部署需先验证目标位置、连接证书、目录权限、容量和外部告警。学校没有审计事件时不会产生合格报告，先完成经批准的初始化名单导入。

```sql
-- 在归档库登记公开坐标，此处为示例
INSERT INTO pilot.binding(school_id,issuer,origin,project_id)
 VALUES ('north','https://school.test','https://school.test','');

-- 归档库
GRANT USAGE ON SCHEMA pilot TO delivery,verification;
GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO delivery,verification;
GRANT SELECT ON pilot.events TO delivery,verification;
GRANT INSERT(event_id,iss,event) ON pilot.events TO delivery;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO delivery,verification;

-- 切换到教学库后执行以下授权
GRANT USAGE ON SCHEMA teaching,pilot TO audit_source,verify_source;
GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO audit_source,verify_source;
GRANT SELECT ON teaching.school_audit TO audit_source,verify_source;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO audit_source,verify_source;
```

## 值班操作

[导出服务](../deploy/digital-avatar-audit-export.service)使用 `/etc/digital-avatar/audit-export.env`。[独立核验服务](../deploy/digital-avatar-audit-verify.service)使用 `/etc/digital-avatar/audit-verify.env`。分别配置专用系统账号和受控文件，禁止加载 Web 进程或模型密钥。两套进程都需要下列变量。

- `PILOT_ISOLATION=true`、`PILOT_SCHOOL_ID`、`SKILL_SESSION_ISSUER`、`PLATFORM_ORIGIN` 和实际使用的 `PILOT_OPENAI_PROJECT_ID`。
- `TEACHING_DATABASE_URL` 和 `AUDIT_DATABASE_URL` 分别指向教学库和归档库。使用有用户名、口令和数据库名的受控 PostgreSQL URL。非回环地址需 `sslmode=verify-full` 并正确配置受信任的证书。两端应使用各自专用的凭据。
- 仅核验进程配置 `AUDIT_STATUS_FILE=/var/lib/digital-avatar-audit-verify/verified.json`。状态目录只有核验账号可写，监控账号加入只读组 `digital-avatar-audit-status`。监控如部署在另一主机，需通过学校批准的只读通道接收文件，并独立监测传输时效。

```sh
# 使用导出环境
npm run --silent teaching:audit-export

# 切换到核验系统账号和核验环境
npm run --silent teaching:audit-verify
```

[导出定时器](../deploy/digital-avatar-audit-export.timer)示例在每分钟开始时执行，[核验定时器](../deploy/digital-avatar-audit-verify.timer)延迟 30 秒。目标机器需要校时并实测耗时。两个任务用归档库的事务锁互斥，竞争、连接失败、权限异常或核验差异都会非零退出并发送脱敏日志。导出进程无权刷新监控文件。核验失败保留最后一次成功文件，监控必须检查文件时效、学校、教学库计数和最大事件编号，另行监测服务失败及定时器停摆。

两条命令都返回以下结构。监控只接受核验任务写入的文件。时间取自教学库读取快照的事务起点。编号使用十进制字符串，避免 JavaScript 整数精度损失。示例为格式说明，不可用作准入凭证。

```json
{"schoolId":"north","issuer":"https://school.test","verifiedAt":"2026-12-29T09:30:00.000Z","count":27,"highWater":"29","digest":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}
```

## 一致性与恢复

- [PostgreSQL 序列](https://www.postgresql.org/docs/16/transaction-iso.html)的分配顺序不保证提交顺序。每轮用两个可重复读快照按编号归并，逐条比对已归档内容。编号可以有空洞，较小编号的迟交事件在下一轮补齐。每批读取 512 条，写入只包含缺失事件，全轮共用一个归档事务。中途失败不会留下已提交的部分批次。导出后产生的新事件可能使核验暂时失败，等待下一轮完成，持续差异需人工核对。
- 每轮读取量随历史事件总数增长。先按学校实际历史规模验证读取、网络和锁持有时间，并据此核准间隔、超时和告警阈值。摘要用于核对已归档记录，无法证明数据库管理员未修改两端数据。外部留存和独立管理员仍属准入条件。
- 计划恢复前停止入口和写入，完成最后一次导出及独立核验，保存核验凭证。核验恢复副本时仅用核验账号，将教学连接指向还原库，归档连接指向原独立档案库，文件指向演练专用位置。先运行只读核验并与原凭证比较数量、最高编号和摘要。归档领先、相同编号内容不同或教学库记录缺失均须阻止开放。不得通过删档、改写旧记录或用测试副本覆盖归档来消除差异。
- 归档保存审计证据，不能替代联合备份或自动重建授权。按[恢复手册](pilot-recovery.md)核实最后完整备份、日志、停用工单、目录撤权和未决模型操作。核准一致状态后再运行独立导出和核验。隔离回归使用 `node --experimental-strip-types --test tests/audit-export.test.mjs`，自动创建和清理两个 PostgreSQL 16 测试集群。
