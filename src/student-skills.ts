import {productReference} from './directory-state.ts';
import {isPersonalUser} from './personal-access.ts';
import {personalSkillCategories} from './personal-skill-categories.ts';
import type {Store,User,Personal} from './identity.ts';
import {activeUser} from './identity.ts';
import {builtinSkillsFor,platformSkills} from './platform-skills.ts';
import {freezeLegacySkill,freezeDeletedProductSkill} from './product-skill-snapshot.ts';
import {makeSkillPackage,packageIssue,syncSkillMain,versionPackage} from './skill-package.ts';
import type {SkillPackage} from './skill-package.ts';
export type SkillKind='builtin'|'prompt'|'HTTPAPI'|'script'|'agent';
export const skillBackends=['Python','JavaScript','Node.js','无头浏览器'] as const;
export type SkillBackend=typeof skillBackends[number];
export type SkillField={name:string;type:'string'|'number'|'boolean';required:boolean};
export type StudentSkill={id:string;name:string;description:string;category?:string;kind:SkillKind;fields:SkillField[];outputSchema:string;config:string;backend?:SkillBackend;skillPackage?:SkillPackage;avatarIds:number[];enabled:boolean;updatedAt:string};
export type SkillInput=Omit<StudentSkill,'id'|'updatedAt'>&{id?:string};
function own(s:Store,u:User){const a=activeUser(s,u.id);return isPersonalUser(a)?s.personal[a.id]:undefined}
export function skillsFor(s:Store,u:User):StudentSkill[]{const p=own(s,u);if(!p)return [];return [...builtinSkillsFor(s,u),...(p.skills||[]).map(k=>({...k,avatarIds:k.avatarIds.filter(id=>p.avatars.some(a=>a.id===id))}))]}
// Both explicit child calls and enabled agent skills contribute to the same graph.
export function hasAvatarCallCycle(p:Personal):boolean{
 const valid=new Set(p.avatars.map(a=>a.id)),edges=new Map<number,number[]>();for(const a of p.avatars)edges.set(a.id,(a.childAgentIds||[]).filter(x=>valid.has(x)));
 for(const k of p.skills||[]){if(k.kind!=='agent'||!k.enabled||!valid.has(Number(k.config)))continue;for(const id of k.avatarIds)if(valid.has(id))edges.get(id)!.push(Number(k.config))}
 const visiting=new Set<number>(),done=new Set<number>();function visit(id:number):boolean{if(visiting.has(id))return true;if(done.has(id))return false;visiting.add(id);if((edges.get(id)||[]).some(visit))return true;visiting.delete(id);done.add(id);return false}
 return [...valid].some(visit);
}
export function skillConfigError(s:Store,u:User,d:SkillInput):string{
 const p=own(s,u),all=p?.skills||[],old=all.find(k=>k.id===d.id),name=d.name.trim(),config=d.config.trim();
 if(!p||d.id&&!old||!['prompt','HTTPAPI','script','agent'].includes(d.kind))return '无权创建或修改此技能';
 if(d.category&&!personalSkillCategories(s,u).includes(d.category))return '请选择本人维护的技能分类';
 if(old&&old.kind!==d.kind&&(old.avatarIds.some(id=>p.avatars.some(a=>a.id===id))||productReference(s,'skill',u.id,old.id)||p.trainingProducts?.some(x=>x.skillId===old.id)))return '该技能已被分身或智能服务引用，请先解除关联，再修改技能类型';
 if(!name||name.length>80)return '请输入1至80字的技能名称';
 if(d.description.trim().length>500)return '技能用途不能超过500字';
 if(all.some(k=>k.id!==d.id&&k.name===name)||platformSkills(s).some(k=>k.name===name))return '技能名称已存在，请更换名称';
 if(!config||config.length>4000)return '请完善执行配置，长度不能超过4000字';
 if(d.skillPackage){const issue=packageIssue(d.skillPackage);if(issue)return issue;if(d.kind!=='prompt')return '仅指令技能支持技能包'}
 if(!Array.isArray(d.fields)||d.fields.length>20)return '输入参数最多20项';
 if(d.fields.some(f=>!/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/.test(f.name)||['__proto__','constructor','prototype'].includes(f.name)||!['string','number','boolean'].includes(f.type)||typeof f.required!=='boolean'))return '参数名必须为1至40位英文、数字或下划线且不能以数字开头，请检查参数类型';
 if(new Set(d.fields.map(f=>f.name)).size!==d.fields.length)return '输入参数名称不能重复';
 try{const schema=JSON.parse(d.outputSchema);if(!schema||typeof schema!=='object'||Array.isArray(schema)||schema.type!=='object')return '输出结构必须为 type 为 object 的 JSON Schema'}catch{return '输出结构不是有效的 JSON'};
 if(d.kind==='script'&&d.backend!==undefined&&!skillBackends.includes(d.backend))return '请选择受支持的脚本执行环境';
 if(d.kind==='agent'&&!p.avatars.some(a=>String(a.id)===config))return '请选择有效的本人分身';
 if(d.kind==='HTTPAPI'&&!/^(GET|POST|PUT|PATCH|DELETE) +\/(?!\/)[a-zA-Z0-9/_-]+$/.test(config))return '请输入授权实验相对路径，例如 /demo/course-materials';
 return '';
}
export function saveSkill(s:Store,u:User,d:SkillInput):Store{
 const p=own(s,u);if(!p||skillConfigError(s,u,d))return s;
 const all=p.skills||[],old=all.find(k=>k.id===d.id),name=d.name.trim(),description=d.description.trim(),config=d.config.trim();
 const rawPackage=d.kind==='prompt'?(d.skillPackage||old?.skillPackage||makeSkillPackage(name,description,config)):undefined;
 const previous=old?.kind==='prompt'?(old.skillPackage||makeSkillPackage(old.name,old.description,old.config)):undefined;
 const skillPackage=rawPackage?versionPackage(syncSkillMain(rawPackage,description,config),previous):undefined;
 if(skillPackage&&packageIssue(skillPackage))return s;
 const k:StudentSkill={id:old?.id||crypto.randomUUID(),name,description,category:d.category||undefined,kind:d.kind,fields:d.fields,outputSchema:d.outputSchema,config,...(skillPackage?{skillPackage}:{}),...(d.kind==='script'?{backend:d.backend||old?.backend||'Python'}:{}),avatarIds:(old?.avatarIds||[]).filter(id=>p.avatars.some(a=>a.id===id)),enabled:d.enabled,updatedAt:new Date().toISOString()};
 const base=old?freezeLegacySkill(s,old,u.id):s;
 const next={...base.personal[u.id],skills:old?all.map(x=>x.id===k.id?k:x):[k,...all]};if(k.kind==='agent'&&k.enabled&&hasAvatarCallCycle(next))return s;return {...base,personal:{...base.personal,[u.id]:next}};
}
export function bindSkill(s:Store,u:User,id:string,avatarId:number,attach:boolean):Store{
 if(!attach&&skillUnbindBlock(s,u,id,avatarId))return s;
 const p=own(s,u),k=skillsFor(s,u).find(x=>x.id===id);if(!p||!k||!p.avatars.some(a=>a.id===avatarId)||attach&&!k.enabled||attach&&k.kind==='agent'&&(!p.avatars.some(a=>a.id===Number(k.config))||Number(k.config)===avatarId))return s;
 const ids=attach?[...new Set([...k.avatarIds,avatarId])]:k.avatarIds.filter(x=>x!==avatarId);
 if(k.kind==='builtin')return {...s,personal:{...s.personal,[u.id]:{...p,skillBindings:{...p.skillBindings,[id]:ids}}}};
 const next={...p,skills:(p.skills||[]).map(x=>x.id===id?{...x,avatarIds:ids}:x)};if(attach&&k.kind==='agent'&&hasAvatarCallCycle(next))return s;return {...s,personal:{...s.personal,[u.id]:next}};
}
export function skillUnbindBlock(s:Store,u:User,id:string,avatarId:number):string{
 return productReference(s,'binding',u.id,id,avatarId)||own(s,u)?.trainingProducts?.some(x=>x.skillId===id&&x.avatarId===avatarId&&['待审核','已发布'].includes(x.status))
  ?'关联服务正在审核或已发布，请先撤回或下架服务。':'';
}
export function skillDeletionBlock(s:Store,u:User,id:string):string{const p=own(s,u),k=p?.skills?.find(x=>x.id===id);if(!p||!k)return '仅可删除本人创建的技能';if(productReference(s,'active-skill',u.id,id)||p.trainingProducts?.some(x=>x.skillId===id&&['待审核','已发布'].includes(x.status)))return '技能关联的服务正在审核或已发布，请先在运营实训中撤回或下架服务。';return ''}
export function removeSkill(s:Store,u:User,id:string):Store{const p=own(s,u),k=p?.skills?.find(x=>x.id===id);if(!p||!k||skillDeletionBlock(s,u,id))return s;const base=freezeDeletedProductSkill(s,k,u.id);return {...base,personal:{...base.personal,[u.id]:{...base.personal[u.id],skills:(p.skills||[]).filter(x=>x.id!==id)}}}}
export function skillAvailability(s:Store,u:User,k:StudentSkill):'已启用'|'已停用'|'目标失效'{
 if(k.kind==='agent'&&!own(s,u)?.avatars.some(a=>String(a.id)===k.config))return '目标失效';
 return k.enabled?'已启用':'已停用';
}
export function testSkillInput(s:Store,u:User,id:string,raw:string):{ok:boolean;message:string;result?:object}{
 const k=skillsFor(s,u).find(x=>x.id===id);if(!k)return {ok:false,message:'技能不存在或未授权'};if(skillAvailability(s,u,k)==='目标失效')return {ok:false,message:'目标分身已失效，请重新配置'};if(!k.enabled)return {ok:false,message:'技能已停用'};
 if(raw.length>20000)return {ok:false,message:'测试输入不能超过20000字符'};
 let data:Record<string,unknown>;try{data=JSON.parse(raw);if(!data||typeof data!=='object'||Array.isArray(data))throw Error()}catch{return {ok:false,message:'请输入有效的 JSON 对象'}}
 if(Object.keys(data).some(key=>!k.fields.some(f=>f.name===key)))return {ok:false,message:'存在未定义的输入参数，请按输入要求填写'};
 for(const f of k.fields){if(f.required&&(!Object.hasOwn(data,f.name)||typeof data[f.name]==='string'&&!String(data[f.name]).trim()))return {ok:false,message:'缺少必填参数：'+f.name};if(Object.hasOwn(data,f.name)&&(typeof data[f.name]!==f.type||f.type==='number'&&!Number.isFinite(data[f.name])))return {ok:false,message:'参数类型错误：'+f.name}}
 if(k.kind==='agent'&&!own(s,u)?.avatars.some(a=>String(a.id)===k.config))return {ok:false,message:'目标分身已失效'};
 return {ok:true,message:'输入结构校验通过；未执行真实技能、脚本、网络或MCP调用',result:{mode:'schema-validation-only',skillId:k.id,validatedInput:data,executed:false}};
}

