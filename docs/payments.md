# 访客积分充值

访客在“我的账户”选择快捷套餐或输入自定义金额，再选择支付方式。支付宝跳转网页收银台，微信使用 Native 二维码。到账以服务端验签通知或验签查单结果为准。管理员通过“积分与账务 → 支付与充值”维护渠道开关、套餐、商户参数及订单。自定义充值可单独开关，并配置最低和最高金额、每元积分。金额支持两位小数，到账积分按兑换比例向下取整，由服务端计算。已有订单保留下单时的金额和积分。退款申请由管理员拒绝或转交财务处理。财务按原订单分别核对渠道回单、积分冲正与财务凭证。

## 演示与生产

开发模式及 GitHub Pages 静态预览使用本地模拟订单和积分，页面会标明模拟支付。生产构建默认访问同源 /api/payments。静态站点无法处理真实付款通知。

生产启用前需要可信校园身份服务签发 HS256 会话，角色为“访客端”或“管理端”，访客 sub 为 visitor:<账号编号>，管理员须有 payments:manage 权限。登记财务处理还须有 payments:finance 权限。沿用 SKILL_SESSION_SECRET、SKILL_SESSION_ISSUER、SKILL_SESSION_AUDIENCE 和安全的 HttpOnly Secure skill_session Cookie。浏览器内的演示登录无法签发该会话。页面会随请求提交 expectedOwner 与当前签发的账户比对。校园 OIDC 只接受已获授权的管理端访问支付管理，不能把本机访客编号映射为校园身份。

配置以下服务端变量

- PAYMENT_DB 为持久化 SQLite 文件的绝对路径。先创建父目录并设置服务账号权限，使用单个支付服务实例，备份数据库及 WAL。多实例部署需先实现共享配置刷新与分布式协调。
- PLATFORM_ORIGIN 和 PAYMENT_PUBLIC_ORIGIN 为同一个 HTTPS 站点根地址。
- PAYMENT_CONFIG_KEY 为独立随机 32 字节密钥的 Base64 编码。后台录入的商户参数使用 AES-256-GCM 加密保存。主密钥需单独保管并备份，丢失后无法解密。也可通过环境变量提供商户参数。
- SKILL_REDIS_URL 和 SKILL_REDIS_TOKEN 指向受保护的 Redis REST 服务，支持 EVAL。钱包使用 wallet:units:<sub>，10000 单位为 1 积分。
- 支付宝配置 PAY_ALIPAY_APP_ID、PAY_ALIPAY_SELLER_ID、PAY_ALIPAY_PRIVATE_KEY、PAY_ALIPAY_PUBLIC_KEY。使用已开通电脑网站支付的应用。
- 微信配置 PAY_WECHAT_APP_ID、PAY_WECHAT_MCH_ID、PAY_WECHAT_SERIAL、PAY_WECHAT_PRIVATE_KEY、PAY_WECHAT_PLATFORM_SERIAL、PAY_WECHAT_PLATFORM_KEY、PAY_WECHAT_API_V3_KEY。使用已开通 Native 支付的商户。API v3 密钥必须为 32 字节。
- PAYMENT_WALLET_READY 默认关闭。仅在可信登录、服务端计费与充值共用同一钱包、余额迁移和对账均完成后设置为 true。

支付通知分别送至 /api/payments/notify/alipay 和 /api/payments/notify/wechat。需公网 HTTPS 可达，反向代理须保留微信通知签名请求头和原始请求体。启用支付前用商户沙箱或小额真实订单验证回调、重复通知、金额不符、断网重试、余额及订单记录。不得把密钥放入 VITE_ 变量或提交到仓库。

## 未到账和中断恢复

订单按签发的账户与 requestId 去重。断网后使用「重试原订单」，从本设备保留的请求编号恢复。另一设备登录相同已核验账户后，可从订单记录查看和恢复。无法确定是否付款时先核对原单。支付通知丢失可由访客刷新到账状态或管理员核对支付，只有验签通过且原单号、渠道与金额匹配的结果才可进入待入账状态。

后台只回补已验签的待入账订单及财务已受理的积分冲正。回补以原单号和原始金额执行。Redis 保存永久凭证及正负流水，SQLite 已确认状态滞后时重新核验并回填。渠道退款及新的支付请求不参与自动重试。停写核账需要同一时点的 PAYMENT_DB、Redis 和已启用的 PostgreSQL 钱包日志，影子报告分列付款分、到账积分单位、人工核验退款分、冲正积分单位和财务记录数。每万单位等于一积分。

## 全额退款

1. 访客在已到账订单提交申请。具有 payments:manage 权限的管理员核实原因后拒绝或转交财务。
2. 同时具有 payments:finance 的财务人员在渠道独立办理和核验全额退款，再在原订单填入唯一渠道退款回单号和退款金额。系统只记录人工核验结果，不调用退款接口，不支持部分退款。
3. 财务确认原账户和积分数后点「确认积分冲正」。可用余额不足时保持待冲正并转人工，未释放的预留不得用于退款。响应丢失时核对原冲正结果，原单只扣回一次。现金退款已完成但积分尚未冲正的差额保留在报告中。
4. 冲正确认后单独登记唯一财务凭证。此前仅登记线下财务处理的历史订单留待人工核验，系统不会据此重复扣积分。禁止通过修改原充值分录、清除标记或重新支付来消除差异。

## 运维边界

微信使用扫码支付，支付宝使用网页支付。移动端同设备支付、自动退款和证书自动轮换尚未接入。访客可刷新到账状态，管理员可核对支付，服务端通过支付机构查单验签后核对订单和金额，并幂等入账。支付入口有效期为 30 分钟，过期仍可核对到账状态。支付回调失败后支付机构可重试。财务需定期与支付机构账单核对。管理员配置采用版本校验，避免覆盖其他管理员修改。当前访客聊天仍有浏览器本地计费逻辑，生产必须先接入服务端钱包扣费、统一流水和可信登录，才能开启 PAYMENT_WALLET_READY。

支付接口参考 [微信支付商户订单号查询](https://pay.wechatpay.cn/doc/v3/merchant/4013070356) 和 [支付宝交易查询](https://aipay.alipay.com/docs/subscribe/api-list/other-basic-interfaces/alipay-trade-query.html)。

运行 `node --experimental-strip-types --test tests/payments.test.mjs tests/payment-audit.test.mjs tests/payment-recovery.test.mjs` 核对签名、全量核账、断网、并发通知和退款闭环。恢复测试需 Docker，使用临时 PostgreSQL、Redis、SQLite 和本地模拟的渠道通知。运行 node --experimental-strip-types tests/payments-browser.mjs 验证演示流程。

运行 node --experimental-strip-types tests/payments-remote-browser.mjs 验证服务端模式下的模拟交互。
