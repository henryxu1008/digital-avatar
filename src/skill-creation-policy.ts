import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';

export type CreationPolicy={enabled:boolean;roles:('教师端'|'学生端')[];instructions:string;examples:string[];revision:number;updatedAt:string};
export const defaultCreationPolicy:CreationPolicy={
 enabled:true,roles:['教师端','学生端'],
 instructions:'你是技能配置助手。将用户需求整理成可供对话模型执行的技能草稿。指令应写清任务、输入、步骤、输出和信息不足时的处理。不要生成可执行代码、密钥或外部接口配置。',
 examples:[
 '根据课程知识点生成三道练习题，每题附参考答案和解析，难度适合大学一年级。',
 '把用户提供的课堂笔记整理为知识点、易错点和复习清单，信息不足时提示补充。',
 '根据用户提供的案例，分析背景、核心问题和可行方案，区分事实与推论。'
 ],revision:0,updatedAt:''
};
export const creationContract='创建可在多次对话中复用的指令技能，不执行代码、HTTP、MCP 或其他外部操作。instruction 应说明适用场景、任务处理方法、期望输出和信息不足时如何提示用户。将用户给出的单次任务提炼为可复用规则，保留明确要求。仅返回 JSON 对象，包含 name（80字以内）、description（500字以内）、instruction（4000字以内）。';
export function creationPolicy(s:Store):CreationPolicy{return s.skillCreationPolicy??defaultCreationPolicy}
export function creationAllowed(s:Store,id:string){
 const u=activeUser(s,id),p=creationPolicy(s);
 return !!u&&!!s.personal[id]&&p.enabled&&(u.role==='教师端'||u.role==='学生端')&&p.roles.includes(u.role);
}
export function creationPolicyIssue(p:CreationPolicy){
 if(typeof p.enabled!=='boolean'||!Array.isArray(p.roles)||p.roles.some(r=>!['教师端','学生端'].includes(r))||new Set(p.roles).size!==p.roles.length||(p.enabled&&!p.roles.length))return '启用时至少选择一个有效开放范围。';
 if(typeof p.instructions!=='string'||!p.instructions.trim()||p.instructions.length>4000)return '助手指令必填，最多 4000 字。';
 if(!Array.isArray(p.examples)||p.examples.length>6||p.examples.some(x=>typeof x!=='string'||!x.trim()||x.length>500))return '示例最多 6 条，每条 1 至 500 字。';
 return '';
}
export function saveCreationPolicy(s:Store,u:User,p:CreationPolicy):Store{
 if(!canManageAdminPage(s,u,'技能管理')||creationPolicyIssue(p)||p.revision!==creationPolicy(s).revision)return s;
 const next={...p,roles:[...p.roles],instructions:p.instructions.trim(),examples:p.examples.map(x=>x.trim()),revision:p.revision+1,updatedAt:new Date().toISOString()};
 return audit({...s,skillCreationPolicy:next},u,'更新技能创建助手配置 · 版本 '+next.revision);
}
export function creationSystemMessage(p:CreationPolicy=defaultCreationPolicy){return p.instructions+'\n'+creationContract}
export function creationPolicyMatches(s:Store,messages:{role:string;content:string}[]){
 return messages.length===2&&messages[0].role==='system'&&messages[0].content===creationSystemMessage(creationPolicy(s))&&messages[1].role==='user'&&!!messages[1].content.trim()&&messages[1].content.length<=4000;
}

