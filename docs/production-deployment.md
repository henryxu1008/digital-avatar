# 自托管部署

新单校试点请从[学校清单、离线安装与升级](pilot-delivery.md)开始。该流程复用下方配置和部署模板，额外核对[具名角色](pilot-grants.md)、[告警送达](pilot-alert-drill.md)和[退出交接](pilot-exit.md)。

真实单校准入还要完成[生产检查、独立监控和证据核验](pilot-admission.md)。部署包、执行进程与监控必须使用同一组学校和发布标记。使用具名的数据库登录，先核对[审计外存](audit-export.md)、[撤权时效](school-directory.md)和[联合恢复](pilot-recovery.md)。

现有 GitHub Pages 工作流发布静态演示页面。完整服务需要有 Linux、Node.js 22.12 或更新版本、Docker 和 HTTPS 域名的主机。运行教学容器回归需要 Node.js 22.22 或更新版本。平台账号及积分目前仍有浏览器本地数据，不能直接作为真实身份和账本使用。

在开放校园流量前，先完成[隔离试点验收](pilot-acceptance.md)，核对学校边界、正式身份来源、容量、联合恢复和供应商日账。

使用学校登录时，迁移前先准备[身份、应急和审计权限](school-emergency.md)。[教务同步](school-directory.md)和[模型值班](school-model-ops.md)有各自的服务账号与可选定时任务，不能共用平台环境文件。应独立监控定时任务是否执行、同步时限、告警投递和模型请求积压。校方名单核验通过后才开放登录。

## 准备

1. 在独立的发布目录安装锁定版本的依赖。校园默认工作台设置 `VITE_TEACHING_MODE=campus`，专用远程教学入口设置 `VITE_TEACHING_MODE=remote`。设置 `VITE_VERIFICATION_API_URL=/api/verification` 后运行 `npm run build`，启用验证码前须配置实际发送服务。自托管技能网关默认使用同源 `/api/skill-gateway`。发布时保持前端、服务端、迁移文件和共享模块来自同一版本。
2. 新建试点先配置[学校 OIDC 登录](school-login.md)，再登记存储。学校会话只接受教务名单中的授权。未启用 OIDC 的旧站点仍使用可信签发方提供的 HS256 `skill_session` 会话，包含 `sub`、`role`、`exp`、`iss`、`aud`，Cookie 需设为 HttpOnly、Secure。旧站点的技能管理需要 `skills:manage`，查询全部用量需要 `orders:read`。
3. 配置支持 HTTPS REST 和 EVAL 的 Redis 服务。由可信账本服务维护 `wallet:units:<sub>`，每 10000 单位为 1 积分。迁移和核对真实余额后才开放计费。
4. 将 `deploy/platform.env.example` 和 `deploy/execution.env.example` 分别复制到 `/etc/digital-avatar/platform.env` 和 `execution.env`，填写实际配置并限制为管理员可读。每个执行用户的令牌应独立随机生成。令牌 JSON 使用引号包裹，例如 `SKILL_EXECUTION_TOKENS='{"T001":"随机令牌"}'`，示例值不可用于生产。
5. 在专用隔离主机预拉取 Python、Node 镜像并构建浏览器镜像。命令见 README。执行服务的 Docker 权限相当于主机高权限，须使用专用主机、独立服务账号并限制网络访问。当前执行服务仅监听本机，令牌由管理员安全发放。
6. 创建模板中的两个系统账号，按实际目录调整 systemd 的 `WorkingDirectory`，配置 Nginx 域名和证书。先分别做配置检查、完成数据库准备，再启动执行服务和 Web 服务。两个服务的 `/readyz` 均返回 200 后才接入业务流量。
7. 使用真实管理员及师生账号验证登录、角色隔离、模型配置、生成扣费、失败退款、并发幂等和执行取消。验证所有业务账本及其他登录功能的服务端一致性后，再开放真实业务。

默认配置检查只验证变量格式。单校试点还须按[学校部署隔离](pilot-isolation.md)检查已登记的独立存储和构建产物。配置 OIDC 后还检查校方发现文档、名单绑定和会话表。学校负责提供身份服务、账号发放和教务同步，演示账号与浏览器本地记录不会自动迁入。

## 配置与数据库

已托管的数据库和积分服务沿用原配置。需要在单机上独立运行 PostgreSQL、Redis 和 Redis HTTP 时，可选用[教学依赖启动与恢复](teaching-dependencies.md)。应用不会自行操作 Docker、切换数据库或接管已有卷。

已有数据库升级前，先按[教学库备份、升级与版本回滚](teaching-recovery.md)还原到新库并核对检查点。保留旧应用、原库和同一停写点的配套数据，直到新版本验收与对账结束。

在与对应进程相同的环境中运行 `npm run check:production` 和 `npm run check:execution`。systemd 模板已在启动前运行同一检查。预检和启动共用解析器。默认模式预检不连接数据库。显式启用 `PILOT_ISOLATION=true` 时先检查执行 SQLite，执行服务启动后再预检平台。平台会只读核对 PostgreSQL、Redis、启用的 SQLite 和执行服务的 `/readyz`。预检不登记存储、不启动队列。Web 和执行服务各自使用 `PORT`，分别默认为 4310 和 4315。改端口时同步调整代理上游和 `SKILL_EXECUTION_URL`。

