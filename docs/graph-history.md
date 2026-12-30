# 单校图谱历史授权核查

[现场清单](pilot-onsite.md)中的 `history.json` 由本流程生成。只处理 031 已支持[图谱复核](studio-graph-publication.md)、032 尚未连续记录撤权的历史窗口。033 在原撤权表补充历史生效时间和关联旧版的成品编号。日常撤权继续由 032 按名单版本处理。

## 核查范围

在学校批准的维护窗口内，先保全受控备份和恢复点，核实学校、交付版本和 [033 迁移](../server/teaching/migrations/033_graph_history.sql)已安装。使用校方保存的历史名单、教材授权记录和教务工单逐项比对数据库留存资料。缺失资料、学校归属不明、撤权无法定位或审计有缺口时，停止准入并向资料保管人补证。当前名单和教材重新出现都不能证明过去持续授权。

校方保留原始资料，另制受控的 `source.json`。使用 UTF-8 普通文件，最大 1 MiB，不走符号链接，不放入交付包、现场证据目录或仓库。下例仅说明格式。六个范围字段取自现场站点计划的 `identity`，`deliveryId` 使用其 `id`，`issuer` 和 `ticket` 分别对应 `site.json` 的学校 `issuer` 和 `criteria.ticket`。名单版本用预演时学校数据库的当前值。

```json
{
  "schoolId": "sample",
  "binding": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "release": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "configVersion": "config-1",
  "target": "lab",
  "environment": "simulation",
  "deliveryId": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  "issuer": "urn:test",
  "ticket": "CHANGE-1",
  "rosterRevision": 9,
  "coverage": "reviewed",
  "sections": ["AI101-C01"],
  "history": [
    {
      "eventId": "123",
      "revision": 7,
      "withdrawals": [
        {"section": "AI101-C01", "kind": "teacher", "subject": "T001"},
        {"section": "AI101-C01", "kind": "material", "subject": "第一章.pdf"}
      ]
    },
    {"eventId": "127", "revision": 8, "withdrawals": []}
  ]
}
```

- `sections` 按数据库教学班外部编号列全 032 安装前有图谱提案、发布快照或图谱发布任务的教学班，包括已解绑班级。编号不能重复。
- 有上述记录时选 `reviewed`。按 `teaching.school_audit.event_id` 升序列出学校在 031 安装时起、032 安装前的全部 `roster.manual`、`roster.snapshot`、`roster.delta` 事件。事件号写成十进制字符串，版本与审计一致。只有查明确无相关撤权时才填空数组。只接受该班历史记录中已存在的提案教师编号或教材名称，教材撤回仅关联手工教务调整。生效时间取原始数据库审计时间。
- 新安装也要审批来源。仅当数据库核实上述三类历史记录全部为空，才可填 `"coverage":"empty","sections":[],"history":[]`，仍需完成下列三步并留下零条补录的核查审计。

## 预演、补录和复验

使用隔离的运维进程，只由受控环境注入 `PILOT_GRAPH_HISTORY_DATABASE_URL`，不携带服务、模型和其他数据库凭据。预演与复验使用有权读取校方绑定、迁移、教务审计、图谱和成品的独立只读连接。补录仅允许原撤权表所有者以自身身份登录。无需扩展任何线上岗位。

只读账号临时授予 `pilot` 和 `teaching` 的模式使用权与下表字段的读取权，不授予学生预警、回执、模型计费、绑定密钥或写入权限。图谱与成品 JSON 中可能含原文，账号仅供校方受控主机核验，核验完按现场流程收回。远程连接须启用 `sslmode=verify-full`。

| 表 | SELECT 列 |
| --- | --- |
| pilot.binding | school_id, issuer, origin, project_id |
| teaching.migrations | version, filename, digest, installed_at |
| teaching.migration_conversions | source_version, source_digest, target_version |
| teaching.schools | iss, revision |
| teaching.courses | course_id, iss, external_id |
| teaching.graph_proposals | id, course_id, created_at, author_id, data, base_revision |
| teaching.graph_versions | course_id, revision, created_at, restored_from |
| teaching.graph_publications | course_id, revision, data |
| teaching.graph_decisions | proposal_id, action, created_at |
| teaching.graph_revocations | course_id, kind, subject, revision, historical_at, stale_batches |
| teaching.studio_batches | created_at, course_id, iss, owner_id, owner_role, batch_key, task_id, data, materials |
| teaching.school_audit | event_id, revision, action, occurred_at, iss, ticket, actor, affected_count, changes |

