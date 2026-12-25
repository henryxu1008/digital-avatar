# 公开作品与可信来源

## 使用方式

服务端使用 CONTENT_PUBLICATION_DB 保存公开作品、学习快照及收藏。内容策略沿用 CONTENT_SAFETY_DB。使用 Node.js 22 或更新版本，配置 PLATFORM_ORIGIN 和 SKILL_SESSION_SECRET、SKILL_SESSION_ISSUER、SKILL_SESSION_AUDIENCE，并以 VITE_CONTENT_SAFETY_SERVER=true 构建前端。

班级作品分享与互评已下线，不再同步课程名单或创建互评任务。

教师和学生均可在「社区与作品」中浏览公开作品，并从本人可用的学习笔记或学习产物创建作品、提交公开审核和管理作品。公开审核、收藏和评论由服务端保存。

## 可信来源

默认模式允许师生账号上传本人声明的学习快照。服务端绑定签名账号并保存快照，无法独立证明原始学习产物的生成过程或课程归属。该模式仅适用于演示与联调。

正式环境应接入可信学习产物服务并设置 CONTENT_REQUIRE_VERIFIED_SOURCES=true。可信服务通过服务端专用接口 POST /api/learning-source-registry 登记准确的产物内容。使用 Authorization: Bearer <LEARNING_SOURCE_REGISTRY_KEY>，密钥至少 32 字符，仅保存在服务端。接口拒绝带 Origin 的请求。通过 HTTPS 和网络访问控制限制调用方。

请求包含 ownerId、sourceId、kind、content、可选 courseId、enabled 和 expectedRevision。首次登记的 expectedRevision 为 0。响应包含来源摘要 id 和 revision。撤销时传入相同内容、enabled=false 和最新 revision。服务端会拒绝使用未登记或已撤销的快照，相关公开作品随之停止访问。内容修改后需要登记新的内容版本。

此接口需要由可信产物生产服务调用。当前浏览器内的学习产物生成流程尚未接入可信生产服务，启用严格模式前需完成该集成。重新启用已撤销的同一来源会恢复符合其他条件的既有公开作品。

## 登录与运维

平台登录服务需签发现有技能网关使用的 HS256 会话，账号编号和角色需与界面一致。管理审核需要 content:review 权限，教师和学生使用各自的签名会话。页面可使用同源 skill_session Cookie，或临时输入服务端令牌进行联调。令牌不会写入浏览器持久存储。

当前演示登录仍在浏览器本地运行，不能签发可信服务端会话。部署前需接入真实登录和账号权限服务。请备份两套 SQLite 数据库，并保护服务端密钥。其他商品渠道需要单独接入内容安全和授权机制。
