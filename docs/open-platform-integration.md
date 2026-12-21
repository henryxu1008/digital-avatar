# 开放平台演示与网关接入

## 两种运行方式

管理端开放平台包含开放平台概览、应用管理、API 中心、智能体与通道、校园系统集成、调用与审计。默认「演示环境」按浏览器用户保存模拟数据。「原有工具」保留旧版令牌、Webhook 和校园联调入口。

完整管理员可以切换到「服务端网关」，连接独立 Node.js 网关。在应用管理中创建应用、勾选权限并签发密钥，再到 API 中心用应用密钥调试。连接信息和管理员凭据仅保留在当前页面内存。

- 应用配置使用 `/admin/applications`，启停和签发密钥分别使用其下的 `/status` 和 `/keys`。同一应用的密钥共享授权、滚动 60 秒限额和 UTC 自然日额度。通过鉴权即计次，包括用量查询和之后执行失败的请求。撤销单把密钥不影响其他密钥，停用应用会阻止所有密钥的新请求。
- 应用可授权课程读取、用量查询、智能体调用和技能执行。课程按指定组织的班级过滤。演示环境中的其他接口不代表网关已提供相应能力。
- 授权技能会将已发布版本的指令快照保存到网关，并绑定网关智能体。`POST /api/v1/skills/{id}/execute` 接收文本字段 `input`，不执行脚本或加载附件。源技能更新或下架后，管理员需在网关更新或移除授权。
- 保存应用的请求上限为 8 MiB。使用反向代理时，需要为 `POST /admin/applications` 单独放行相同大小。技能执行网关等待上游最多 60 秒，在线调试等待 70 秒。反向代理也要留出响应时间。
- 网关审计中每条记录使用独立的 `id`，同一事件的失败和重试记录可按 `trace` 关联。

GitHub Pages 仅托管静态页面。网关需部署在校方服务器上。真实统一认证、CAS、OAuth2 和飞书接入仍需校方提供协议配置、凭据及授权。页面中的协议票据测试属于本地模拟。

## 本地启动

使用 Node.js 24。先通过安全方式设置环境变量 `PLATFORM_ADMIN_TOKEN`，值至少 32 个字符。示例 PowerShell 可在当前进程生成临时凭据。

```powershell
$env:PLATFORM_ADMIN_TOKEN = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
$env:PLATFORM_ALLOWED_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173'
node server/open-platform-gateway.mjs
```

网关默认监听 `127.0.0.1:4175`。通过受控方式将当前进程的测试凭据输入页面。请勿提交凭据或数据文件。连接远程网关时使用 HTTPS，配置反向代理、网络访问控制和明确的允许来源。线上静态站点的来源为 `https://zhonghaizhong.github.io`。

如需查询实际数据，在管理端「API与令牌」以完整管理员身份导出网关数据快照。妥善保管文件，设置 `PLATFORM_SOURCE_FILE` 为文件绝对路径后启动网关。网关启动时读取快照，更新快照后需重启。数据包含用户编号与已发布成绩。

可选环境变量 `PLATFORM_STATE_FILE` 指定持久化文件，默认 `local-data/open-platform.json`。文件含签名验证密钥和业务镜像，应限制访问并备份。多实例部署需替换为支持事务和共享限流的服务端存储。

## 网关接口

- `GET /health` 和 `GET /openapi.json` 提供健康状态及接口契约。
- `GET /api/v1/{courses,classes,organizations,users,materials,results}` 使用 Bearer 令牌，权限分别为对应名称加 `:read`。
- `POST /admin/tokens` 创建令牌，`POST /admin/tokens/{id}/revoke` 撤销。管理接口使用管理员凭据。
- `POST /admin/channels` 创建 Webhook 或飞书 Bot 测试通道。启停和轮换使用 `POST /admin/channels/{id}/{enable,disable,rotate}`。
- `POST /api/v1/inbound/{id}` 使用 `X-Event-ID`、毫秒 `X-Timestamp`、`X-Signature`。签名为 HMAC-SHA256，密钥为签名凭据的 SHA-256 十六进制文本，内容为时间戳、英文句点、事件编号、英文句点和原始 JSON。五分钟外的请求被拒绝。失败回执可用 `POST /admin/events/{id}/retry` 重试。
- `POST /api/v1/campus/{系统类型}/sync` 需要 `campus:write`。管理端也可使用 `POST /admin/campus/{系统类型}/sync`。请求含 `batchId`、`contract`、`mapping` 和 `records`，其中映射键为平台字段，值为外部字段名。重复批次内容冲突时返回 409。同步写入网关镜像，不覆盖平台权威数据。
- `POST /api/v1/agents/{id}/chat/completions` 需要 `agents:invoke`。使用服务端登记的上游地址转发兼容请求。

## 外部智能体上游

用 `PLATFORM_AGENTS_FILE` 指定由运维维护的 JSON 文件。示例

```json
[{"id":"assistant","url":"https://agent.example.edu/v1/chat/completions","model":"campus-model","keyEnv":"CAMPUS_AGENT_KEY","enabled":true}]
```

上游密钥放在对应环境变量。网关拒绝重定向，默认仅使用 HTTPS。仅本地测试可设置 `PLATFORM_ALLOW_LOCAL_AGENTS=1` 使用本机 HTTP 上游。生产部署需由运维限制 DNS 和网络出口。飞书原生签名、校园认证协议及正式教务数据契约须与校方系统单独联调。

## 本地模拟

本地模拟支持分类映射、签名内容篡改、重复事件、失败重试、SSO/CAS/OAuth2 一次性模拟票据及过期检查。外部智能体模拟响应和本地会话不会调用第三方模型。服务端网关的上游配置与本地模拟配置分别维护。
