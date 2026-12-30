# 单校 OIDC 登录与账号管理

适用于新建的单校试点，平台构建使用 `campus` 或 `remote`。默认工作台和 `/teaching` 复用同一套教学接口、授权和回执。关闭学校登录的站点保留原有接入方式。静态演示、访客账号、浏览器本地积分和个人设备密码都不作为学校身份。

## 上线前由学校确认

1. 登记本站为校方身份服务的机密 Web 客户端。回调地址严格使用 `PLATFORM_ORIGIN` 后接 `/api/school/callback`，例如 `https://platform.example.edu/api/school/callback`。使用授权码、PKCE S256、查询参数回调、`client_secret_basic`、`openid` 范围及 RS256 签名的 ID Token。校方须提供 HTTPS 发现文档、授权端点、令牌端点及签名公钥。登记地址应与发现文档中的 `issuer` 逐字相同。
2. 由校方提供此客户端实际收到的主体编号与校内账号的一一映射。有些机构为不同客户端返回不同主体编号。不能根据姓名、邮箱或同名账号推测映射。轮换客户端编号、变更签发地址或换校时须先重新核对身份归属。
3. 约定谁负责同步入校、调班、调岗、停用和离校。先完成校方完整快照导入，再选择是否启用[教务目录自动同步](school-directory.md)。校方单独结束会话或停用身份后，变更送达前已建立的本站会话仍可能有效。紧急情况由授权值班人员执行[本地停用](school-emergency.md)。
4. 试点需独立域名、可信证书、同源教学和模型网关。反向代理保留站点 Host 和端口，不缓存登录与教学响应。禁记回调查询参数、Cookie、令牌和教务快照，所有外层网关、追踪和错误日志也应遵守。校方负责登录页、账号发放、多因素认证和校方会话管理。

## 平台配置

在受控的 Web 进程注入以下变量，禁止写入浏览器变量、源码、镜像或命令参数。执行服务不需要校方客户端密钥。

| 变量 | 作用 |
| --- | --- |
| `PILOT_ISOLATION=true` | 启用[单校存储绑定](pilot-isolation.md)，仍需完整的平台和执行配置 |
| `SKILL_SESSION_ISSUER` | 现有教学服务的学校标识，须与快照的 `iss` 一致 |
| `SCHOOL_OIDC_ISSUER` | 校方身份服务的 HTTPS 签发地址，不带查询参数或片段 |
| `SCHOOL_OIDC_CLIENT_ID` | 校方为此站点登记的客户端编号 |
| `SCHOOL_OIDC_CLIENT_SECRET` | 校方签发的独立客户端密钥，至少 32 字符 |
| `SCHOOL_SESSION_TTL_SECONDS` | 本站会话的绝对时长，默认 28800 秒，范围 1 到 86400 秒。学校应核准时长，轮询不会续期 |

四个学校登录变量全部留空时关闭 OIDC。首次登记前确定校方签发地址和客户端编号，两者都纳入平台绑定与归档身份。密钥可在校方和平台协调轮换，客户端编号和旧主体归属仍需保持一致。

### 新站点准备顺序

