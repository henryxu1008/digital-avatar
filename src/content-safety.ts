import {matchSafety} from './safety-engine.mjs';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';

export const safetyScopes=['对话输入','对话输出','公开发布','社区评论'] as const;
export const safetyLevels=['低','中','高'] as const;
export type SafetyScope=typeof safetyScopes[number];
export type SafetyLevel=typeof safetyLevels[number];
export type SafetyRule={id:string;term:string;scope:SafetyScope;enabled:boolean;updatedAt:string;level?:SafetyLevel};
export type SafetyPolicies=Record<SafetyScope,{enabled:boolean;minLevel:SafetyLevel}>;
export type SafetySnapshot={version:number;time:string;actorId:string;action:string;rules:SafetyRule[];policies:SafetyPolicies};
export const normalizeTerm=(v:string)=>v.normalize('NFKC').toLocaleLowerCase().trim();
export function safetyPolicies(s:Store):SafetyPolicies {
 return s.safetyPolicies||Object.fromEntries(safetyScopes.map(scope=>[scope,{enabled:true,minLevel:'低'}])) as SafetyPolicies;
}
export const ruleLevel=(r:SafetyRule):SafetyLevel=>r.level||'高';
export function evaluateSafety(s:Store,text:string,scope:SafetyScope){
 return matchSafety(s.safetyRules||[],safetyPolicies(s),text,scope);
}
export function contentBlocked(s:Store,text:string,scope:SafetyScope){return evaluateSafety(s,text,scope).blocked}
const permitted=(s:Store,u:User)=>{const a=activeUser(s,u.id);return a&&canManageAdminPage(s,a,'敏感词与策略')?a:undefined};
export function safetyRulesFor(s:Store,u:User){return permitted(s,u)?s.safetyRules||[]:[]}
export function safetyHistory(s:Store):SafetySnapshot[]{
 return s.safetyHistory?.length?s.safetyHistory:[{version:1,time:'',actorId:'',action:'初始配置',rules:s.safetyRules||[],policies:safetyPolicies(s)}];
}
export const safetyVersion=(s:Store)=>safetyHistory(s)[0].version;
function record(s:Store,next:Store,u:User,action:string):Store{
 const history=safetyHistory(s);
 const snapshot:SafetySnapshot={version:history[0].version+1,time:new Date().toISOString(),actorId:u.id,action,
  rules:(next.safetyRules||[]).map(r=>({...r})),policies:structuredClone(safetyPolicies(next))};
 return audit({...next,safetyHistory:[snapshot,...history]},u,action);
}
export function saveSafetyRule(s:Store,u:User,input:{id?:string;term:string;scope:SafetyScope;enabled:boolean;level?:SafetyLevel;updatedAt?:string}):Store{
 const a=permitted(s,u),term=input.term.trim(),all=s.safetyRules||[],old=all.find(r=>r.id===input.id);
 if(!a||!old&&all.length>=5000||input.id&&!old||old&&input.updatedAt&&old.updatedAt!==input.updatedAt||!normalizeTerm(term)||term.length>100||/[\u0000-\u001f]/.test(term)||
 !safetyScopes.includes(input.scope)||input.level!==undefined&&!safetyLevels.includes(input.level)||
 all.some(r=>r.id!==input.id&&normalizeTerm(r.term)===normalizeTerm(term)&&r.scope===input.scope))return s;
 const level=input.level||old?.level||'高';
 if(old&&old.term===term&&old.scope===input.scope&&old.enabled===input.enabled&&ruleLevel(old)===level)return s;
 const row:SafetyRule={id:old?.id||crypto.randomUUID(),term,scope:input.scope,enabled:input.enabled,level,updatedAt:new Date().toISOString()};
 return record(s,{...s,safetyRules:old?all.map(r=>r.id===old.id?row:r):[row,...all]},a,(old?'更新':'新增')+'敏感词规则');
}
export function removeSafetyRule(s:Store,u:User,id:string):Store{
 const a=permitted(s,u);if(!a||!s.safetyRules?.some(r=>r.id===id))return s;
 return record(s,{...s,safetyRules:s.safetyRules.filter(r=>r.id!==id)},a,'删除敏感词规则');
}
export function saveSafetyPolicies(s:Store,u:User,p:SafetyPolicies,version:number):Store{
 const a=permitted(s,u);
 if(!a||version!==safetyVersion(s)||safetyScopes.some(k=>!p[k]||typeof p[k].enabled!=='boolean'||!safetyLevels.includes(p[k].minLevel))||
 JSON.stringify(p)===JSON.stringify(safetyPolicies(s)))return s;
 return record(s,{...s,safetyPolicies:structuredClone(p)},a,'更新场景审核策略');
}
export function restoreSafetyVersion(s:Store,u:User,version:number):Store{
 const a=permitted(s,u),snap=safetyHistory(s).find(h=>h.version===version);
 if(!a||!snap||version===safetyVersion(s))return s;
 return record(s,{...s,safetyRules:snap.rules.map(r=>({...r})),safetyPolicies:structuredClone(snap.policies)},a,'恢复至版本 '+version);
}
export function previewSafetyBatch(s:Store,text:string,scope:SafetyScope){
 const existing=new Set((s.safetyRules||[]).filter(r=>r.scope===scope).map(r=>normalizeTerm(r.term)));
 const seen=new Set<string>(),accepted:string[]=[],duplicates:string[]=[],invalid:number[]=[];
 const lines=text.split(/\r?\n/);
 lines.forEach((line,i)=>{
  const term=line.trim(),key=normalizeTerm(term);
  if(!term)return;
  if(!key||term.length>100||/[\u0000-\u001f]/.test(term)){invalid.push(i+1);return}
  if(existing.has(key)||seen.has(key)){duplicates.push(term);return}
  seen.add(key);accepted.push(term);
 });
 return {accepted,duplicates,invalid,tooMany:accepted.length>500||(s.safetyRules?.length||0)+accepted.length>5000};
}
export function addSafetyBatch(s:Store,u:User,text:string,scope:SafetyScope,level:SafetyLevel):Store{
 const a=permitted(s,u),p=previewSafetyBatch(s,text,scope);
 if(!a||!safetyScopes.includes(scope)||!safetyLevels.includes(level)||!p.accepted.length||p.invalid.length||p.tooMany)return s;
 const time=new Date().toISOString(),rows=p.accepted.map(term=>({id:crypto.randomUUID(),term,scope,level,enabled:true,updatedAt:time}));
 return record(s,{...s,safetyRules:[...rows,...(s.safetyRules||[])]},a,'批量新增敏感词规则');
}

export type SafetyVersionSummary=Pick<SafetySnapshot,'version'|'time'|'actorId'|'action'>&{ruleCount:number};
export function restoreSafetySnapshot(s:Store,u:User,snap:SafetySnapshot):Store{
 const a=permitted(s,u);
 if(!a||snap.version===safetyVersion(s)||!Number.isSafeInteger(snap.version)||snap.version<1)return s;
 return record(s,{...s,safetyRules:snap.rules.map(r=>({...r})),safetyPolicies:structuredClone(snap.policies)},a,'恢复至版本 '+snap.version);
}
