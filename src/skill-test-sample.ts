import type {Draft} from './skill-studio.ts';

// Representative input data for text skills. Saved examples always take precedence.
export function skillTestSample(d:Pick<Draft,'name'|'desc'|'instruction'|'sample'|'param'|'paramType'>):string{
 if(d.sample?.trim())return d.sample.trim().slice(0,2000);
 if(d.paramType==='number')return '75';
 if(d.paramType==='boolean')return 'true';
 const title=d.name+' '+d.param;
 const topic=title.trim()||d.desc;
 const text=topic+' '+d.desc;
 if(/文献|论文|学术精读|document_text|literature/i.test(text))return '文献节选（虚构测试材料）\n研究问题：课堂反馈频率是否影响学习成绩？\n方法：某课程将 60 名学生随机分为两组，分别每周和每月反馈，持续 8 周。\n结果：每周反馈组平均成绩为 82 分，每月反馈组为 78 分。\n局限：样本来自同一门课程，未报告成绩分布。';
 if(/测评|出题|练习|试题|考试|题目|assessment/i.test(text))return '课程：公共经济学，大学一年级。\n知识点：公共物品的非排他性和非竞争性，搭便车问题。\n教学目标：学生能区分公共物品与私人产品，并解释市场供给不足的原因。\n要求：设计 3 道题，包含单选、判断和简答，难度中等，附答案及评分标准。';
 if(/政策|案例研判|case_material|analysis_question/i.test(text))return '案例（虚构测试材料）：某市计划为偏远地区增设公交线路。现有居民出行平均耗时 55 分钟，试点线路开通后降至 42 分钟。年度运营支出预计增加 120 万元。\n分析问题：评估方案的目标、受益群体、实施成本及尚需核实的证据。';
 if(/笔记|复习|知识点|notes|整理课堂/i.test(text))return '课堂笔记：市场失灵包括外部性、公共物品供给不足等。负外部性使社会边际成本高于私人边际成本。污染税可以帮助内部化外部成本，但税率需要结合边际损害估计。\n易混点：外部性与公共物品的区别。';
 if(/翻译|translation/i.test(text))return 'The course introduces public goods and explains why markets may provide them in insufficient quantities. Please retain the distinction between non-rivalry and non-excludability.';
 if(/摘要|总结|概括|summary/i.test(text))return '会议记录：教学团队计划在下周完成第一章资料整理。张老师负责核对案例，陈老师负责整理练习题。周五前提交初稿。当前两份参考资料尚未取得使用授权，暂不公开。';
 return '测试材料（虚构）：某课程开展为期四周的案例讨论。第一周有 28 名学生参加，第二周增至 34 名。学生反馈案例贴近实际，但部分术语难以理解。教师计划补充术语说明，并在第四周收集反馈。\n请依据当前技能的执行要求处理上述材料，信息不足时说明需要补充的内容。';
}
