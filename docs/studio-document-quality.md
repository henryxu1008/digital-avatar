# Studio 导图与课件的课程实测

下文记录第六阶段的短讲义测试。完整目录、多册覆盖和跨章知识结构见[第七阶段长课程实测](studio-chapter-quality.md)。

2026-12-29 使用项目已有的 [Python 数据结构与排序](../tests/fixtures/studio-python.json) 和 [PostgreSQL 查询与事务](../tests/fixtures/studio-postgres.json) 课程讲义。每门课两份中文资料，共十二个原文段落，均保留参考文档链接。它们是项目为课程试点整理的讲义，不含学校账号、学生记录或在线班级数据。本次没有导入整学期课件。

模型为官方 OpenAI `gpt-5.4-mini-2026-03-17`，使用默认服务层。课程场景为课后复习、综合难度。生成经过真实网关、BullMQ Worker、隔离的 PostgreSQL 与 Redis、测试钱包、回执和跨设备找回。每份文档的验收脚本只允许一次上游请求。普通流程先做导图，再复用大纲生成课件。另测了不复用大纲的 Python 课件。

## 结果

| 样本 | 确认保存 | 观察和处置 |
| --- | --- | --- |
| baseline | 3/4 | PostgreSQL 把事务挂到聚合下，练习缺少答案。Python 用完 18 页仍没有总结，服务端拒绝保存 |
| review | 2/4 | 出现“出错前回滚”、错引保存点、跨文档拼接引文和单页六条要点 |
| grounded | 1/4 | 嵌套分支产生 25 和 21 个节点。另一次请求在发出前超过脚本大小限制 |
| bounded | 3/4 | 同一全局选项集允许跨主题选择答案，三个练习串页被拦截 |
| scoped | 4/4 | 答案受限后，自由编写的正文仍会把 COUNT 贴到 WHERE 页 |
| verified | 4/4 | 逐条核对发现开篇错引 KeyError、首尾目标不同和根页重复 |
| paired | 4/4 | 首尾以同一组问答关联。根节点有一次在第 80 字处截断，另一次句号结尾绕开了旧的重复检测 |
| solo | 1/1 | Python 独立生成一套带大纲的课件，无需先生成导图 |
| acceptance | 4/4 | Python 的 pop 误配“浅拷贝与排序”等标题，正文正确仍需复核 |
| titles | 2/2 | 在标题的字段说明中重复原文开头导致模型复制半句话。移除该提示，限制新标题长度 |
| concise | 4/4 | 两门课各 13 节点和 15 页。各 12 段讲义均有独立主题，课件完整复用大纲 |

共 39 个任务。38 次真实请求消耗 143,788 个 token，按项目内已有费率及实际缓存用量估算 0.235326 美元，非供应商账单。其中 6 次返回后被拒，估算 0.0532815 美元，测试钱包未扣费。另 1 次被脚本本地拦截。最后一组 4 次共 14,569 个 token，估算 0.01810425 美元。按问题迭代的样本不适合估算生产通过率。

最终复核覆盖左外连接产生的 4 行、连接后 WHERE 对空值行的影响、COUNT 的 4 与 6、AVG 的 70 分、事务与保存点层级，以及 Python 的 remove、pop、浅拷贝、两种排序、get 与 setdefault。最后一组 PostgreSQL 第 7 页被标为概念页，三条原句缺少最后的合计。随后统一修复了选满三条时的短段落处理，用同一模型响应重放得到含第 4 句的导出文件。找回旧成品不会自动改写历史回执。

## 生成与复核

- [后台队列](studio-batch.md)默认继续支持普通 V2。完成文档计量迁移并升级所有读者、网关和 Worker 后，才能为已确认支持严格 JSON Schema 的官方 OpenAI 课程模型设置 `STUDIO_DOCUMENT_SCHEMA_MODEL_IDS`。例如模型槽位 9 可设为 `9`。该选项与题卡结构化输出、独立复核分开，默认关闭。
- 复用 Zod 生成严格约束，使用内置 Intl.Segmenter 按句编号。2–15 段按段分配主题，多于 15 段时从中选择至多 15 段，根节点另计。服务端按原顺序取回原句。引用不完整、句子无法放入单页、候选句超过 150 条或结构定义过大时，在请求前沿用普通 V2。复用已有大纲生成导图也沿用原有路径。
- 模型负责标题、层级、选择要点、页型和问题。概念和例题使用原文中的句子，开篇问题与总结答案共享编号。每条依据跟随页面预览、导出与文字视图。公开快照只保留公开卡片和出处，不附加私有大纲或原始引文。
- 在生成记录展开教学质量初筛。使用已有的 dice-coefficient 和 n-gram 标记可能错位的关键词，另检查明显缺少问题或答案的练习。提示不参与计费。即使没有提示，也应检查标题范围、父子关系、条件与因果、问答是否恰好对应。最终 Python 的标题侧重列表和字典，集合仍有独立分支。该课件有首尾自测，未生成单独练习页。
- 本次仅验证上述两个短讲义案例和一个模型。长材料抽样、其他模型及真实课堂效果需要单独评估。浏览器检查包含桌面与手机布局、节点与出处、逐页字形边界和 PPTX 内部的可编辑文字、位置及图表，不代替桌面 PowerPoint 排版检查。

## 复现

默认回归只读[脱敏录制](../tests/fixtures/studio-documents.json)。已退役的协议保留成功的 V2 回执和失败样本，当前协议从原始模型响应重新解析。课程与目标按原请求摘要核对。集成测试还会模拟结算回包丢失、错误编号、重试和跨设备恢复。

```sh
npm run eval:studio
npm run eval:studio:documents:browser
node --experimental-strip-types --test tests/studio-document-queue.test.mjs
```

最后一条需要 Docker。浏览器回放使用本机 Chromium。复核指定验收目录并导出逐页 PNG、PPTX 与导图时，给浏览器脚本传入 `accepted.json` 和新输出目录。

真实调用单独启用，需先配置环境变量 `REVIEW_OPENAI_ENV`，其值为含有 `OPENAI_API_KEY` 的专用本地环境文件路径。以下命令分别发起至多 4 次和 1 次付费请求。目标目录的父目录须已存在。每次必须使用新目录，脚本不会覆盖既有记录。请将原始日志留在已忽略的 `local-data` 内。

```sh
npm run eval:studio:documents:live -- --live-openai local-data/check-documents python postgres
npm run eval:studio:documents:live -- --live-openai local-data/check-standalone --standalone python
npm run eval:studio:documents:browser -- local-data/check-documents/accepted.json local-data/check-documents/export
```
