# 统一后端 P0 / P1 交付与验收

这次交付覆盖本机资料清点、校园身份和课程积分授权，以及本人私人分身文本的跨端读写。校园端保存成功后，另一台设备登录同一学校、账号及角色即可查看。草稿、待核对的请求和本机旧项目仍保留在原浏览器。未接入的文件、音色、聊天、市场、模型调用和账务迁移不会随分身自动启用。

## 使用入口

1. 在普通工作台进入「我的分身 → 迁移分身文本」，展开「本机资料清单」。按当前站点和浏览器逐台检查。记录站点、项目版本、未知及其他创建者、授权疑点、缺失或无法核对的文件、示例、订单和流水的数量。清点只读取当前账号可见的投影，检查知识库原件和技能当前版本，不遍历其他账号、其他设备或历史附件。未知授权的原件不打开。空文件、缺件、大小异常和无法核对的文件均计入同一异常项，不能据此判定原件已丢失。
2. 选择本人分身，核对名称、简介、身份设定、价值观、沟通风格、行为边界和未迁移的关联。确认后下载一个 `avatar-private.json`。首次确认导出时写入随机安装号，单纯预览不创建该标记。文件包含私人文本，请按学校约定保管。
3. 在已登录的校园工作台或远程教学页进入「我的分身 → 导入本机分身」。选定文件，复核当前账号和预览，逐个勾选确认。服务端只接收所选六个字段与来源别名，未迁移项目的类别只在预览中使用。师生也可以直接「新建分身」。管理员和访客没有私人分身权限。
4. 保存后在另一设备打开「我的分身」或「刷新列表」。可查看、下载纯文本副本、编辑、归档和恢复。下载前核对服务器版本。最早创建且仍在使用的分身标为主分身。归档后原活动详情地址返回 404，版本历史保留。重复导入返回最初的导入回执，当前版本以列表为准。
5. 在校园登录模式下，任课教师可从当前进行中教学班进入「课程积分发放」，选择学生、核对总额后确认。未决请求先核对回执。新发放编号表示另一笔操作，不要在另一台设备重建未确认的发放。

## P0 复现基线

