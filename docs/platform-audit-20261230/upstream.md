# 上游页面、变更与分支差异

> 这是改造前的审计基线。当前状态和未开放的操作见 [P0 实施与回归记录](p0-implementation.md)。旧入口代码及原始行号可在本地版本 `f449118` 核对。

[总计划](README.md) · [原页面清单](pages.md) · [上游业务问题及样本](logic.md)

## 两个版本分别用来核对什么

- 页面与操作取 [zhonghaizhong/digital-avatar 的 main](https://github.com/zhonghaizhong/digital-avatar/tree/7e67483ec04e4f8bcfc093b6c3c51621066c196a)，本次固定到 `7e67483ec04e4f8bcfc093b6c3c51621066c196a`。`origin` 指向个人分支仓库，不用作上游页面基准。
- 后台、已有请求代码和部署开关取 `work/unified-backend-p01-20261230` 的 `8c72637`。后续 `a2ff4b0` 仅改审计文档。两边共同祖先 `3fb5876`。上游独有 6 个提交，相对共同祖先累计改动 127 个文件，其中 src 109、server 1、shared 2、tests 15。此数字只描述上游增量。
- [上游导航](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/navigation.ts#L50)与[统一分支导航](../../src/navigation.ts#L50)内容相同，应用启动、数据来源和页面渲染不同。仅比较菜单名或引用图无法认定已经对接。

## 原入口在哪里被改变

| 上游现有入口 | 统一分支实际行为 | 需要保留的行为和后台边界 |
|---|---|---|
| [启动](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/index.html#L1)、[本地初始化](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L201)、[原角色登录](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L330)、[路由](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/navigation.ts#L65) | [启动分流](../../archive/pre-upstream-pages/src/bootstrap.tsx#L9)只有 demo 默认进入 main，remote 和 campus 使用独立应用。学校登录会影响[模式选择](../../src/teaching-mode.ts#L5) | 在建立原页数据源之前确认学校会话、授权域和账号。正式环境不读演示身份或把整份 Store 同步上云。保留原角色入口、深链、浏览器前进后退 |
| [课程服务](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L782)、[我的课程](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L783) | 开启市场时，课程服务（`f449118:src/main.tsx#L855`）、[首页提问](../../src/main.tsx#L996)、[课程卡](../../src/main.tsx#L1041)可转向通用商品选择 | 原对话需要带课程、班级、服务版本、原提问和返回位置。课程服务撤下时按原错误反馈返回，不自动选择另一商品 |
| [资源广场](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L806)、[商品管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L817)、[技能商品](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L824)、[服务结算](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L820) | marketTab（`f449118:src/main.tsx#L814`） 把四类操作分别转为 catalog、reviews、mine、earnings，渲染分支（`f449118:src/main.tsx#L904`）替换原组件 | 沿用 [MarketDirectory](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-directory.tsx#L69) 的分类和来源、[原商品管理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/resource-product-management.tsx#L23) 的官方及师生商品管理，原结算读取真实计提和审批 |
| [经营与线索](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L813)、[反馈和支持](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L844)、[申诉与受理](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L857)、[版本公告](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L860) | 八个名称（`f449118:src/main.tsx#L815`）汇入同一 ops 入口，含经营周报这一派生名称 | 从各自现有动作调用市场运营服务，保留原对象、筛选、权限及详情定位。非市场工单不得冒用商品号 |
| [访客、服务分享和公开分身](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L336) | [独立市场分流](../../src/service-market-route.ts#L8)会拦截访客和版本链接，旧快照链接可被判为过期 | 复用 [VisitorWorkspace](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/market-workspace.tsx#L449)、原分享与公开分身组件。新版本凭据按服务端校验，未知版本不能恢复调用权。公开作品按原只读投影查询 |
| [管理端角色菜单](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L840) | [本地独立市场管理](../../archive/pre-upstream-pages/market-admin/main.tsx#L4)只覆盖部分运营职能 | 不把独立后台计为上游审核、权限、财务、运维已接通。复用其下层 API，原来隐藏或仅开发的入口继续保持原条件 |

## 上游六次变更对后端的要求

| 提交 | 上游已有的行为 | 本分支对接要点 |
|---|---|---|
| [#131](https://github.com/zhonghaizhong/digital-avatar/pull/131) `0e599e1` | [教学结构](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/shared/teaching-format.mjs#L145)、[发布教学笔记](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/teacher-teaching-workspace.tsx#L486)、[选择自测题](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/main.tsx#L469) | 核查与生成分开，保留三条带答案的引导问题和来源未核实标记。发布、撤回、进度及自测按具体班级和题目版本回读。不能直接用[本地旧结构](../../shared/teaching-format.mjs#L114)覆盖 |
| [#132](https://github.com/zhonghaizhong/digital-avatar/pull/132) `95417aa` | [多班分析](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/teacher-study-analysis.tsx#L13)与[多题型分批生成](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/teacher-teaching-workspace.tsx#L599) | 课程组内逐班校权。按题型分开保留结果和错误，补做失败项不重跑已完成或已计费项 |
| [#133](https://github.com/zhonghaizhong/digital-avatar/pull/133) `368ce51` | [多选题输出约定](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/student-quiz-ai.ts#L19) | 网关与客户端共用整数索引约定，单选与多选分别校验 |
| [#134](https://github.com/zhonghaizhong/digital-avatar/pull/134) `48b8946` | [模型答案修正](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/server/skill-gateway.mjs#L512)与[客户端复验](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/student-quiz-ai.ts#L125) | 统一错误处理和修正次数，保留同一用户任务下的用量明细，防止客户端与服务端重复修正或改错有效答案 |
| [#135](https://github.com/zhonghaizhong/digital-avatar/pull/135) `a0af3ab` | [场景路由批量分配、试调](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/model-routing-panel.tsx#L99)及教学界面调整 | [保存](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/model-routing-panel.tsx#L114)仍经 setStore。原操作要发布到服务端，模型可用目录、场景策略、费率和实际执行结果要能按版本核对 |
| [#136](https://github.com/zhonghaizhong/digital-avatar/pull/136) `7e67483` | [小组智能体检索](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/src/room-composer.tsx#L46)拆开当前问题与至多 30 条历史讨论 | 本地 [ServiceRetrieval](../../src/service-retrieval.ts#L11)已有异步检索和快照参数。保留完整输入用于上下文及快照校验，单独传本轮查询给检索，覆盖不触发异步读取的分支。禁止直接覆盖参数或在群聊开放私人挂载 |

## 每次对接如何复核

先用 `git fetch --no-tags upstream main` 获取引用，记下 `git rev-parse upstream/main`。本次范围可用 `git diff --name-only 3fb5876 7e67483` 和 `git diff 7e67483 8c72637 -- src/navigation.ts` 复核。固定提交的原页面使用 `git show 7e67483:src/main.tsx` 查看。上游后续改动按页面补差异，不整包覆盖统一分支的服务和权限。

后续以原有浏览器断言为起点，包含[教学工作台](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/tests/teacher-teaching-workspace-browser.mjs)、[学情](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/tests/teacher-study-analysis-browser.mjs)、[学生自测](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/tests/student-quiz-ai-browser.mjs)、[模型路由](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/tests/routing-tabs-browser.mjs)和[小组知识检索](https://github.com/zhonghaizhong/digital-avatar/blob/7e67483ec04e4f8bcfc093b6c3c51621066c196a/tests/product-knowledge.test.mjs#L84)。新增回归应从同一原入口完成操作、检查后端回执并在另一设备回读。只在本地独立应用成功的测试不计入原页面验收。
