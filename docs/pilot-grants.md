# 单校教学库权限初始化与复核

本流程用于[单校准入](pilot-admission.md)的受限教学范围。管理员先完成当前版本迁移、单校绑定和学校初始化，核准当前学校、目标库、版本及工单。每次升级、恢复或换岗重新核对。旧数据库遗漏授权时先隔离并停止切换，不在生产服务上试跑。

## 角色清单

在受控主机准备 `roles.json`，替换为批准的独立数据库登录名。只接受小写字母开头的 ASCII 字母、数字和下划线，最长 63 字符，禁止重复。文件不含连接地址、密码和师生数据。每次只申报一组具名在岗人员，多组值班按名单分别复核。数据库管理员负责账号开通、实名对应、独立凭据、网络来源限制、离岗停用和回收。

```json
{
  "web":"school_web",
  "directory":"school_directory",
  "policy":"school_policy",
  "budget":"school_budget",
  "monitor":"school_monitor",
  "emergency":"school_emergency",
  "audit":"school_audit",
  "archive":"school_archive",
  "verify":"school_verify",
  "approval":"school_approval",
  "duty":"school_duty",
  "worker":"school_worker",
  "exit":"school_exit"
}
```

| 职责 | 范围 |
| --- | --- |
| budget | 只在学校绑定范围内读写教学额度表，不能删除。隔离保管，不能交给 Web 或模型值班人员。直接 SQL 仍能改限额，另行核查 DBA 访问记录 |
| web | OIDC 会话、教学业务和计量写入，学校和课程行锁只允许指定列。037 的分身只更新版本号和归档状态。038–040 的原件清单只更新状态和到期时间，资源头只更新版本号，分片和检索片段允许替换。041 的会话仅更新版本和活动时间，成员仅更新移除时间，任务仅更新租约、派发、回执与交付状态。消息、事件、挂载、回执和 042 作品历史只允许读取和追加。043 核账批次和影子分录只读，交易意图、确认与分录只可追加，钱包比对点仅更新可用额、预留额和版本。044 自动发放规则允许更新，已发批次只可追加。升级后重新生成并复核授权 |
| directory、policy | [名单同步](school-feed.md)与[同步策略](school-directory.md)各自操作。调度登录可直接写教学关系，须限制在受信调度主机 |
| monitor、exit | 各自只读巡检和退出核验所需的列。升级时重新生成学校额度、Studio 任务和结算列授权，核验账号不可读取课件正文、会话令牌或完整审计内容 |
| emergency、audit | [应急停用](school-emergency.md)受控函数执行者与审计只读账号分离 |
| archive、verify | [审计外存](audit-export.md)的教学库源端导出及复核。归档集群写入与只读复核另行授权 |
| approval、duty、worker | [模型运维](school-model-ops.md)审批、具名申请及受信后台处理。按原有机制审批操作及期限 |

## 生成和实施

1. DBA 先在对应学校的独立实例建立普通直连登录。不得拥有数据库或业务对象、角色成员关系、创建数据库和角色、复制或绕过行级权限等能力。登录应具备目标库的连接权限。仅在受控独立环境中使用管理员连接。
2. 准备公开站点参数 `PILOT_ISOLATION=true`、`PILOT_SCHOOL_ID`、`SKILL_SESSION_ISSUER`、`PLATFORM_ORIGIN`、本校已登记的 `PILOT_OPENAI_PROJECT_ID`（如有）及 [Q 的四项发布标记](pilot-admission.md)。计划生成不连接数据库。使用新文件和受限工作目录。

```sh
umask 077
set -C
node --experimental-strip-types deploy/pilot-grants.mjs plan roles.json > grants.sql
```

3. 核对生成的站点、绑定值、目标、发布版本、名单和具体授权。审批通过后由 DBA 使用既有受控连接，在**已确认的教学库**通过 `psql -X -v ON_ERROR_STOP=1 -f grants.sql` 执行。脚本自带事务和学校绑定校验，只增加所列授权，不创建账号、不发凭据、不自动撤销额外权限。授权不符会使整批失败。发现漂移时先查明来源，按单独工单处理，重新核准后再试。保留操作记录、生成文件摘要、具名批准和复核结果。
4. 归档集群、操作系统授权、真实目录、模型支付限制和账单复核另按各自手册检查。只有 `budget` 登录可写教学额度表。本清单不授予可选 Studio 批处理队列操作、教学迁移、供应商预算管理或财务权限。不要用所有者权限替代缺少的授权。

## 独立复核

分别在每个受控进程中注入本次公开站点参数和单一角色的 `TEACHING_DATABASE_URL`，远程连接须校验服务器 TLS 身份。验收工具统一用此变量连接教学库，日常服务仍使用各自原有变量。禁止合并不同角色的凭据或使用 `SET ROLE`。

```sh
node --experimental-strip-types deploy/pilot-grants.mjs verify roles.json web > grant-web.json
```

把最后一个参数换成各职责键，逐次检查退出状态。按 `grant-<职责键>.json` 命名，收集 13 份报告并将 `roles.json` 一同移交验收人。不要覆盖 Q 的 `web.json` 等业务报告。复核使用只读快照，校验站点绑定、当前登录、岗位授权以及与恢复检查点共用的命名授权，要求教学和绑定模式内的权限与所列授权相符。24 小时内的齐全报告才可用于 R 验收。多余授权、缺少授权、共用账号、角色错配或站点变化均须停止。

核验仅覆盖申报登录和上述模式，不替代 DBA 对其他登录、其他数据库、扩展、非业务模式、成员反向授予、系统级默认权限、连接池或实际人员的复核。数据库绑定不能证明执行主机或同一学校恢复副本的物理身份，仍须独立核对目标和审批凭证。恢复和升级后须复跑真实操作以及 Q 的启动与就绪检查。
