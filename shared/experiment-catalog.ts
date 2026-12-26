// Public course experiment seeds. Existing assignments keep their own snapshot.
export const officialExperiments=[
 {"id":"E01","title":"课程学习场景策略","references":"课程教材与学习问题","acceptance":"在同一教材中完成五种模式并核验对应策略。","guide":"准备同一教材和学习问题，分别选择课前预习、课堂答疑、课后复习、作业辅导、考前冲刺；记录每次输入、所选来源、输出及策略差异。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E02","title":"提示词与结构校验","references":"提示词测试题及输出结构","acceptance":"比较两组输入约束并检查结构化输出。","guide":"设计两组约束不同的提示词及预期字段；比较模型实际输出，记录结构校验结果及需要修正的字段。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E03","title":"资料入库事件链","references":"PDF、Word、PPT及MP4资料","acceptance":"上传资料，核对分块、索引与章节位置。","guide":"准备授权PDF、Word、PPT、MP4样例；记录上传与处理结果，检查分块、索引、章节定位。未接入解析服务时记录缺项。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E04","title":"QA 发布与版本更新","references":"教师QA样例与标签","acceptance":"新增、修改、删除QA并验证答疑引用更新。","guide":"新增带标签的QA，修改答案并检查版本记录，再停用或删除测试条目；核对实际答疑引用是否更新。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E05","title":"三栏笔记与来源引用","references":"四类文档及章节来源","acceptance":"在线预览四种文档并保存本人笔记。","guide":"选择四类授权文档，测试在线预览和章节选择；将对话成果保存为本人笔记，核对来源。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E06","title":"自测与学情事件","references":"题目与参考答案","acceptance":"在线作答并取得评分及错题记录。","guide":"在授权课程完成自测，提交正确及错误答案，检查评分、错题记录及知识点统计。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E07","title":"闪卡导图交互","references":"概念卡片与知识关系","acceptance":"执行翻卡、节点展开与导图缩放。","guide":"打开学习闪卡并翻面，展开思维导图节点，检查缩放和知识关系；记录实际可用交互。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E08","title":"章节资源批次恢复","references":"教材章节与资源模板","acceptance":"核对七类资源产物及章节来源。","guide":"按教材章节提交资源生成批次，核对七类产物与来源；在受控测试环境验证失败重试。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E09","title":"ASR 事件流","references":"本人授权录音样例","acceptance":"录音转写后编辑提问并检查结果。","guide":"使用本人授权录音进行转写，检查文本并编辑后提交提问，核对实际返回。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E10","title":"TTS 与授权音色","references":"授权音色样本与讲解脚本","acceptance":"使用授权样本绑定音色并生成播放音频。","guide":"使用授权音色样本和讲解脚本，记录绑定、生成、播放及撤销授权结果。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E11","title":"多模态输入路由","references":"脱敏图片与结构数据","acceptance":"输入图片与文件，校验结构化图表卡片。","guide":"准备脱敏图片与结构化样例文件，提交多模态输入，检查返回卡片及图表结构。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E12","title":"结构化人格创建","references":"人格字段及对比问题","acceptance":"核对主分身及人格字段隔离。","guide":"创建个人主分身，配置人格字段并用对比问题核对不同分身的独立性。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E13","title":"并行检索与 RRF","references":"固定语料与检索问题集","acceptance":"比较全文与向量排名，检查RRF融合。","guide":"对固定语料执行全文与向量检索，记录两路排名与RRF融合结果。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E14","title":"检索熔断及降级","references":"故障注入配置与测试问题","acceptance":"关闭一路检索，记录降级和主链路结果。","guide":"仅在隔离测试环境关闭一路检索，核对故障提示、降级结果和主链路运行。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E15","title":"记忆蒸馏与召回","references":"模拟记忆与授权开关","acceptance":"跨会话召回，编辑删除及关闭记忆后复验。","guide":"创建测试记忆，验证跨会话召回，编辑或删除后复验，再关闭记忆开关检查结果。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E16","title":"HTTP 与 MCP 入站","references":"模拟API与MCP工具","acceptance":"通过受控接口执行工具并核查限流日志。","guide":"在授权测试环境配置示例API与MCP工具，执行受控调用并记录限流、权限与返回。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E17","title":"四类沙盒执行回执","references":"示例脚本及隔离测试文件","acceptance":"四种后端逐一执行，核查用户隔离与产物归属。","guide":"使用示例脚本和隔离测试文件逐一验证四类沙盒后端，核查执行回执及产物归属。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E18","title":"多层委派与群聊","references":"小组议题与父级事实","acceptance":"完成三层委派与多用户群聊，核查上下文。","guide":"选定小组议题，记录三层委派及群聊过程，核查独立上下文和父级事实传递。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E19","title":"重复投递与断线恢复","references":"作业样例与学习记录","acceptance":"重复投递任务并中断SSE，验证任务接续与不重复计量。","guide":"在测试环境重复投递任务并中断SSE，核对接续结果、任务标识及计量记录。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},
 {"id":"E20","title":"运营订单与幂等对账","references":"模拟SKU订单及钱包","acceptance":"完成确认、履约、失败退款及账本核对。","guide":"仅使用模拟SKU订单及钱包，验证确认、履约、失败退款与账本核对，不进行真实支付。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true}
];
export const experimentCatalog=officialExperiments.map(row=>({...row,official:true,version:1,rewardPoints:0,teacherRewardPoints:0}));