/** One-time local fixtures for the existing, explicitly identified demo student. Never seed real users. */
export function migrateDemoSkills(s:Store):Store{
 const u=activeUser(s,'S001'),p=s.personal.S001;
 if(!u||u.role!=='学生端'||u.name!=='学生甲'||u.phone!=='19900000001'||u.orgId!=='O01'||!p||p.demoSkillFixturesV1||!p.avatars.some(a=>a.id===101&&a.name==='甲的学习伙伴'))return s;
 const stamp='2026-12-17T00:00:00.000Z',schema='{"type":"object"}';
 const samples:StudentSkill[]=[
 {id:'demo-skill-api-v1',name:'【演示】课程资料查询',description:'校内实验接口配置样例，仅校验参数',kind:'HTTPAPI',config:'GET /demo/course-materials',fields:[{name:'keyword',type:'string',required:true}],outputSchema:schema,avatarIds:[101],enabled:true,updatedAt:stamp},
 {id:'demo-skill-script-v1',name:'【演示】实验数据统计',description:'Python 脚本配置样例，不执行代码',kind:'script',backend:'Python',config:'def summarize(count):\n    return {"count": count}',fields:[{name:'count',type:'number',required:true}],outputSchema:schema,avatarIds:[],enabled:true,updatedAt:stamp},
 {id:'demo-skill-agent-v1',name:'【演示】学习问题分析',description:'调用本人学习伙伴的配置样例，尚未挂载',kind:'agent',config:'101',fields:[{name:'question',type:'string',required:true}],outputSchema:schema,avatarIds:[],enabled:true,updatedAt:stamp},
 {id:'demo-skill-disabled-v1',name:'【演示】实验报告整理',description:'已停用样例，保留分身关联但禁止调用',kind:'script',backend:'JavaScript',config:'return { summary: input.topic };',fields:[{name:'topic',type:'string',required:true}],outputSchema:schema,avatarIds:[101],enabled:false,updatedAt:stamp}
 ];
 const existing=p.skills||[];
 return {...s,personal:{...s.personal,S001:{...p,demoSkillFixturesV1:true,skills:[...existing,...samples.filter(k=>!existing.some(x=>x.id===k.id||x.name===k.name))]}}};
}
