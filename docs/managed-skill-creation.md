# 平台托管的技能创建助手

教师和学生在技能库输入任务描述，平台服务选择管理员配置的模型，返回技能草稿。浏览器不接收模型密钥。管理员可在管理端「技能管理 → 技能创建助手 → 配置助手」设置协议、模型、地址、密钥、输入输出积分费率及开放范围。管理员调用记录用量，平台积分扣费为零。师生成功生成有效草稿后按供应商返回的输入、输出 Token 结算。

草稿可包含参考文档、模板及用户明确要求的脚本。师生可在保存前检查辅助文件，保存后通过技能包编辑器维护、导入或导出 ZIP。脚本需单独试运行，商品会话不会自动执行脚本。

## 部署条件

该项目原有数据与登录保存在浏览器 localStorage。GitHub Pages 只能托管静态文件，无法安全保存密钥、验证身份或提供跨设备共享余额。此功能需要将 `api/skill-gateway.mjs` 和 `server/skill-gateway.mjs` 部署到支持 Node 的服务端（例如 Vercel），并接入可信登录和共享积分服务。静态站点可通过构建变量 `VITE_SKILL_GATEWAY_URL` 指向 HTTPS 网关地址。

通用会话也使用该网关的共享模型目录。管理员须将供应商密钥保存到服务端，启用模型并配置积分费率。师生登录须由可信身份服务签发网关会话，且账户须有可用积分。网关版本与前端需同步部署。当前通用共享通道支持文本和文档正文，图片输入暂不支持。

服务端环境变量如下，均仅配置在服务端，禁止使用 VITE_ 前缀存放密钥。

- `SKILL_SESSION_SECRET`、`SKILL_SESSION_ISSUER`、`SKILL_SESSION_AUDIENCE` 用于验证身份服务签发的 HS256 JWT。令牌需含 `sub`、`role`（管理端、教师端或学生端）、`exp`、`iss`、`aud`。管理员还需由可信身份服务授予 `skills:manage` 或 `orders:read` 权限。通过 HttpOnly、Secure 的 `skill_session` Cookie 提供短期会话。跨站部署需正确配置 SameSite 和浏览器 Cookie 策略。不要依据浏览器中的演示账号直接签发权限。
- `SKILL_CONFIG_ENCRYPTION_KEY` 为高熵随机加密密钥，用于服务端 AES-GCM 加密模型密钥。妥善备份并制定轮换方案。
- `SKILL_REDIS_URL`、`SKILL_REDIS_TOKEN` 为支持 Redis 命令及 EVAL 的 HTTPS REST 服务地址和凭据。
- `SKILL_ALLOWED_ORIGIN` 为前端完整 Origin，例如 `https://platform.example.edu`。

服务端配置保存在 `skill:config`。服务端账户余额以 `wallet:units:<用户 sub>` 保存整数，每 10000 单位等于 1 积分。由可信的积分发放和账户服务维护该余额。生成前原子预留预计积分，每个账户同时仅允许一个技能生成任务。成功后按实际 Token 结算并返还预留余额，失败释放预留。进程异常遗留的预留在到期后的下次钱包访问时返还。单次请求编号用于防止重复扣费。最近用量保存在 `skill:usage` 和 `skill:usage:<用户 sub>`。

现有演示版登录、积分发放和其他会话计费仍使用浏览器本地数据。上线前需要将这些功能接入同一可信身份和账户积分服务，并迁移真实余额。当前仓库没有提供校园 SSO 或完整的服务端账户系统。服务端缺少认证或余额配置时，助手会拒绝 AI 调用，仍可按原指令创建草稿。停止等待时服务端可能已经完成结算，可通过「查询本次结果」找回草稿，或查看用量记录。请求编号在当前浏览器标签页会话内保留，结果保留 24 小时。服务端函数执行时限应超过模型请求的 90 秒上限，并为结算留出时间。

## 验证

用量记录每页 15 条，可翻阅全部历史。管理端「配置变更记录」展示最近 50 次变更的操作人、模型和费率。记录不包含模型密钥。

运行 `node --test tests/managed-skill-gateway.test.mjs` 验证鉴权、密钥保护、计费与幂等。浏览器测试 `node tests/skill-creation-browser.mjs` 和 `node tests/platform-skill-assistant-browser.mjs` 使用模拟网关验证师生和管理端交互。
