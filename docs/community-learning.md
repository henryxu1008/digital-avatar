# 课程作品共享与可信来源

## 使用方式

服务端使用 CONTENT_PUBLICATION_DB 保存作品、学习快照、课程授权、互评及收藏。内容策略沿用 CONTENT_SAFETY_DB。使用 Node.js 22 或更新版本，配置 PLATFORM_ORIGIN 和 SKILL_SESSION_SECRET、SKILL_SESSION_ISSUER、SKILL_SESSION_AUDIENCE，并以 VITE_CONTENT_SAFETY_SERVER=true 构建前端。

管理端在「课程与班级」的班级更多操作中选择「同步课程共享授权」，逐课程核对学生及授课教师名单。服务端会检查 courses:manage 权限并记录版本。名单变更后需要重新同步。删除班级或课程前，请先撤销对应课程的服务端授权。当前没有自动教务同步。

学生在「我的作品」保存草稿后，可分别授权班级互评或申请公开。教师在「作品互评」安排同课程学生评价。授权撤销或学生移出课程后，服务端立即拒绝相应互评访问。公开审核与班级分享分别授权。社区收藏和互评记录保存在服务端。

## 可信来源

默认模式允许学生上传本人声明的学习快照。服务端绑定签名账号并保存快照，无法独立证明原始学习产物的生成过程或课程归属。该模式仅适用于演示与联调。

正式环境应接入可信学习产物服务并设置 CONTENT_REQUIRE_VERIFIED_SOURCES=true。可信服务通过服务端专用接口 POST /api/learning-source-registry 登记准确的产物内容。使用 Authorization: Bearer <LEARNING_SOURCE_REGISTRY_KEY>，密钥至少 32 字符，仅保存在服务端。接口拒绝带 Origin 的请求。通过 HTTPS 和网络访问控制限制调用方。

请求包含 ownerId、sourceId、kind、content、可选 courseId、enabled 和 expectedRevision。首次登记的 expectedRevision 为 0。响应包含来源摘要 id 和 revision。撤销时传入相同内容、enabled=false 和最新 revision。服务端会拒绝使用未登记或已撤销的快照，相关公开作品与班级互评随之停止访问。内容修改后需要登记新的内容版本。

此接口需要由可信产物生产服务调用。当前浏览器内的学习产物生成流程尚未接入可信生产服务，启用严格模式前需完成该集成。重新启用已撤销的同一来源会恢复符合其他条件的既有分享。

## 登录与运维

平台登录服务需签发现有技能网关使用的 HS256 会话，账号编号和角色需与界面一致。管理审核需要 content:review 权限，课程授权需要 courses:manage 权限。教师和学生使用各自的签名会话。页面可使用同源 skill_session Cookie，或临时输入服务端令牌进行联调。令牌不会写入浏览器持久存储。

当前演示登录仍在浏览器本地运行，不能签发可信服务端会话。部署前需接入真实登录和账号权限服务。请备份两套 SQLite 数据库，并保护服务端密钥。其他商品渠道需要单独接入内容安全和授权机制。
