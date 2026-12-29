# 单校模型值班与应急停用

适用于完成 OIDC 绑定、教学迁移及独立 Redis 登记的单校站点。身份服务故障期间值班操作使用具名的 PostgreSQL 登录和站点绑定，不需要校方会话。校方教务名单不能授予模型、支付、记忆、语音或密钥权限。

授权分为查看目录 `view`、按版本暂停 `pause`、按版本恢复 `resume` 三项。每次授予一项，时长 1 至 480 分钟。申请者只拿到请求编号和本人的脱敏结果。限定在已发布的教学文本模型。此入口不登记供应商密钥，不新增或修改模型、价格、预算和供应商项目。

## 账号与部署准备

1. DBA 在试点库中为审批人和值班人分别创建独立、普通、具名的登录账号。单独创建后台运行账号，禁止向日常 Web 服务、同步任务和教学账号发放这些权限。三类登录均不能是数据库所有者、超级用户或有创建数据库、创建角色、复制、绕过行级权限的账号。值班人须无继承角色、无教学表权限、无应急账号管理或模型审批权。禁止共享数据库连接身份或依赖 `SET ROLE` 代为操作。客户端使用受控连接和校验服务端身份的 TLS。
2. 完成站点登记后按以下模板逐一授权，账号名替换为批准的实名角色名。不要向所有账号开放函数执行权限。使用专用迁移所有者，保护受信任函数与表的所有权。
3. 恢复后检查角色、函数所有者和授权。特别核对 `teaching.model_approval`、`model_request`、`model_result`、`model_permit` 及 `control_school` 没有向 PUBLIC 授予 EXECUTE。备份若省略权限，恢复环境先撤销默认授权，重新审核最小权限后才可接入。PostgreSQL 重启、恢复到新库或同名登录重建后旧授权失效，先撤销旧记录，再单独批准新授权。

```sql
GRANT USAGE ON SCHEMA teaching, pilot TO approver, duty, worker;
GRANT SELECT(school_id, issuer, origin, project_id) ON pilot.binding TO approver, duty;
GRANT EXECUTE ON FUNCTION teaching.model_approval(text,text,text,text,integer,uuid) TO approver;
GRANT EXECUTE ON FUNCTION teaching.model_request(text,text,text,bigint,bigint),
 teaching.model_result(text,uuid) TO duty;
GRANT EXECUTE ON FUNCTION teaching.model_permit(uuid) TO worker;
GRANT SELECT ON pilot.binding, teaching.schools, teaching.school_holds,
 teaching.model_duties, teaching.model_orders TO worker;
GRANT UPDATE(revision) ON teaching.schools TO worker;
GRANT UPDATE(result,completed_at,processed_by) ON teaching.model_orders TO worker;
GRANT INSERT ON teaching.school_audit TO worker;
```

审批和值班终端分别注入本人的 `MODEL_OPS_DATABASE_URL`，以及公开的 `PILOT_ISOLATION=true`、`PILOT_SCHOOL_ID`、`SKILL_SESSION_ISSUER`、`PLATFORM_ORIGIN` 和本站使用的 `PILOT_OPENAI_PROJECT_ID`。不要加载平台环境文件、Web 数据库账号、Redis 访问令牌、供应商密钥或校方登录密钥。

后台模板 [service](../deploy/digital-avatar-model-ops.service) 和 [timer](../deploy/digital-avatar-model-ops.timer) 供受信任主机独立配置。只对专用系统账号提供受控的 `/etc/digital-avatar/model-worker.env`，使用后台账号的 `TEACHING_DATABASE_URL`，同一组公开站点参数以及现有存储校验所需的 `SCHOOL_OIDC_ISSUER`、`SCHOOL_OIDC_CLIENT_ID`、`SCHOOL_OIDC_CLIENT_SECRET`、`PILOT_BINDING_KEY`、`SKILL_SESSION_AUDIENCE`、`SKILL_SESSION_SECRET`、`SKILL_CONFIG_ENCRYPTION_KEY`、`SKILL_REDIS_URL` 和 `SKILL_REDIS_TOKEN`。不设置 `MODEL_OPS_DATABASE_URL` 或供应商管理员凭据。后台复用与平台相同的单校绑定验证，进程需要访问敏感配置，绝不可将其环境交给申请人。只访问本校 PostgreSQL 和 Redis。后台执行 `npm run teaching:model-ops -- process`，每轮最多处理 20 笔，模板在每轮结束 5 秒后重试。监控服务失败、队列积压以及申请超过 5 分钟仍未完成的情况。

## 值班操作

工单号只能使用规范编号，禁填个人信息、账号密钥或故障内容。以下均为示例编号与模型版本。

```sh
# 审批人授予 30 分钟查看权、15 分钟暂停权，分别保留返回的 duty 编号
npm run teaching:model-ops -- grant CHG-100 duty view 30
npm run teaching:model-ops -- grant CHG-101 duty pause 15

# 值班人提交查询，使用返回的 request 查结果
npm run teaching:model-ops -- view INC-102
npm run teaching:model-ops -- result <request-uuid>

# 已核实模型编号 9 当前 revision 为 1
npm run teaching:model-ops -- pause INC-103 9 1
npm run teaching:model-ops -- result <request-uuid>

# 恢复需要单独批准，再由获准的值班人按最新版本提交
npm run teaching:model-ops -- grant CHG-104 duty resume 10
npm run teaching:model-ops -- resume INC-105 9 2
npm run teaching:model-ops -- result <request-uuid>

# 审批人逐项撤权，过期授权再次申请前也须先关闭旧记录
npm run teaching:model-ops -- revoke CHG-106 <duty-uuid>
```

- `queued` 只代表已受理。后台会重查原授权、站点、申请时限和模型版本。重新授权不会让历史请求重新生效。撤权提交后旧授权不能再查询结果，已受理的操作须按审计记录核对。
- `ok` 返回模型编号、名称、状态及版本。只有 `applied` 表示变更已记录。停用会增加版本号并同步暂停同一受管指纹的默认技能路由。恢复只能针对本路径确认过的暂停版本，学校全局冻结时禁止恢复。其他模型、已经派发的请求和独立语音、媒体、记忆服务不在此范围。
- `conflict`、`denied`、`held` 分别要求重新核对目录和版本、检查授权与请求时限、检查全校冻结。禁止循环提交旧版本操作。故障期间若后台未能确认结果，请先核对队列、校方绑定、Redis 状态与审计。Redis 原子更新时写入 7 天回执，后台遇到回包中断可按原请求补录，长期中断需人工核实。
- 审计人员在 `teaching.school_audit` 查看 `models.*` 事件、操作工单及执行账号，按 `changes` 内的 `duty` 和 `order` 编号关联 `teaching.model_duties` 和 `teaching.model_orders` 核对审批人、值班人、撤权人及处理结果。审计只授予必要字段的读取权限。

正式开放付费模型前，仍需单独完成供应商配置、项目隔离、[预算与核账](ai-accounting.md)、责任人复核以及应急停用演练。
