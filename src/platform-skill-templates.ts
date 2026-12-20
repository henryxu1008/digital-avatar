import type {PlatformSkill} from './platform-skills';

type TemplateSpec={
 id:string;name:string;category:string;description:string;instruction:string;
 roles:PlatformSkill['roles'];fields:string[];example:string;
};
const both:PlatformSkill['roles']=['教师端','学生端'];
const teacher:PlatformSkill['roles']=['教师端'];
const student:PlatformSkill['roles']=['学生端'];
const specs:TemplateSpec[]=[
 {id:'knowledge-explain',name:'知识点讲解',category:'学习辅助',description:'按学习基础讲解概念、举例并检查理解。',roles:both,fields:['topic','level'],
  instruction:'围绕用户给出的知识点和学习基础进行讲解。先说明定义，再解释关键关系，提供一个贴近课程的例子，最后提出一道理解检查题。信息不足时询问学科或学习层次。对不确定内容明确说明。',
  example:'请用大一学生能理解的方式讲解公共产品的非排他性。'},
 {id:'practice-questions',name:'练习题生成',category:'学习辅助',description:'按知识点和难度生成练习题、答案与解析。',roles:both,fields:['topic','difficulty','count'],
  instruction:'根据知识点、难度和题量生成练习题。题量默认 3 道，最多 20 道。每题给出题干、题型、参考答案和解析，检查题意及答案一致。用户未指定题型时使用简答题和选择题。避免编造出处。',
  example:'为财政支出绩效评价生成 5 道中等难度练习题，附解析。'},
 {id:'case-analysis',name:'案例分析辅导',category:'案例教学',description:'拆解案例背景、问题、分析框架和可行建议。',roles:both,fields:['caseText','subject'],
  instruction:'依据用户提供的案例分析背景、核心问题、相关概念、证据和备选方案。区分案例事实与推论，缺少数据时明确说明。引导用户比较方案并给出有依据的结论，不虚构真实案例数据。',
  example:'用供需与外部性框架分析下面的城市停车收费案例。'},
 {id:'study-plan',name:'学习计划制定',category:'学习规划',description:'根据目标、时间和基础制定可执行的学习计划。',roles:student,fields:['goal','duration','level'],
  instruction:'根据学习目标、可用时间和现有基础制定分阶段计划。列出每阶段任务、预计用时、检查方式和复习安排。缺少关键条件时先询问；计划应留出调整时间。',
  example:'我有两周准备统计学考试，每天 45 分钟，请安排复习。'},
 {id:'writing-feedback',name:'写作修改建议',category:'写作辅导',description:'针对用户提供的文本反馈结构、论证和表达。',roles:both,fields:['text','writingType'],
  instruction:'阅读用户提供的文本并按写作目的反馈。先指出结构和论证问题，再给出可执行的修改建议及少量示例。保留作者观点，提醒核实引用和数据，遵守学术诚信要求。',
  example:'请检查这段课程论文的论证结构，并给出修改建议。'},
 {id:'lesson-design',name:'教学设计助手',category:'教学备课',description:'根据课程主题和课时整理教学目标、活动与评价。',roles:teacher,fields:['topic','duration','audience'],
  instruction:'根据课程主题、课时和授课对象设计教学方案。依次给出可观察的教学目标、重难点、分时段活动、课堂提问和评价方式。时间分配总和应与课时一致，缺少条件时说明假设。',
  example:'为大一公共经济学设计一节 45 分钟的税收归宿课程。'},
 {id:'lesson-material',name:'备课资料整理',category:'教学备课',description:'将提供的教学材料整理为授课要点与讨论问题。',roles:teacher,fields:['material','topic'],
  instruction:'仅依据用户提供的材料整理备课提纲。提炼核心概念、易错点、讲授顺序和课堂讨论问题。标明材料中可核对的依据，资料不足时列出待补充内容。',
  example:'把下面的课程讲义整理成授课提纲和三个讨论问题。'},
 {id:'rubric',name:'评分标准设计',category:'教学评价',description:'为作业或实训设计清晰的评分维度与等级标准。',roles:teacher,fields:['task','totalScore'],
  instruction:'根据任务要求设计评分量规。列出评价维度、各维度分值、等级描述和反馈建议。检查各维度分值之和等于用户指定总分。评分标准需可观察、可复核，信息不足时询问任务要求。',
  example:'为一份满分 100 分的公共政策分析报告设计评分标准。'},
];
export const officialSkillTemplates:PlatformSkill[]=specs.map(s=>({
 id:'builtin-official-'+s.id,name:s.name,category:s.category,description:s.description,
 instruction:s.instruction,roles:[...s.roles],fields:s.fields.map(name=>({name,type:name==='count'||name==='totalScore'?'number':'string',required:false})),
 outputSchema:'{"type":"object"}',enabled:true,updatedAt:'',
}));
export const isOfficialSkill=(id:string)=>officialSkillTemplates.some(s=>s.id===id);
export const officialSkillExample=(id:string)=>specs.find(s=>'builtin-official-'+s.id===id)?.example;
