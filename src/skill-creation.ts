import type {SkillInput} from './student-skills.ts';

export const creationExamples=[
 '根据课程知识点生成三道练习题，每题附参考答案和解析，难度适合大学一年级。',
 '把用户提供的课堂笔记整理为知识点、易错点和复习清单，信息不足时提示补充。',
 '根据用户提供的案例，分析背景、核心问题和可行方案，区分事实与推论。'
];
export type InstructionDraft={name:string;description:string;instruction:string};
export function creationMessages(request:string){
 return [
  {role:'system' as const,content:'你是技能配置助手。将用户需求整理成可供对话模型执行的技能草稿。仅返回 JSON 对象，包含 name（80字以内）、description（500字以内）、instruction（4000字以内）。指令应写清任务、输入、步骤、输出和信息不足时的处理。不要生成可执行代码、密钥或外部接口配置。'},
  {role:'user' as const,content:request.trim()}
 ];
}
export function directInstructionDraft(raw:string):InstructionDraft{
 const instruction=raw.trim();
 if(!instruction||instruction.length>4000)throw Error('请填写不超过4000字的技能指令。');
 const first=instruction.split(/[，。！？\n]/)[0].trim();
 return {name:first.slice(0,24)||'自定义指令技能',description:instruction.slice(0,120),instruction};
}
export function parseInstructionDraft(raw:string):InstructionDraft{
 const text=raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
 let value:unknown;
 try{value=JSON.parse(text)}catch{throw Error('模型未返回有效的技能草稿，请重试或按原指令创建。')}
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('技能草稿格式无效。');
 const v=value as Record<string,unknown>;
 if(typeof v.name!=='string'||typeof v.description!=='string'||typeof v.instruction!=='string')throw Error('技能草稿缺少名称、用途或执行指令。');
 const draft={name:v.name.trim(),description:v.description.trim(),instruction:v.instruction.trim()};
 if(!draft.name||draft.name.length>80||!draft.description||draft.description.length>500||!draft.instruction||draft.instruction.length>4000)throw Error('技能草稿长度无效，请重试。');
 return draft;
}
export function instructionSkillInput(d:InstructionDraft):SkillInput{
 return {name:d.name,description:d.description,kind:'prompt',config:d.instruction,fields:[],outputSchema:'{"type":"object"}',avatarIds:[],enabled:true};
}
