# 访客注册验证码

默认使用本地演示模式。点击获取验证码后，页面直接显示六位演示码，五分钟内有效，六十秒后可以重发。此模式不会发送短信或邮件，也不能用于验证身份。

## 接入真实发送

项目提供 `api/verification.mjs` 供 Vercel Functions 部署。GitHub Pages 仅托管静态文件，无法运行该接口。可将同一项目部署到 Vercel，或将接口迁移到已有服务端。

1. 创建 Twilio Verify Service，配置短信通道。邮箱通道还需按 Twilio 文档配置 SendGrid 邮件集成和已验证的发件域名。
2. 创建 Upstash Redis 数据库用于限流。仅在服务端环境变量配置 `TWILIO_ACCOUNT_SID`、`TWILIO_AUTH_TOKEN`、`TWILIO_VERIFY_SERVICE_SID`、`UPSTASH_REDIS_REST_URL`、`UPSTASH_REDIS_REST_TOKEN` 和随机生成的 `OTP_RATE_SECRET`。建议启用 Verify 的欺诈防护和供应商费用告警。
3. 将 `OTP_ALLOWED_ORIGINS` 设置为允许访问的完整站点源，多个用英文逗号分隔，例如 `https://zhonghaizhong.github.io`。Vercel 同源请求也可使用。
4. 在前端构建环境设置 `VITE_VERIFICATION_API_URL` 为已部署接口的完整 HTTPS 地址，例如 `https://你的项目.vercel.app/api/verification`。Vercel 同源部署也可使用 `/api/verification`。重新构建前端后生效。不要将密钥放入任何 `VITE_` 变量。
5. 使用实际手机号和邮箱验证发送、错误验证码、重发限制及成功注册。短信费用、地区许可和发送能力取决于供应商配置。

真实接口通过 Twilio 校验验证码，使用 Redis 限制发送频率与请求次数。当前账号和业务数据仍保存在浏览器，正式身份认证需要服务端账户数据库、会话和授权机制。现有演示账号登录仍保留。

参考 [Twilio Verify](https://www.twilio.com/docs/verify/api) 和 [邮件集成](https://www.twilio.com/docs/verify/email)。
