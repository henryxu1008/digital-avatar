import type {Store,User,Personal} from './identity.ts';
import {activeUser} from './identity.ts';
export type SkillKind='builtin'|'HTTPAPI'|'script'|'agent';
export type SkillField={name:string;type:'string'|'number'|'boolean';required:boolean};
export type StudentSkill={id:string;name:string;description:string;kind:SkillKind;fields:SkillField[];outputSchema:string;config:string;avatarIds:number[];enabled:boolean;updatedAt:string};
export type SkillInput=Omit<StudentSkill,'id'|'updatedAt'>&{id?:string};
const builtins:StudentSkill[]=[{id:'builtin-outline',name:'学习提纲整理',description:'结构化学习主题（本地样例）',kind:'builtin',fields:[{name:'topic',type:'string',required:true}],outputSchema:'{"type":"object"}',config:'平台内置样例',avatarIds:[],enabled:true,updatedAt:''}];
function own(s:Store,u:User){const a=activeUser(s,u.id);return a?.role==='学生端'?s.personal[a.id]:undefined}
export function skillsFor(s:Store,u:User):StudentSkill[]{const p=own(s,u);if(!p)return [];return [...builtins.map(b=>({...b,avatarIds:(p.skillBindings?.[b.id]||[]).filter(id=>p.avatars.some(a=>a.id===id))})),...(p.skills||[]).map(k=>({...k,avatarIds:k.avatarIds.filter(id=>p.avatars.some(a=>a.id===id))}))]}
// Both explicit child calls and enabled agent skills contribute to the same graph.
export function hasAvatarCallCycle(p:Personal):boolean{
 const valid=new Set(p.avatars.map(a=>a.id)),edges=new Map<number,number[]>();for(const a of p.avatars)edges.set(a.id,(a.childAgentIds||[]).filter(x=>valid.has(x)));
 for(const k of p.skills||[]){if(k.kind!=='agent'||!k.enabled||!valid.has(Number(k.config)))continue;for(const id of k.avatarIds)if(valid.has(id))edges.get(id)!.push(Number(k.config))}
 const visiting=new Set<number>(),done=new Set<number>();function visit(id:number):boolean{if(visiting.has(id))return true;if(done.has(id))return false;visiting.add(id);if((edges.get(id)||[]).some(visit))return true;visiting.delete(id);done.add(id);return false}
 return [...valid].some(visit);
}
export function saveSkill(s:Store,u:User,d:SkillInput):Store{
 const p=own(s,u),all=p?.skills||[],old=all.find(k=>k.id===d.id),name=d.name.trim(),description=d.description.trim(),config=d.config.trim();
 if(!p||d.id&&!old||!['HTTPAPI','script','agent'].includes(d.kind)||!name||name.length>80||description.length>500||!config||config.length>4000||!Array.isArray(d.fields)||d.fields.length>20||d.fields.some(f=>!/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/.test(f.name)||!['string','number','boolean'].includes(f.type))||new Set(d.fields.map(f=>f.name)).size!==d.fields.length||all.some(k=>k.id!==d.id&&k.name===name))return s;
 try{const schema=JSON.parse(d.outputSchema);if(!schema||typeof schema!=='object'||Array.isArray(schema)||schema.type!=='object')return s}catch{return s}
 if(d.kind==='agent'&&!p.avatars.some(a=>String(a.id)===config))return s;
 if(d.kind==='HTTPAPI'&&!/^(GET|POST|PUT|PATCH|DELETE)\s+\/[a-zA-Z0-9/_-]+$/.test(config))return s;
 const k:StudentSkill={id:old?.id||crypto.randomUUID(),name,description,kind:d.kind,fields:d.fields,outputSchema:d.outputSchema,config,avatarIds:(old?.avatarIds||[]).filter(id=>p.avatars.some(a=>a.id===id)),enabled:d.enabled,updatedAt:new Date().toISOString()};
 const next={...p,skills:old?all.map(x=>x.id===k.id?k:x):[k,...all]};if(k.kind==='agent'&&k.enabled&&hasAvatarCallCycle(next))return s;return {...s,personal:{...s.personal,[u.id]:next}};
}
export function bindSkill(s:Store,u:User,id:string,avatarId:number,attach:boolean):Store{
 const p=own(s,u),k=skillsFor(s,u).find(x=>x.id===id);if(!p||!k||!p.avatars.some(a=>a.id===avatarId)||attach&&!k.enabled||attach&&k.kind==='agent'&&(!p.avatars.some(a=>a.id===Number(k.config))||Number(k.config)===avatarId))return s;
 const ids=attach?[...new Set([...k.avatarIds,avatarId])]:k.avatarIds.filter(x=>x!==avatarId);
 if(k.kind==='builtin')return {...s,personal:{...s.personal,[u.id]:{...p,skillBindings:{...p.skillBindings,[id]:ids}}}};
 const next={...p,skills:(p.skills||[]).map(x=>x.id===id?{...x,avatarIds:ids}:x)};if(attach&&k.kind==='agent'&&hasAvatarCallCycle(next))return s;return {...s,personal:{...s.personal,[u.id]:next}};
}
export function removeSkill(s:Store,u:User,id:string):Store{const p=own(s,u);if(!p||!(p.skills||[]).some(x=>x.id===id))return s;return {...s,personal:{...s.personal,[u.id]:{...p,skills:(p.skills||[]).filter(x=>x.id!==id)}}}}
export function testSkillInput(s:Store,u:User,id:string,raw:string):{ok:boolean;message:string;result?:object}{
 const k=skillsFor(s,u).find(x=>x.id===id);if(!k||!k.enabled)return {ok:false,message:'技能不存在、未授权或已停用'};
 let data:Record<string,unknown>;try{data=JSON.parse(raw);if(!data||typeof data!=='object'||Array.isArray(data))throw Error()}catch{return {ok:false,message:'请输入有效的 JSON 对象'}}
 for(const f of k.fields){if(f.required&&!(f.name in data))return {ok:false,message:'缺少必填参数：'+f.name};if(f.name in data&&typeof data[f.name]!==f.type)return {ok:false,message:'参数类型错误：'+f.name}}
 if(k.kind==='agent'&&!own(s,u)?.avatars.some(a=>String(a.id)===k.config))return {ok:false,message:'目标分身已失效'};
 return {ok:true,message:'输入结构校验通过；未执行真实技能、脚本、网络或MCP调用',result:{mode:'schema-validation-only',skillId:k.id,validatedInput:data,executed:false}};
}
