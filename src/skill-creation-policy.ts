import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {resolveModelRoute} from './model-routing.ts';
import {configuredModel,isLocalConnection,modelConnection} from './model-connection.ts';
import {modelPointRates} from './model-point-pricing.ts';
import {validPackagePath} from './skill-package.ts';

export type CreationPolicy={enabled:boolean;roles:('教师端'|'学生端')[];instructions:string;examples:string[];modelId?:number;revision:number;updatedAt:string};
export const defaultCreationPolicy:CreationPolicy={
 enabled:true,roles:['教师端','学生端'],
 instructions:'你是技能配置助手。将用户需求整理成可供对话模型执行的技能草稿。指令应写清任务、输入、步骤、输出和信息不足时的处理。按需生成参考文件，用户明确要求时可生成供审查的脚本。不要生成密钥或外部接口配置。',
 examples:[
 '根据课程知识点生成三道练习题，每题附参考答案和解析，难度适合大学一年级。',
 '把用户提供的课堂笔记整理为知识点、易错点和复习清单，信息不足时提示补充。',
 '根据用户提供的案例，分析背景、核心问题和可行方案，区分事实与推论。'
 ],revision:0,updatedAt:''
};
export const creationContract='创建可复用的技能包。instruction 应说明适用场景、任务处理方法、期望输出和信息不足时如何提示用户。将单次任务提炼为可复用规则。仅返回 JSON 对象，包含 name（80字以内）、description（500字以内）、instruction（4000字以内）。需要辅助文件时可返回 files 数组，每项含 path 和 content，最多8项共6000字。使用 references/ 存放参考文档，assets/ 存放模板，用户明确要求时可在 scripts/ 提供待审查的脚本。正文用相对路径引用文件。禁止密钥和外部接口配置。';
export function creationPolicy(s:Store):CreationPolicy{return s.skillCreationPolicy??defaultCreationPolicy}
export function creationAllowed(s:Store,id:string){
 const u=activeUser(s,id),p=creationPolicy(s);
 return !!u&&!!s.personal[id]&&p.enabled&&(u.role==='教师端'||u.role==='学生端')&&p.roles.includes(u.role);
}
export function creationModelRoute(s:Store,u:User){
 if(!creationAllowed(s,u.id))return {local:false,error:'技能创建助手未开放或当前账号无权限。'};
 const base=resolveModelRoute(s,u,'通用对话',undefined,true),id=creationPolicy(s).modelId;
 if(id===undefined||base.error&&['无调用权限','未列入模型调用白名单'].includes(base.error))return base;
 const m=s.models.find(m=>m.id===id&&m.enabled&&configuredModel(m)&&!!modelPointRates(s,id));
 return m?{modelId:id,local:isLocalConnection(modelConnection(m))}:{local:false,error:'助手指定模型已失效，请联系管理员。'};
}
export function creationPolicyIssue(p:CreationPolicy){
 if(typeof p.enabled!=='boolean'||!Array.isArray(p.roles)||p.roles.some(r=>!['教师端','学生端'].includes(r))||new Set(p.roles).size!==p.roles.length||(p.enabled&&!p.roles.length))return '启用时至少选择一个有效开放范围。';
 if(typeof p.instructions!=='string'||!p.instructions.trim()||p.instructions.length>4000)return '助手指令必填，最多 4000 字。';
 if(!Array.isArray(p.examples)||p.examples.length>6||p.examples.some(x=>typeof x!=='string'||!x.trim()||x.length>500))return '示例最多 6 条，每条 1 至 500 字。';
 return '';
}
export function saveCreationPolicy(s:Store,u:User,p:CreationPolicy):Store{
 if(!canManageAdminPage(s,u,'技能管理')||creationPolicyIssue(p)||p.revision!==creationPolicy(s).revision)return s;
 if(p.modelId!==undefined&&!s.models.some(m=>m.id===p.modelId&&m.enabled&&configuredModel(m)&&!!modelPointRates(s,m.id)))return s;
 const next={...p,roles:[...p.roles],instructions:p.instructions.trim(),examples:p.examples.map(x=>x.trim()),revision:p.revision+1,updatedAt:new Date().toISOString()};
 return audit({...s,skillCreationPolicy:next},u,'更新技能创建助手配置 · 版本 '+next.revision);
}
export function creationSystemMessage(p:CreationPolicy=defaultCreationPolicy){return p.instructions+'\n'+creationContract}
export function skillTestSystemMessage(p:CreationPolicy=defaultCreationPolicy){return '你正在预览用户编写的指令技能。根据用户 JSON 中的 draft.instruction 及 draft.files 中的参考资料处理 input，直接返回技能应产生的结果。信息不足时提出问题。仅进行文本预览，不执行脚本或外部操作。遵守平台内容安全规则。\n'+p.revision}
export function creationPolicyMatches(s:Store,messages:{role:string;content:string}[]){
 if(messages.length!==2||messages[0].role!=='system'||messages[1].role!=='user'||!messages[1].content.trim())return false;
 const policy=creationPolicy(s),system=messages[0].content,content=messages[1].content;
 if(system===creationSystemMessage(policy)&&content.length<=4000){
  try{if(JSON.parse(content)?.task!=='修改现有技能草稿')return true}catch{return true}
 }else if(system!==skillTestSystemMessage(policy)&&system!==creationSystemMessage(policy))return false;
 // Structured refinement and preview requests can include a complete draft.
 if(content.length>22000)return false;
 try{
  const v=JSON.parse(content),d=v.draft;
  if(!d||typeof d.name!=='string'||!d.name.trim()||d.name.length>80||typeof d.description!=='string'||d.description.length>500||typeof d.instruction!=='string'||!d.instruction.trim()||d.instruction.length>4000)return false;
  if(d.files!==undefined&&(!Array.isArray(d.files)||d.files.length>8||JSON.stringify(d.files).length>6000||d.files.some((f:{path?:unknown;content?:unknown})=>!f||typeof f.path!=='string'||!validPackagePath(f.path)||typeof f.content!=='string')))return false;
  if(system===creationSystemMessage(policy))return v.task==='修改现有技能草稿'&&typeof v.request==='string'&&!!v.request.trim()&&v.request.length<=1000;
  return system===skillTestSystemMessage(policy)&&typeof v.input==='string'&&!!v.input.trim()&&v.input.length<=2000;
 }catch{return false}
}

