import type {SkillInput} from './student-skills.ts';
import {creationSystemMessage,skillTestSystemMessage} from './skill-creation-policy.ts';
import type {CreationPolicy} from './skill-creation-policy.ts';
import {makeSkillPackage,packageIssue,validPackagePath} from './skill-package.ts';

export type InstructionDraft={name:string;description:string;instruction:string;files?:{path:string;content:string}[]};
export function creationMessages(request:string,policy?:CreationPolicy){
 return [
  {role:'system' as const,content:creationSystemMessage(policy)},
  {role:'user' as const,content:request.trim()}
 ];
}
export function refinementMessages(draft:InstructionDraft,request:string,policy?:CreationPolicy){
 return creationMessages(JSON.stringify({task:'修改现有技能草稿',draft,request:request.trim()}),policy);
}
export function skillTestMessages(draft:InstructionDraft,input:string,policy?:CreationPolicy){
 return [{role:'system' as const,content:skillTestSystemMessage(policy)},
  {role:'user' as const,content:JSON.stringify({draft,input:input.trim()})}];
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
 if(v.files!==undefined){
  if(!Array.isArray(v.files)||v.files.length>8||v.files.some(f=>!f||typeof f.path!=='string'||!validPackagePath(f.path)||f.path==='SKILL.md'||typeof f.content!=='string')||JSON.stringify(v.files).length>6000)throw Error('辅助文件格式或大小无效。');
  const files=v.files as {path:string;content:string}[];
  const issue=packageIssue(makeSkillPackage(draft.name,draft.description,draft.instruction,files.map(f=>({...f,encoding:'utf8'}))));if(issue)throw Error(issue);
  if(files.length)return {...draft,files};
 }
 return draft;
}
export function instructionSkillInput(d:InstructionDraft):SkillInput{
 return {name:d.name,description:d.description,kind:'prompt',config:d.instruction,fields:[],outputSchema:'{"type":"object"}',avatarIds:[],enabled:true,...(d.files?.length?{skillPackage:makeSkillPackage(d.name,d.description,d.instruction,d.files.map(f=>({...f,encoding:'utf8'})))}:{})};
}