- `PLATFORM_ORIGIN` 和 `SKILL_ALLOWED_ORIGIN` 必须是相同的 HTTPS 来源，按浏览器实际发送的格式填写，省略默认端口、路径和尾斜线。`SKILL_EXECUTION_URL` 只接受本机 HTTP 根地址。分机部署时在 Web 主机设置受保护的本地转发，并转发执行服务的 `/readyz`。
- 构建会写入 `dist/deployment-profile.json`。服务端读取这份标记，运行时修改 `VITE_TEACHING_MODE` 不会切换前端。自托管模板挂在站点根目录，不接受静态预览包或子路径构建。
- 默认要求 `TEACHING_DATABASE_URL`。校园版、远程版、启用 Studio 的实例和旧版无标记构建都保留此要求。只有明确标记为 `demo` 的构建才可同时设置 `TEACHING_REQUIRED=false`、关闭 Studio 并留空教学库。该模式无法使用跨设备教学。
- 升级前备份并验证恢复，在目标教学库上按[教学服务部署与验收](teaching-data-service.md)执行 `npm run teaching:migrate`，再导入与 `SKILL_SESSION_ISSUER` 对应的校方完整快照。启用 Studio 时迁移和运行进程应使用一致的 `STUDIO_BATCH_ENABLED`。浏览器演示账号和历史记录不会自动导入。课程答疑依赖支持持久化和哈希读写的 Redis。

## 存活与就绪

两种探针均支持 GET 和 HEAD，返回值禁止缓存。未就绪时返回 503，正文仅提供状态。将流量切换或摘除绑定到就绪检查，进程存活检查单独使用。

| 探针 | 返回 200 的条件 |
| --- | --- |
| 两个进程的 `/healthz` | HTTP 进程能应答，不访问下游 |
| 执行服务的 `/readyz` | 能读取 SQLite 任务和配置，至少有一个启用的后端，Docker 在 3 秒内确认所有已选镜像均在本地 |
| Web 的 `/readyz` | 5 秒内通过构建检查、Redis PING、执行服务就绪检查和所需的教学检查。新构建还要能读取标记对应的前端入口 |

教学检查在只读事务中核对迁移版本、文件名和摘要、学校名单版本、关键表列及成绩写入所需的权限。启用 Studio 时还要求工作进程和事件监听循环存活、没有正在切换的实例、队列未暂停。空库、迁移缺失或多出、摘要不符、只读副本和错误的学校都会阻止接流量。回滚旧程序前要验证其迁移清单与目标库匹配，不能靠改写迁移记录消除差异。

探针不执行迁移、修复、任务派发、镜像下载或模型调用。服务启动时原有的任务恢复和账本补录仍会运行，演练应使用隔离的数据和队列。就绪检查不能证明真实登录、Redis 结算、模型额度和完整读写流程均可用，这些仍需单独验收。

## 网关与代理限制

启用教学数据库后，模型派发依赖迁移 021、022 和教学库运行账号的计量权限。切换前按[AI 调用额度与对账](ai-accounting.md)验证预算、并发、钱包核账及异常监控。普通模式默认不设置业务限额。单校试点的受管 OpenAI 派发须同时具备学校项目、金额和并发上限。

前端按完整 JSON 的 UTF-8 字节数预检。服务端独立校验实际请求，分块上传也受限制。超过上限返回 413，大小合规但 JSON 无效返回 400。

| 接口 | 请求体上限 |
| --- | --- |
| 普通教学写入、批量布置、实验提交 | 分别为 4、12、30 MiB |
| AI 网关 | 默认 64 KiB，批阅、实验验收、备课、学情分析和知识图谱为 256 KiB。代理允许最大包，网关再按操作检查 |
| 访客验证码 | 1 KiB |
| 执行服务 | 48,000 字节 |
| 分享、账户积分 | 各 256 KiB |
| 来源注册、社区学习、社区发布 | 分别为 1 MiB、1 MiB、512 KiB |
| 内容安全、分身语音 | 分别为 2 MiB、4 MiB 加 32 KiB |
| 其他路径 | 64 KiB |

课程模型单次最多等待 150 秒，首轮、续写和修复共用 165 秒生成窗口，客户端等待 170 秒。记忆请求的多步模型调用与凭据读取共用 235 秒，客户端等待 240 秒。共用的 `/api/skill-gateway` 采用 250 秒的 Nginx 上游读取超时，其他路径仍为 120 秒。外层代理也要容纳该等待时间。遇到未知结果时先按原请求编号查回执，避免重复计费。

修改 [请求体限制](../shared/request-limits.mjs) 或 [网关时限](../shared/gateway-limits.mjs) 后运行 `npm run sync:nginx`，核对并提交 [Nginx 示例](../deploy/nginx.conf.example) 的生成区。该命令只改仓库模板。运行 `npm run test:deployment` 可检查模板一致性、临时 PostgreSQL、执行镜像和实际 Nginx 转发。测试依赖 Docker，包含一次 123 秒的非流式等待，使用模拟响应，不消耗模型额度。
