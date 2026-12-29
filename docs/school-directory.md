# 学校身份与教务目录同步

[学校登录](school-login.md)使用校方提供的 OIDC 主体确认身份。课程范围、任课关系和本站角色取自教学库。校方身份与教务部门需共同维护同一条授权变更序列。校方仅结束自己的登录会话，本站无法据此判断离校或停用。紧急撤权时，值班人员先按[应急手册](school-emergency.md)停用本站账号，再核实源端的后续记录。

## 启用顺序

1. 为单校站点登记 OIDC、独立存储和受控操作账号。校验备份并在新库演练迁移。当前发布包括 024 应急与审计、025 同步时限、026 模型值班授权、027 同步运行记录和 028 当前目录标记。仅升级数据库不会启动同步或改变原站点的登录方式。
2. 按[教学服务](teaching-data-service.md)导入一份初始完整快照。班级、课程、身份、教学内容和授权由同一学校确认。自动源只能发送下述目录字段，题库、学习资料、标准问答及已评成绩不进入源数据。
3. 与学校确认数据发布时间、事件可见时限、停机窗口、机器校时和告警接收人。以下示例采用每分钟拉取、源端至少每两分钟交付数据或心跳、十分钟后停止使用过期身份。示例参数需由学校根据实际延迟和可用性要求复核。
4. 按[同步任务与告警](school-feed.md)准备源端、调度和通知，在隔离环境验证一份比当前教学库版本更新的完整目录。先确认在岗人员能读到状态并操作应急停用，再配置策略。策略由独立操作账号设定，值班、调度、策略、模型及教学 Web 进程各自使用最小授权。
5. 在已批准的窗口执行 `npm run teaching:school-sync-policy -- /secure/school/policy.json`，随后由调度账号运行 `npm run teaching:school-sync`，并检查 `npm run teaching:school-sync-status`。首份目录确认后，检查校方测试账号的班级和未授权拒绝，再开放登录。

策略文件示例

```json
{"maxAgeSeconds":600,"ticket":"CHG-2026-001"}
```

时限范围为 60 至 86,400 秒。首次启用和修改时限都会撤销旧会话，直至核实新完整目录。重复设置同一时限不会中断当前会话。启用前显示 `manual`，首次待核验或库发生切换为 `pending`，正常为 `current`，超期为 `expired`。状态还应结合服务存活、业务就绪、实际教学账号和同步任务最近运行结果判断。停掉定时器不会解除时效限制。

策略、登录、每次学校会话检查和业务就绪共用 PostgreSQL 中的目录时限判定。数据库校时回退到交付时间之前时，目录也会进入 `pending`。先校正时钟并核查校方最新版本。恢复正常校时后会重新判定，无法确认期间变更时应保持应急停用。旧目录在事务处理期间超期会导致本批回滚，下一批须提交较高版本的完整目录并注销旧会话。

使用与[调度进程](school-feed.md)相同的四个公开绑定字段和独立 PostgreSQL 登录。策略管理员示例授权如下，登录账号由受控环境提供。

```sql
GRANT USAGE ON SCHEMA teaching,pilot TO policy_manager;
GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO policy_manager;
GRANT SELECT(iss),UPDATE(revision) ON teaching.schools TO policy_manager;
GRANT SELECT,INSERT,UPDATE ON teaching.school_sync_policy TO policy_manager;
GRANT SELECT(iss),DELETE ON teaching.school_sessions TO policy_manager;
GRANT INSERT ON teaching.school_audit TO policy_manager;
```

人工导入和策略变更是高权限操作，应经独立审批。原有完整名单导入账号还需读取名单及身份映射，获授审计写入、学校会话清理，以及同步策略的 `SELECT(iss), UPDATE(verified_at,last_digest)`。Web 进程使用[运行时权限](school-emergency.md)，不应有目录或时限写权限。

## 校方交付格式

当前使用一份校方 JSON 目录格式。学校若使用其他接口，需要在校方受控系统完成字段映射，并按校内账号一一关联身份源。不能用姓名、邮箱猜测 OIDC 主体。使用现有教学库的 `iss`、账号编号、班级编号及课程外部编号，`issuedAt` 是包含时区的实际源端发布时间。示例中的时间和版本必须随真实交付更新。

完整目录 `snapshot` 与现有班级、教学班字段一致，至少有一个账号，三个数组都必填。遗漏的账号失去授权，遗漏的教学班解除关联。课程和班级历史保留，主要用于历史成绩和审批记录查询。

```json
{
  "kind":"snapshot","iss":"https://school.test","revision":2,"issuedAt":"2026-12-29T08:00:00Z",
  "accounts":[
    {"id":"T001","name":"示例教师","role":"教师端","enabled":true,"oidcSubject":"example-T001"},
    {"id":"S001","name":"示例学生","role":"学生端","enabled":true,"oidcSubject":"example-S001"}
  ],
  "classes":[{"id":"C01","name":"一班","teacherIds":["T001"],"studentIds":["S001"]}],
  "courses":[
    {"externalId":"AI101-C01","classId":"C01","courseCode":"AI101","term":"2026-1",
     "groupId":"AI101-2026-1","name":"人工智能导论","linked":true,"phase":"进行中","teacherIds":["T001"]}
  ]
}
```