基线取自 [829b9c9](https://github.com/henryxu1008/digital-avatar/tree/829b9c9019c1b6cb6f7795ac16e3d6b46a174754) 的独立源码副本，使用锁文件安装。Windows、Node.js 24.18.1、Docker 29.10.2，数据库与缓存使用 Testcontainers 的临时 PostgreSQL 16、Redis 7。初始教学、学校会话、积分、图谱、升级与恢复抽样共 53 项通过。冻结的 [P0 清单](../tests/fixtures/backend-p0.json) 保存逐项操作、表、迁移文件和关键依赖。后续版本只比较，不重写基准。

| 检查范围 | P0 | P1 |
|---|---:|---:|
| 教学 OpenAPI 路径 | 47 | 53 |
| 教学 GET / POST 合计 | 52 | 60 |
| PostgreSQL teaching / bullmq 表 | 62 / 15 | 65 / 15 |
| 教学迁移记录数 | 35 | 36 |
| 最高迁移号 | 036 | 037 |

只统计教学 OpenAPI 已登记的方法。独立 `/api/account-credits` 的新增动作不占教学路由。迁移数量取自数据库历史，不能按最大编号推算。P1 沿用 Hono、Zod OpenAPI、pg、openid-client、Redis 原子转账、idb-keyval、@noble/hashes、Testcontainers 和 Playwright，没有变更依赖锁文件。

| 数据与范围 | 事实来源与写入者 | 隔离与恢复 |
|---|---|---|
| 普通工作台 | 本机 `digital-avatar-demo-v2` 保存 v8 指针和待恢复操作，`digital-avatar-learning-v1/records` 保存项目记录 | 使用现有本机备份、恢复日志和项目版本检查。原始项目不随导出删除 |
| 知识原件和技能文件 | 本机 `digital-avatar-course-files-v1/files`、`digital-avatar-skill-assets-v1/files` | 清点旧文件不触发格式升级。文件留在原站点和设备 |
| 校园身份与名单 | PostgreSQL 的学校、账号、班级、任课与会话，沿用目录同步 | 请求内复核在岗状态。名单变更、退出和撤权沿用学校锁与现有通知 |
| 私人文本、版本、来源和回执 | [迁移 037](../server/teaching/migrations/037_private_avatars.sql) 的 `avatars`、`avatar_revisions` 和 `avatar_receipts`，由教学服务事务写入 | 按学校、主体与角色限制。Web 角色只可追加版本及回执，只能更新当前版本号和归档状态 |
| 未提交与待核对 | 本机 `digital-avatar-remote-teaching-v1/drafts`，按站点、功能路径、学校、账号、角色分开，发放另分教学班 | 每次分身编辑使用 IndexedDB 事务比较草稿标记。并发标签页不能覆盖已有记录。服务器备份不覆盖此项 |
| 课程积分 | 现有独立单校 Redis 的余额、流水和请求回执 | 在学校目录共享锁内复核授权并调用原有原子脚本。与教学库分别备份、联合停写恢复，未新增跨库事务 |
| 其他教学与 Studio 数据 | 既有 PostgreSQL、Redis、SQLite 和对象目录 | 依照[联合恢复](pilot-recovery.md)保存一组一致的副本，隔离恢复期间禁止对外派发 |

## 写入、恢复与冲突

- 教学路径统一以 `/api/teaching/v1` 开头。新增 `GET /capabilities`、`GET /avatars`、`GET /avatars/{avatarId}`、`GET /avatars/receipts/{requestId}` 以及创建、更新、归档、恢复四个 POST。具体载荷和响应见[共享契约](../shared/avatar-api.ts)。能力查询决定界面是否加载，服务端每次读写独立复核。
- [分身事务](../server/teaching/avatars.ts)先在当前主体范围认领请求号，再检查期望版本。相同请求号和内容返回原回执，同号异内容返回 409。并发写同一版本只有一次生效。写失败时对象、版本、来源和回执共同回滚。冲突界面显示服务器版本并保留草稿，必须显式选择新版作为基础再保存，或另建分身。当前实现没有自动合并。
- [浏览器草稿](../src/remote-teaching/avatar-journal.ts)每个账号角色在同一站点同时保留一个编辑草稿。命令和请求号先持久化再发送。连接断开或回包无效时，不自动重发。恢复登录后在原浏览器「核对回执」，查无回执才能「用原编号重试」。待核对时不能生成新编号替代原意图。存储异常或检测到其他标签页更新时停止写入。校园 OIDC 断网隐藏受保护页面，重新核验身份后才能恢复。
- [来源别名](../src/avatar-transfer.ts)取站点、项目空间、安装号、原账号及角色的摘要和旧数字编号，按导入人的校园身份分区。同源同文重复导入只返回最初记录。同源变更拒绝覆盖。不同来源的同号对象独立保留。清除浏览器数据或重建项目可能改变来源，需人工比对。来源摘要不授予读取旧项目的权利。
- [课程发放](../server/teaching/credit-transfer.ts)对校园教师验证当前任课、进行中的课程、名单版本和每位收款学生。调班后旧名单不能继续发放。仍在任的本班教师可以原参数只读核对本人历史回执，失去任课权后不可查询。原有可信签发方继续使用 `creditStudentIds`。一校独立 Redis 的部署边界保持不变。

## 恢复与回退

1. 在隔离副本确认当前发行、学校绑定、既有迁移文件和联合恢复点。沿用 `npm run teaching:migrate` 安装 037，再按[岗位授权](pilot-grants.md)生成并复核权限。仅升级表结构会使旧 Web 角色的就绪检查失败。
2. 检查升级前后的名单、已发布成绩和旧回执。用合成账号创建、编辑、归档、恢复并重复导入。对比当前文本、历史版本数、原始来源与原请求回执。检查另一账号不能读写，重启后重复请求没有新增版本。按[退出交接](pilot-exit.md)将历史文本及导出副本纳入交接范围。
3. 发生异常先停止新增写入、记录未决请求并保存新检查点。可在入口按路径暂停分身 POST，保留 GET 查询和可见文本导出。课程积分发放另行暂停并核对 Redis 流水。不要删除 037 表或让旧工作台自动代写。旧版本服务只能配套使用已验证的旧副本。已有新写入时先保全并逐项对账，不能直接恢复旧快照覆盖现行数据。

## 回归入口

在已安装锁定依赖、有本机 Docker 和 Playwright 浏览器的项目目录运行。使用 Edge 时在 PowerShell 先设置 `$env:DIGITAL_AVATAR_BROWSER_CHANNEL='msedge'`。测试使用本地合成账号和模拟身份提供者。

```powershell
npm run audit:backend
npm run test:backend:p01
npm run check:localization -- --changed
npm run build
```

- [基线对比](../tests/backend-baseline.test.mjs)用真实 036 安装后连续执行两次升级，检查旧表、路由、名单和迁移顺序。[教学恢复](../tests/teaching-recovery.test.mjs)覆盖 005 历史、升级后快照和原回执恢复。[联合演练](../tests/pilot-recovery.test.mjs)覆盖多存储隔离恢复。
- [来源与清点](../tests/avatar-transfer.test.mjs)和[真实导出再导入](../tests/avatar-transfer-browser.mjs)覆盖两个来源、同号、空文件、授权中断、只读检查和重复导入。
- [服务端版本与授权](../tests/remote-avatars.test.mjs)和[两台独立浏览器](../tests/remote-avatars-browser.mjs)覆盖并发修改、断网、重启、已提交但丢回包、未送达、同机切号和跨标签页竞争。
- [发放授权](../tests/account-credits-school.test.mjs)、[OIDC 登录](../tests/oidc-devices.mjs)和[双端静止撤权](../tests/school-revocation-live-browser.mjs)覆盖调班和撤权顺序、教师换号、本人回执、未点击或聚焦时关闭受保护页面并清除表单。

本地验证不代表已迁移任何学校或个人数据。实际站点切换仍需在该站点的授权副本上核对数据、备份、回执和恢复结果。

### 2026-12-30 本地验收记录

- 用临时库重新运行 `audit:backend`，得到 53 条路径、60 项操作、80 张表、36 项迁移，最后一项为 037。全仓 TypeScript、教学 TypeScript、Vite 生产构建与本地化审计通过。构建仍报告大包和部分依赖注释警告。
- 下列扩大范围的 Node 回归 78 项通过，0 跳过。专项浏览器命令中的四个脚本全部通过。另跑了校园作业、两种支付界面、远程图谱、通知撤权和分身共六个脚本，含重复覆盖。使用本机测试身份提供者，未调用真实支付。各组计数有重叠，不相加。
- 开发中曾一次在撤权测试点击保存后等待分身标题超时，原因未能复现。加入错误提示和页面残留检查后连续四次通过，最后整组复跑也通过。最后一次从本机启动撤权命令到两个页面退回登录界面均为 392 毫秒，仅作为该次演练观察值。

```powershell
node --experimental-strip-types --test --test-concurrency=2 tests/backend-baseline.test.mjs tests/teaching-readiness.test.mjs tests/teaching-recovery.test.mjs tests/pilot-freeze.test.mjs tests/pilot-grants.test.mjs tests/pilot-isolation.test.mjs tests/pilot-recovery.test.mjs tests/store-recovery.test.mjs tests/remote-library-graph.test.mjs tests/school-sessions.test.mjs tests/remote-teaching.test.mjs tests/account-credits.test.mjs tests/studio-ledger-upgrade.test.mjs tests/remote-avatars.test.mjs tests/account-credits-school.test.mjs tests/avatar-transfer.test.mjs tests/payments.test.mjs tests/campus-routes.test.mjs
```
