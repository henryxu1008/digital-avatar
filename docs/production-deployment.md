# 自托管部署

现有 GitHub Pages 工作流发布静态演示页面。完整服务需要有 Linux、Node.js 22.12 或更新版本、Docker 和 HTTPS 域名的主机。运行教学容器回归需要 Node.js 22.22 或更新版本。平台账号及积分目前仍有浏览器本地数据，不能直接作为真实身份和账本使用。

## 准备

1. 将构建所需源码部署至 `/opt/digital-avatar`，安装依赖。设置构建变量 `VITE_VERIFICATION_API_URL=/api/verification` 后运行 `npm run build`，启用验证码前须配置实际发送服务。自托管技能网关默认使用同源 `/api/skill-gateway`。
2. 接入可信校园身份服务。服务需签发包含 `sub`、`role`、`exp`、`iss`、`aud` 的 HS256 会话，通过安全的 HttpOnly、Secure `skill_session` Cookie 提供。管理技能须由身份服务授予 `skills:manage`，查询全部用量须授予 `orders:read`。身份须与平台账户对应。
3. 配置支持 HTTPS REST 和 EVAL 的 Redis 服务。由可信账本服务维护 `wallet:units:<sub>`，每 10000 单位为 1 积分。迁移和核对真实余额后才开放计费。
4. 将 `deploy/platform.env.example` 和 `deploy/execution.env.example` 分别复制到 `/etc/digital-avatar/platform.env` 和 `execution.env`，填写实际配置并限制为管理员可读。每个执行用户的令牌应独立随机生成。令牌 JSON 使用引号包裹，例如 `SKILL_EXECUTION_TOKENS='{"T001":"随机令牌"}'`，示例值不可用于生产。
5. 在专用隔离主机预拉取 Python、Node 镜像并构建浏览器镜像。命令见 README。执行服务的 Docker 权限相当于主机高权限，须使用专用主机、独立服务账号并限制网络访问。当前执行服务仅监听本机，令牌由管理员安全发放。
6. 创建模板中的两个系统账号，将服务文件安装至 systemd，配置 Nginx 的真实域名和证书。分别运行配置检查，启动服务并检查 `/healthz`。模板中的域名和路径按实际环境调整。
7. 使用真实管理员及师生账号验证登录、角色隔离、模型配置、生成扣费、失败退款、并发幂等和执行取消。验证所有业务账本及其他登录功能的服务端一致性后，再开放真实业务。

配置检查通过仅代表变量格式正确。仓库未包含校园 SSO、共享账户发放服务或浏览器本地账户数据迁移系统，须由实际平台接入。不要用本地演示账号签发真实权限。没有这些服务时，托管 AI 调用会拒绝请求。

远程教学使用独立的 PostgreSQL 数据库配置 `TEACHING_DATABASE_URL`。升级时先执行 `npm run teaching:migrate`，再导入校方完整快照。使用 `/?teaching=remote` 进入作业、课程答疑、自主测验、课程资源和学情统计。构建时设置 `VITE_TEACHING_MODE=remote` 可将整个前端入口固定到远程教学。默认演示的本地账户和历史记录不会转入正式库。现有的作业题默认仅用于布置作业，自测题须显式标注 `practice: true`。使用同站的学生课程 AI 网关时，还要确保 Redis 支持持久化及哈希读写，以便结算后自动补录私人问答。请同步更新 [Nginx 示例](../deploy/nginx.conf.example)中的请求体限制，详见[教学服务部署与验收](teaching-data-service.md)。
