import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {StudentSkill,SkillField} from './student-skills.ts';
import {officialSkillTemplates} from './platform-skill-templates.ts';
import {freezeLegacySkill} from './product-skill-snapshot.ts';

export type PlatformSkill={id:string;name:string;description:string;category:string;instruction:string;fields:SkillField[];outputSchema:string;roles:('教师端'|'学生端')[];enabled:boolean;updatedAt:string};
const seed:PlatformSkill={id:'builtin-outline',name:'学习提纲整理',description:'根据主题整理学习目标、知识点与练习建议。',category:'学习辅助',instruction:'根据用户主题整理学习目标、核心知识点、学习顺序和练习建议。信息不足时说明需要补充的内容。',fields:[{name:'topic',type:'string',required:true}],outputSchema:'{"type":"object"}',roles:['教师端','学生端'],enabled:true,updatedAt:''};
export function platformSkills(s:Store):PlatformSkill[]{
 const saved=s.platformSkills??[seed];
 // Add new official templates while preserving edits and disabled states already saved.
 return [...saved,...officialSkillTemplates.filter(t=>!saved.some(k=>k.id===t.id||k.name===t.name))];
}
export function visiblePlatformSkills(s:Store,u:User):PlatformSkill[]{
 const actor=activeUser(s,u.id);return actor&&(actor.role==='教师端'||actor.role==='学生端')?platformSkills(s).filter(k=>k.roles.includes(actor.role as '教师端'|'学生端')):[];
}
export function builtinSkillsFor(s:Store,u:User):StudentSkill[]{
 return visiblePlatformSkills(s,u).map(k=>({id:k.id,name:k.name,description:k.description,kind:'builtin',fields:k.fields,outputSchema:k.outputSchema,config:k.instruction,enabled:k.enabled,avatarIds:(s.personal[u.id]?.skillBindings?.[k.id]||[]).filter(id=>s.personal[u.id]?.avatars.some(a=>a.id===id)),updatedAt:k.updatedAt}));
}
export function platformSkillIssue(s:Store,k:PlatformSkill):string{
 if(!/^builtin-[a-zA-Z0-9-]{1,80}$/.test(k.id)||!k.name.trim()||k.name.trim().length>80||!k.category.trim()||k.category.length>40||!k.description.trim()||k.description.length>500||!k.instruction.trim()||k.instruction.length>12000)return '请完善名称、分类、用途及执行说明。';
 if(platformSkills(s).some(x=>x.id!==k.id&&x.name===k.name.trim()))return '技能名称已存在。';
 if(!k.roles.length||k.roles.some(r=>!['教师端','学生端'].includes(r)))return '请选择开放范围。';
 if(!Array.isArray(k.fields)||k.fields.length>20||k.fields.some(f=>!(/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/.test(f.name))||['__proto__','constructor','prototype'].includes(f.name)||!['string','number','boolean'].includes(f.type)||typeof f.required!=='boolean')||new Set(k.fields.map(f=>f.name)).size!==k.fields.length)return '输入参数名称或类型无效。';
 try{const schema=JSON.parse(k.outputSchema);if(!schema||schema.type!=='object'||Array.isArray(schema))return '输出结构须为 object JSON Schema。'}catch{return '输出结构不是有效 JSON。'}
 return '';
}
export function savePlatformSkill(s:Store,u:User,k:PlatformSkill):Store{
 if(!canManageAdminPage(s,u,'技能管理')||platformSkillIssue(s,k))return s;
 const all=platformSkills(s),old=all.find(x=>x.id===k.id),item={...k,name:k.name.trim(),description:k.description.trim(),category:k.category.trim(),instruction:k.instruction.trim(),roles:[...new Set(k.roles)],updatedAt:new Date().toISOString()};
 const base=old?freezeLegacySkill(s,{id:old.id,name:old.name,description:old.description,kind:'builtin',config:old.instruction}):s;
 return audit({...base,platformSkills:old?all.map(x=>x.id===k.id?item:x):[item,...all]},u,(old?'更新':'新增')+'内置技能 '+item.name);
}
export function platformSkillUsage(s:Store,id:string){return Object.values(s.personal).reduce((n,p)=>n+(p.skillBindings?.[id]||[]).filter(id=>p.avatars.some(a=>a.id===id)).length,0)}
