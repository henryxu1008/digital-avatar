# 服务分享

资源广场仅展示已发布且符合公开条件的服务。管理员在师生商品审核中完成发布审核后，公开服务目录会同步至已配置的服务端。分享链接直接使用该目录，无需再次审核。服务下架时同步撤回链接。课程专属服务不进入公开分享目录。

使用 Node.js 22+ 的生产服务。配置 PLATFORM_ORIGIN、SKILL_SESSION_SECRET、SKILL_SESSION_ISSUER、SKILL_SESSION_AUDIENCE，并由可信身份服务签发同源 skill_session Cookie。浏览器演示登录无法签发服务端会话。同步账号须具有 products:manage、service:review、content:review 或 * 权限。

设置 SERVICE_SHARING_DB 为私有持久化 SQLite 文件绝对路径，设置 SERVICE_SHARING_ENCRYPTION_KEY 为至少 32 字符的随机密钥。密钥用于加密咨询信息，请与数据库分开保管并备份。生产服务须使用 HTTPS。

已有公开服务可在管理端打开资源广场管理时同步。同步失败会显示重试入口。作者可在咨询线索管理中查看分享访问和咨询数据。静态站点和本地开发服务器不提供该服务端接口。

服务端分享页面提供介绍与已开放的咨询。跨设备对话和积分结算仍需接入统一的服务执行与计费服务。
