# 页面地址与旧书签

地址栏使用适合收藏和分享的页面路径。浏览器历史由 [history](https://github.com/remix-run/history) 管理。页面标题可以翻译或调整，已发布的路径应保持稳定。

| 入口 | 示例 |
| --- | --- |
| 登录 | `/login/student`、`/login/teacher`、`/login/admin` |
| 学生 | `/student/studio`、`/student/courses`、`/student/artifacts` |
| 教师 | `/teacher/courses`、`/teacher/studio`、`/teacher/analytics` |
| 管理 | `/admin/models`、`/admin/model-routing`、`/admin/skills` |
| 访客 | `/visitor`、`/visitor/works`、`/visitor/chats`、`/visitor/records`、`/visitor/account` |
| 分身与服务 | `/avatar/T001/18`、`/service/service%3Aplatform%3A42` |
| 跨设备教学 | `/teaching`、`/teaching/courses/42/assignments`、`/teaching/courses/42/experiments` |

## 访问与恢复

- [菜单路径表](../src/semantic-paths.ts)覆盖三种角色。未登录时，页面先显示对应角色的登录表单。使用有权访问的账号登录后回到目标页。已登录用户访问其他角色或未授权管理页面仍受原有权限检查。
- [地址解析](../src/app-routes.ts)识别 `/#/学生端/AI学习工作台`、`/index.html#/学生端/AI学习工作台` 以及原有百分号编码、旧菜单别名和公开分享链接。使用替换历史记录的方式转为新地址，后退时无需再次通过旧地址。授权分身链接仍把票据放在 `#ticket=` 后，避免把票据写入请求路径。分享授权仍须核对访问人、有效期和撤销状态。
- 复制地址或刷新可以恢复页面。地址不包含未发送草稿、弹窗状态或某个学生的筛选条件。Studio 的生成记录和答题进度仍按原数据存储方式恢复，分享页面地址不会转移个人记录。
- [跨设备教学](../src/remote-teaching/routes.ts)支持旧入口 `/?teaching=remote` 和配置 `VITE_TEACHING_MODE=remote`。服务端确认账号和名册后才选择课程与功能。课程失效或功能不可用时回到可访问的教学首页。刷新不在地址中保留单份作业或实验详情。

## 部署

自托管服务默认部署在域名根目录。用 `npm run build` 构建后启动 [Node 服务](../server/production.mjs)。如有反向代理，请把页面路径交给该服务处理。API、脚本和样式请求应保留自己的状态码。把所有 404 改成 HTML 会掩盖资源丢失，造成浏览器加载失败。

静态部署到子目录时，在构建时声明完整前缀。例如仓库站点使用 `npm run build -- --base=/digital-avatar/`，页面地址为 `/digital-avatar/student/studio`。GitHub Pages 工作流按仓库名设置前缀，并在构建后运行 `node --experimental-strip-types deploy/pages-entrypoints.mjs`。该命令为固定页面写入入口文档。分身、服务和课程的动态路径由 `404.html` 启动应用，因此静态主机首次请求这些链接会返回 HTTP 404。需要动态路径也返回 HTTP 200 时，使用自托管服务或支持重写规则的主机。

## 回归检查

```sh
node --experimental-strip-types --test tests/app-routes.test.mjs tests/semantic-server.test.mjs tests/remote-routes.test.mjs
node --experimental-strip-types tests/semantic-navigation-browser.mjs
node --experimental-strip-types tests/remote-routes-browser.mjs
```

浏览器测试使用 Playwright 的 Chromium。最后一项依赖 Docker 提供隔离 PostgreSQL。新增菜单时请补充路径映射，并保留旧菜单别名。新入口需要同步确认自托管路由和 Pages 入口生成规则。
