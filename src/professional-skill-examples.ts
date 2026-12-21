export const professionalSkillExamples=[
 {name:'课程测评设计',description:'依据教学目标与知识层级设计题目和评分标准。',request:'创建可复用的「课程测评设计」技能。输入课程主题、教学目标、知识层级、题型和难度。先核对输入，再设计覆盖目标的题目，提供参考答案、解析和评分标准，并检查题目与目标的一致性。信息不足时询问用户。'},
 {name:'学术文献精读',description:'提取研究问题、方法与结论，标注证据来源。',request:'创建可复用的「学术文献精读」技能。输入文献正文或授权资料，提取研究问题、理论框架、研究方法、主要发现和局限。按章节或页码标注证据，区分作者结论与分析推论；缺少原文时提示补充，不编造引文。'},
 {name:'公共政策案例研判',description:'从政策目标、实施机制与效果开展结构化分析。',request:'创建可复用的「公共政策案例研判」技能。输入政策案例、背景资料与分析问题。梳理政策目标、利益相关者、实施机制及效果证据，比较可行方案并说明局限。区分已知事实与推论，资料不足时列出待核实事项。'}
] as const;

const legacyExamples=[
 '根据课程知识点生成三道练习题，每题附参考答案和解析，难度适合大学一年级。',
 '把用户提供的课堂笔记整理为知识点、易错点和复习清单，信息不足时提示补充。',
 '根据用户提供的案例，分析背景、核心问题和可行方案，区分事实与推论。'
];

export const exampleSkillDrafts=[
 {name:'课程测评设计',description:'依据教学目标与知识层级设计题目和评分标准。',instruction:'适用场景：根据课程教学目标设计测评。\n1. 核对课程主题、教学目标、知识层级、题型和难度。缺少必要信息时先询问。\n2. 按目标设计题目，标注知识点、题型和难度，提供参考答案与解析。\n3. 给出评分标准和分值，检查题目覆盖范围、答案正确性与分值一致性。',fields:['teaching_objectives','difficulty']},
 {name:'学术文献精读',description:'提取研究问题、方法与结论，标注证据来源。',instruction:'适用场景：精读用户提供的学术文献。\n1. 确认文献正文与分析范围，缺少原文时提示补充。\n2. 提取研究问题、理论框架、研究方法、主要发现与局限。\n3. 按章节或页码标注证据，区分作者结论与分析推论。无法核实的内容明确标注，不编造引文。',fields:['document_text']},
 {name:'公共政策案例研判',description:'从政策目标、实施机制与效果开展结构化分析。',instruction:'适用场景：分析用户提供的公共政策案例。\n1. 确认案例背景、分析问题和资料范围，列出已知事实。\n2. 梳理政策目标、利益相关者、实施机制与效果证据。\n3. 比较可行方案，说明依据、局限和待核实事项。区分事实与推论，资料不足时提示补充。',fields:['case_material','analysis_question']}
] as const;

export function skillExampleCards(configured?:string[]){
 if(!configured?.length)return [...professionalSkillExamples];
 return configured.map((request,i)=>professionalSkillExamples.find(x=>x.request===request)||
  (legacyExamples.includes(request)?professionalSkillExamples[legacyExamples.indexOf(request)]:
   {name:'自定义技能示例 '+(i+1),description:request,request}));
}