增量 `delta` 必须基于当前版本，版本号增加一。每条记录都表示该实体的全部当前字段。省略实体保持原样，显式提供账号但省略 `oidcSubject` 会解除登录绑定。修改一个班的成员时发送该班的完整成员列表。调班时一次提交两个班。移除账号会同时清除现有班级和任课关系，停用账号保留原有关系。删除班级前或同一批内先移除引用它的教学班。更换课程、班级或学期需要新外部课程编号。教务仍是学生、教师身份的可信来源。新建管理身份、恢复管理绑定或扩大管理权限须单独审批和人工导入。管理账号不包含[模型值班权限](school-model-ops.md)。

```json
{
  "kind":"delta","iss":"https://school.test","revision":3,"baseRevision":2,
  "issuedAt":"2026-12-29T08:01:00Z",
  "accounts":[{"id":"S001","name":"示例学生","role":"学生端","enabled":false,"oidcSubject":"example-S001"}],
  "classes":[],"courses":[],
  "remove":{"accounts":[],"classes":[],"courses":[]}
}
```

没有变化时由校方确认当前版本仍是最新，发出新心跳。不能由平台定时修改时间，也不能由中间代理用缓存模拟新心跳。

```json
{"kind":"heartbeat","iss":"https://school.test","revision":3,"issuedAt":"2026-12-29T08:02:00Z"}
```

- 调度处理一次读取到的一份交付。校方必须保留可补发的连续序列，或者在缺号时发布更高版本的完整目录。对于可能覆盖未读取文件的发布方式，优先使用完整目录。状态接口的 `policy.revision` 和 `policy.verifiedAt` 分别对应数据库已接受版本和校方时间。
- 当前交付的完全相同重试幂等，不能刷新时限。错误学校、时间倒退、未来时间、过期、缺号、重复标识、绑定冲突和不符合关系约束的输入整批拒绝。源端必须保证上报的是最新真实状态。若源端对陈旧内容持续重打时间戳，平台无法替学校识别遗漏的撤权。
- 同一学校的导入、撤权、登录和教学写入由同一学校锁协调。名单写入、会话撤销、版本及审计共同提交。改名或调班不必退出，下次请求使用当前授权。停用、移除、角色及管理权限变化会注销受影响的会话。已接收的排队任务和已完成操作单独核对。
- 历史记录保留在现有教学表中。`directory_current` 只标记自动同步的增量基线，不能用作课堂授权。权限始终由启用状态、主体绑定、学校控制、课程关联和班级成员共同判定。手工全量更新会让原有同步基线失效，须与校方协调共用的版本序列。
- 超期、学校策略变化、数据库重启或恢复到新库后，要求重新接收较高版本的完整目录。原有会话不得恢复。既有应急停用独立保留。恢复过程中还要补录备份后的紧急操作、撤权及未决模型任务，按[恢复手册](pilot-recovery.md)核对角色、归档批次、时效和控制记录。

## 撤权时效

1. 与学校分别约定校方批准撤权到源端发布的时限、发布到平台生效的时限，以及总时限。以可接受的最长离线授权窗口设置 `maxAgeSeconds`，核算时要预留上游发布时间、调度等待、导入和校时误差。重复拉取同一份目录不会增加有效期。
2. 调度消息包含账号停用、解绑、角色切换、管理授权收回、课程范围缩小或实际注销会话时，同一事务额外记录一条 `sync.revoked`。该事件的 `revision` 为目录版本，`changes` 中的 `issued.<毫秒值>` 记录源时间，`count` 为导入中因身份授权变化删除的会话行数。仅撤课时可为零。超期恢复时统一清除剩余会话的数量另见 `sync.restored`。管理员和人工应急工单仍按原有独立事件核对。
3. 独立监控按数据库时间计算最近 24 小时的撤权批次数、删除会话总数以及最慢一批的延迟。从源端 `issuedAt` 到数据库写入该批撤权审计的时间包含拉取、等锁和应用变更。此测量不覆盖校方决定到发布的延迟、事务提交返回或设备刷新时间。重试、心跳和回滚不会产生额外样本。没有撤权样本时最大值为空，不能据此声称通过撤权验收。
4. 试点前至少用一个批准的测试账号在两台设备登录。分别测量禁用账号和仅撤课，记录校方操作时间、源发布时间、目录版本、对应审计及两台设备首次拒绝时间。前者应拒绝后续学校会话，后者应保留合法课程权限且拒绝被撤回课程。用最后一台设备的拒绝时间计算实测总延迟。已受理的排队任务单独核对。任一环节超时按应急手册处理。

## 回归和试点

```sh
node --experimental-strip-types --test --test-concurrency=2 tests/school-directory.test.mjs tests/school-feed.test.mjs tests/school-controls.test.mjs tests/model-ops.test.mjs
node --experimental-strip-types tests/oidc-browser.mjs
```

模拟环境只能证明适配后的接口行为。真实试点还需使用校方实际签发的测试身份，验证生产代理与实际设备、定时任务准入及故障告警送达、撤权传播时长、应急工单、权限复核、恢复演练和目标机器容量。校方接入仍须遵循[单校验收条件](pilot-acceptance.md)。
