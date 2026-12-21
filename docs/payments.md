# 访客积分充值

访客在“我的账户”选择快捷套餐或输入自定义金额，再选择支付方式。支付宝跳转网页收银台，微信使用 Native 二维码。到账以服务端验签通知或验签查单结果为准。管理员通过“积分与账务 → 支付与充值”维护渠道开关、套餐、商户参数及订单。自定义充值可单独开关，并配置最低和最高金额、每元积分。金额支持两位小数，到账积分按兑换比例向下取整，由服务端计算。已有订单保留下单时的金额和积分。退款申请由管理员拒绝或转交财务处理。具有 payments:finance 权限的管理员可在外部退款和钱包核对完成后登记凭证。登记不会退回资金或冲正积分，财务须按实际渠道与账本流程处理。

## 演示与生产

开发模式及 GitHub Pages 静态预览使用本地模拟订单和积分，页面会标明模拟支付。生产构建默认访问同源 /api/payments。静态站点无法处理真实付款通知。

生产启用前需要可信校园身份服务签发 HS256 会话，角色为“访客端”或“管理端”，访客 sub 为 visitor:<账号编号>，管理员须有 payments:manage 权限。登记财务处理还须有 payments:finance 权限。沿用 SKILL_SESSION_SECRET、SKILL_SESSION_ISSUER、SKILL_SESSION_AUDIENCE 和安全的 HttpOnly Secure skill_session Cookie。浏览器内的演示登录无法签发该会话。

配置以下服务端变量

- PAYMENT_DB 为持久化 SQLite 文件的绝对路径。先创建父目录并设置服务账号权限，使用单个支付服务实例，备份数据库及 WAL。多实例部署需先实现共享配置刷新与分布式协调。
- PLATFORM_ORIGIN 和 PAYMENT_PUBLIC_ORIGIN 为同一个 HTTPS 站点根地址。
- PAYMENT_CONFIG_KEY 为独立随机 32 字节密钥的 Base64 编码。后台录入的商户参数使用 AES-256-GCM 加密保存。主密钥需单独保管并备份，丢失后无法解密。也可通过环境变量提供商户参数。
- SKILL_REDIS_URL 和 SKILL_REDIS_TOKEN 指向受保护的 Redis REST 服务，支持 EVAL。钱包使用 wallet:units:<sub>，10000 单位为 1 积分。
- 支付宝配置 PAY_ALIPAY_APP_ID、PAY_ALIPAY_SELLER_ID、PAY_ALIPAY_PRIVATE_KEY、PAY_ALIPAY_PUBLIC_KEY。使用已开通电脑网站支付的应用。
- 微信配置 PAY_WECHAT_APP_ID、PAY_WECHAT_MCH_ID、PAY_WECHAT_SERIAL、PAY_WECHAT_PRIVATE_KEY、PAY_WECHAT_PLATFORM_SERIAL、PAY_WECHAT_PLATFORM_KEY、PAY_WECHAT_API_V3_KEY。使用已开通 Native 支付的商户。API v3 密钥必须为 32 字节。
- PAYMENT_WALLET_READY 默认关闭。仅在可信登录、服务端计费与充值共用同一钱包、余额迁移和对账均完成后设置为 true。

支付通知分别送至 /api/payments/notify/alipay 和 /api/payments/notify/wechat。需公网 HTTPS 可达，反向代理须保留微信通知签名请求头和原始请求体。启用支付前用商户沙箱或小额真实订单验证回调、重复通知、金额不符、断网重试、余额及订单记录。不得把密钥放入 VITE_ 变量或提交到仓库。

## 运维边界

微信使用扫码支付，支付宝使用网页支付。移动端同设备支付、自动退款和证书自动轮换尚未接入。访客可刷新到账状态，管理员可核对支付，服务端通过支付机构查单验签后核对订单和金额，并幂等入账。支付入口有效期为 30 分钟，过期仍可核对到账状态。支付回调失败后支付机构可重试。财务需定期与支付机构账单核对。管理员配置采用版本校验，避免覆盖其他管理员修改。当前访客聊天仍有浏览器本地计费逻辑，生产必须先接入服务端钱包扣费、统一流水和可信登录，才能开启 PAYMENT_WALLET_READY。

支付接口参考 [微信支付商户订单号查询](https://pay.wechatpay.cn/doc/v3/merchant/4013070356) 和 [支付宝交易查询](https://aipay.alipay.com/docs/subscribe/api-list/other-basic-interfaces/alipay-trade-query.html)。

运行 node --test tests/payments.test.mjs 验证签名、权限、金额校验、幂等及退款申请。运行 node --experimental-strip-types tests/payments-browser.mjs 验证演示流程。

运行 node --experimental-strip-types tests/payments-remote-browser.mjs 验证服务端模式下的模拟交互。