1. 在隔离发布目录安装锁定依赖，构建校园版或远程教学版。先核对[部署说明](production-deployment.md)和[联合恢复](pilot-recovery.md)要求。按候选包的完整迁移目录执行教学库迁移，包括 [023 学校会话](../server/teaching/migrations/023_school_sessions.sql)及后续脚本。逐项校验迁移历史。含 029、030 的发布还须核对 [Studio 文档账本](studio-batch.md)约束、阶段索引和旧收据。
2. 分别在对应进程的环境下按[单校登记顺序](pilot-isolation.md#首次启用)初始化独立存储。平台初次登记时不要提前导入名单。
3. 由具备名单导入权限的操作员执行 `npm run teaching:roster -- /secure/school/roster.json`。必须提供同一签发方的**完整快照**，每次内容变化递增 `revision`。操作员需要原名单维护权限、学校和绑定核验权限，还需要维护身份映射及删除已撤销的会话。
4. 平台运行账号沿用原教学读写、学校锁及绑定读取权限。另外授予 `teaching.school_identities` 的 SELECT 和 `teaching.school_sessions` 的 SELECT、INSERT、DELETE，以及[应急停用与同步策略的最小读权限](school-emergency.md)。操作员须按[目录协议](school-directory.md)补齐名单导入权限和审计写入授权。运行账号无需修改身份映射。钱包 Redis 7 除既有命令外需要 SET NX EX 和 GETDEL。
5. 运行 `npm run check:production`。检查已绑定存储、构建、校方发现文档、会话表基础权限和至少一条可用的身份映射。系统服务启动检查保留本地配置、存储和执行服务校验，校方发现服务故障由 `/readyz` 标识。发现结果缓存 60 秒。`/healthz` 只表示进程可响应。配置检查不能证明客户端密钥、回调注册及真实教务映射可用，需完成下方校方实测。
6. 切换前检查旧库与回退。未启用 OIDC 的旧库可以升级表结构，历史账号保持未绑定。已有 N 阶段绑定不能直接改变身份来源。引入原有数据前须独立完成归属与转换演练，回退须恢复配套版本、配置和同批数据。数据库重启或恢复到新库后原有本站会话失效，用户重新登录。恢复前先补齐备份之后的撤权和调岗记录。

### 账号与授权

在[教务快照](teaching-roster.example.json)的 `accounts` 数组中逐条登记。以下是合成账号片段，不能单独作为快照导入。

```json
[
  {"id":"teacher-1","name":"示例教师","role":"教师端","enabled":true,"oidcSubject":"sample-teacher-001"},
  {"id":"student-1","name":"示例学生","role":"学生端","enabled":true,"oidcSubject":"sample-student-001"},
  {"id":"review-1","name":"实验审核员","role":"管理端","enabled":true,"oidcSubject":"sample-review-001","oidcPermissions":["experiments:manage","experiments:finalize"]}
]
```

- 身份服务只证明主体。平台用 [OpenID Connect 的签发方和主体规则](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability)识别身份，角色和权限取自校方名单。精确匹配 `oidcSubject`，区分大小写。一个校内账号及其历史主体不可重新分配给其他人。未登记、停用、缺少授权或映射冲突均不准登录。
- 学生按当前班级查询已关联教学班。教师还须是教学班任课教师。调班、移除班级关系或解除课程关联会改变后续请求的可见范围。教学写操作取得学校锁后再次核验会话与授权。
- 管理端须显式配置 `oidcPermissions`。知识库授权为 `knowledge:manage`，实验管理须同时授予 `experiments:manage` 与 `experiments:finalize`。[积分管理](credit-automation.md)单独使用 `credits:manage`，包含后台发放规则及已有账户积分管理操作。学校管理身份不自动拥有模型、财务、运营或执行节点管理权限。执行节点仍有独立的服务凭据生命周期。
- 当前新建学校没有通过教学登录配置供应商密钥和模型目录的权限。仅启用教学账号不应放开收费模型。启用前还需独立运维授权入口、模型项目和额度核验，见[计量与独立核账](ai-accounting.md)。

## 登录与撤权

平台通过 [openid-client](https://github.com/panva/openid-client) 处理发现、授权码交换、PKCE、state、nonce 与 ID Token 签名校验。授权流程暂存于本校 Redis，最长五分钟，一次消费。本站签发 HttpOnly、Secure、SameSite=Lax 的随机 Cookie，服务端仅持久化摘要与有效期等会话记录。浏览器页面绑定当前会话标记，换号后旧页面不能借新账号提交。登录和退出不要求将校方令牌复制到任一设备。

| 事件 | 操作和生效范围 |
| --- | --- |
| 离开共享电脑 | 选择“退出本设备”，撤销当前浏览器会话，同一浏览器的标签页联动。另行退出校方身份服务 |
| 丢失设备 | 在其他已登录设备选择“退出全部设备”，或由授权运维在本校环境运行 `npm run teaching:signout -- student-1`。这会结束已有本站会话，账号仍可重新登录 |
| 停用或离校 | 校方停用身份，更新完整名单并设置 `enabled:false` 或移除该账号，核查各设备和重新登录。只做全端退出无法替代停用 |
| 角色、管理员授权或绑定变化 | 导入新版本后撤销原有会话。重新启用须重新登录，不得恢复旧凭据 |
| 校方暂不可用 | 新登录失败时显示重试提示。已建立的本站会话继续依照当前名单和时限处理。数据库或存储归属校验失败时停止业务访问 |

前台活动页面每 15 秒复查身份，切回标签页或重新联网时也会复查。服务端每个业务请求独立检查，页面定时器不决定权限。已经正式入队的任务有独立生命周期，应按原任务记录、课程授权和计量账本核对，退出操作不会自动取消已接收的工作。

## 验收

在独立项目副本运行，使用 Node、Docker、OpenSSL 与 Playwright Chromium。测试不使用学校凭据，也不修改系统证书信任。

```sh
node --experimental-strip-types --test --test-concurrency=2 tests/school-sessions.test.mjs tests/oidc-application.test.mjs tests/school-login.test.mjs
node --experimental-strip-types tests/oidc-browser.mjs
```

浏览器回归使用本机 HTTPS 和 [oidc-provider](https://github.com/panva/node-oidc-provider) 发放合成身份。上线前另用校方测试账号在实际校园代理后完成教师布置、手机交卷、教师确认批阅、发布前保密、发布后跨设备查分，以及未授权拒绝、撤课、停用、换号和退出。核对校方发现服务中断、密钥更新与恢复后的重新登录。完成[容量与真实放行检查](pilot-acceptance.md)后再决定试点范围。