1. 校方独立批准源文件原始字节的 SHA-256，使用小写 64 位十六进制值 `SOURCE_SHA`。从冻结版本根目录执行只读预演。

   ```sh
   node --experimental-strip-types deploy/pilot-graph-history.mjs preview site.json source.json "$SOURCE_SHA"
   ```

2. 复核人检查校方原始记录、站点、工单、名单版本、班级数和撤权数，核对下文的失效审批和待复核班级，独立批准 `requires-independent-review` 输出的 `planDigest` 为 `PLAN_SHA`。摘要校验能发现资料变化，真实性与完整性仍由校方核实。不得从预演直接自动串联补录。首次补录前名单或关联旧成品发生变化时重新预演、审批。

   ```sh
   node --experimental-strip-types deploy/pilot-graph-history.mjs apply site.json source.json "$SOURCE_SHA" "$PLAN_SHA"
   ```

3. 切回只读连接。以下示例要求受控的现场证据目录已建立，禁止覆盖旧报告。仅将成功的 `verified` 输出作为 `history.json`。学校和运维在 `field.json` 的 `historySource` 和 `historyPlan` 填入各自核实的两份批准摘要。

   ```sh
   set -C
   node --experimental-strip-types deploy/pilot-graph-history.mjs verify site.json source.json "$SOURCE_SHA" "$PLAN_SHA" > "$EVIDENCE/history.json"
   ```

复验报告须在安装检查之后生成，现场确认时不超过 24 小时，报告中的当前名单版本要与独立监控的 `roster_revision` 一致。正常名单更新后可用原获批文件和两份摘要重新复验，并同步刷新现场证据。命令失败时保留现场资料，排查后在新的受控目录重做。

补录后刷新既有审计外存和独立验证，确认外存已覆盖本次 `graph.history` 事件，再取监控报告。监控沿用学校审计进度和名单版本检查，不读取历史原件或图谱正文。独立监控、学校目录和 Web 进程均不得注入历史补录连接。

## 补录效力

教师在提案提交后、审批完成前被撤权，即使审批时已复职，该次审批也失效。预演和补录输出的 `invalidApprovals` 是失效审批次数，`awaitingReview` 是仍需新复核的教学班数。校方按教学班、原提案教师、提案时间、撤权时间和审批时间人工核对。审批已完成后才正常离任的记录继续有效。

补录后隔离失效版本、继承该版本的普通编辑和历史恢复、关联的发布成品。可保留版本号提交新提案，不能靠普通编辑或恢复旧版解除限制。任课教师从获准资料重新提案，由另一名有权任教的教师确认通过。仅提交待审稿不能解除阻断。所有受影响班级已有后续有效双人复核、当前版本不再继承失效审批后，使用原批准摘要复验。旧版本和成品仍受限。涉及结课或已解绑班级时，先由学校另行处理教学安排，核查命令不开放课程或恢复账号。

补录在名单写锁内重算计划，将撤权和 `graph.history` 审计一并提交。相同工单和摘要重试返回 `replayed=true`。已存在的历史撤权须被完整保留，变更需新工单与重新审批。补录不删除提案、版本、原始成品或计费记录，也不写入授权。历史教材撤权按发布版本追溯到双人复核的提案，旧版在撤权之后才生成的成品仍受限。经新提案复核后取得授权的新版独立判断，恢复旧版不会继承新版授权。遇到不确定的旧来源时保留限制，通过正常新提案复核恢复业务，不直接删除撤权记录。

每次改变发布版本、配置版本、交付标识、来源或计划摘要都要申请新工单并重新核查。已用于其他变更的工单在预演阶段即被拒绝。日常教务名单正常推进时，仍可持原来源与计划摘要复验。数据库恢复时保留 `teaching.graph_revocations` 原表所有者角色名，原审计中的操作者必须与其匹配。若校方正式批准更换所有者，请保留原审计记录，以新工单重新独立核查并记录新的审计事件。
