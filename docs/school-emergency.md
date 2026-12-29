# 单校应急停用和身份审计

适用于已完成学校绑定、OIDC 登录和当前教学数据库迁移的单校站点，供学校值班人员和独立审计员使用。即使校方认证服务无法响应，也可在受控运维主机连接本校 PostgreSQL，执行本节操作。

## 首次授权

- 为每名值班员和审计员分配可追溯的独立 PostgreSQL 登录。不得使用数据库所有者、超级用户、Web 账号、教务同步账号或模型运维账号。不要通过 `SET ROLE` 切换操作身份。
- 通过受控进程环境注入 `TEACHING_DATABASE_URL`，并按本校登记值设置 `PILOT_ISOLATION=true`、`PILOT_SCHOOL_ID`、`SKILL_SESSION_ISSUER`、`PLATFORM_ORIGIN`。已绑定模型项目的学校还需 `PILOT_OPENAI_PROJECT_ID`。值班命令无需校方登录凭据、Web 会话签名密钥、模型密钥或 Redis 访问权限。
- 数据库管理员按下表对实际登录名授予最小权限，不要授予整个 schema 的所有表访问权。校方另行保管应急凭据，审批、分发和回收须关联值班工单。撤销值班权限时撤回函数执行许可，并核对继承的授权。

| 身份 | 需要的权限 |
| --- | --- |
| 值班员、审计员 | `USAGE ON SCHEMA teaching,pilot` 及 `SELECT(school_id,issuer,origin,project_id) ON pilot.binding` |
| 值班员 | `EXECUTE ON FUNCTION teaching.control_school(text,text,boolean,text,text)` |
| 审计员 | `SELECT ON teaching.school_holds,teaching.school_audit` |
| 学校登录的 Web 进程 | 在原授权上添加 `SELECT(iss,target,active) ON teaching.school_holds` 及 `SELECT(iss,verified_at,instance_started,relation_oid,database_oid,max_age_seconds) ON teaching.school_sync_policy` |
| 名单导入、同步、授权变更及强制登出等写入审计的受控账号 | 在各自业务所需授权上添加 `INSERT ON teaching.school_audit` |

应急函数由迁移安装，默认不向公众开放。值班员无须直接改动账号、停用表、审计表或会话。所有应急操作均使用与教务更新和教学写入相同的学校锁。数据库不可用时，应先在受控入口停止对外接收请求并按[联合恢复手册](pilot-recovery.md)处理，切勿开启临时免登录入口。

## 现场处置

1. 由授权人员确认影响范围、审批人、工单及账号归属。设备遗失且账号仍可登录时，可先按[账号管理手册](school-login.md)执行全端退出。存在持续风险时应设置本地停用，同时通知校方处置身份源。工单字段只填编号，不得放入姓名、校方主体、口令或原因文本。
2. 在受控目录创建 UTF-8 文件，用 `npm run teaching:school-control -- /secure/incident.json` 处理一条指令。范围必须显式选择，全校停用需单独确认影响和恢复责任人。
3. 由审计员复核本次结果和其他未解除的停用。验证受影响设备重新登录被拒绝、未受影响账号可继续使用。全校停用期间，学校登录的业务就绪检查会失败，进程存活检查可继续响应。
4. 修复身份源和同步故障，核实当前名单、同步时限和停用记录，再按同样命令提交解除工单。对比审计记录，验证用户须重新登录并按最新教务角色获得权限。

以下四段分别为独立文件示例。每次新的停用需有新的工单。重复提交当前相同工单将返回 `changed=false`。解除时 `expectedTicket` 必须与当前停用工单相符，旧的解除申请无法解除新的停用。

单账号停用

```json
{"scope":"account","accountId":"S001","action":"suspend","ticket":"INC-101"}
```

单账号解除

```json
{"scope":"account","accountId":"S001","action":"resume","ticket":"FIX-101","expectedTicket":"INC-101"}
```

全校停用

```json
{"scope":"school","action":"suspend","ticket":"INC-202"}
```

全校解除

```json
{"scope":"school","action":"resume","ticket":"FIX-202","expectedTicket":"INC-202"}
```

成功响应的 `active` 表示本次指定范围的停用状态，`changed` 表示操作是否引起状态变化，`revoked` 为本次删除的本站会话条数。若命令超时或返回不明确，先核查停用和审计记录，再以同一工单重试。严禁用停用工单复用另一账号的校方主体。

## 生效边界

- 停用记录、受影响的本站会话删除和审计事件在同一事务提交。已进入请求但尚未取得教学写锁的写入会重新校验会话。页面提示可能受网络和轮询影响。
- 停用保留在本地，后续教务导入不会解除。全校停用和单账号停用独立生效。解除全校停用后，单账号停用仍然生效。解除单账号停用后，校方禁用、调岗、撤课和同步时限仍然有效。
- 这里控制学校 OIDC 会话。校方统一登录会话、已提交的教学记录、已正式入队的任务和已受理的模型请求有各自的生命周期。全校停用期间无法通过模型运维恢复已暂停模型。需要暂停模型时，应另由获准的模型值班员按[模型运维手册](school-model-ops.md)处置。
- 恢复旧备份前，先停止入口和后台处理。在独立恢复库核对备份时点后的全部停用与解除工单、最新名单和凭据撤权，补齐缺失记录，经审计确认后再开放入口。恢复后启用自动同步的学校还须完成新一轮全量同步。应急演练不能覆盖生产数据。
- 沿用联合归档中的权限设置，避免使用 `pg_restore --no-acl`。当前检查点按角色名核对教学特权函数的执行授权，公开执行权限会导致迁移检查、就绪及恢复核验失败。恢复到新集群仍须复核登录角色、成员关系、表权限和实际审批记录。

## 审计复核

执行 `npm run teaching:school-holds` 查看当前停用，执行 `npm run teaching:school-audit` 查看最近事件。可在命令后添加 `-- /secure/query.json` 指定查询条件。两者默认每页 50 条，最多 200 条。

- 审计按事件编号倒序，使用响应的 `before` 字符串翻页，如 `{"accountId":"S001","limit":20,"before":"126"}`。按账号筛选会排除全校事件，需单独核对全校停用和同步记录。
- 当前停用按目标排序，使用响应的 `after` 字符串翻页，如 `{"limit":20,"after":"S001"}`。空字符串表示刚读完全校停用记录，两种查询的游标值为 `null` 时均无后续页。
- 记录实际数据库登录名、时间、动作、相关本站账号、名单修订、工单、影响数量或变更类别。无需归档原始教务名单、登录主体、凭据、姓名或提交内容。审计结果含内部账号编号，应按学校审批的访问范围和留存策略保存。
- 数据库禁止常规更改、删除或清空已写入的审计记录。数据库所有者仍控制数据库配置，学校应按要求将审计数据定期导出到独立受控存储，与外部审批记录共同核验。
