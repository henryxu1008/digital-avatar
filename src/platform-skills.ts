import {productReference} from './directory-state.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {StudentSkill,SkillField} from './student-skills.ts';
import {officialSkillTemplates} from './platform-skill-templates.ts';
import {freezeLegacySkill,freezeDeletedProductSkill} from './product-skill-snapshot.ts';
import {makeSkillPackage,packageIssue,syncSkillMain,versionPackage} from './skill-package.ts';
import type {SkillPackage} from './skill-package.ts';
import {enabledSkillCategories} from './skill-categories.ts';

export type PlatformSkill={id:string;name:string;description:string;category:string;instruction:string;skillPackage?:SkillPackage;fields:SkillField[];outputSchema:string;roles:('教师端'|'学生端')[];enabled:boolean;updatedAt:string};
const seed:PlatformSkill={id:'builtin-outline',name:'学习提纲整理',description:'根据主题整理学习目标、知识点与练习建议。',category:'学习辅助',instruction:'根据用户主题整理学习目标、核心知识点、学习顺序和练习建议。信息不足时说明需要补充的内容。',fields:[{name:'topic',type:'string',required:true}],outputSchema:'{"type":"object"}',roles:['教师端','学生端'],enabled:true,updatedAt:''};
export function platformSkills(s:Store):PlatformSkill[]{
 if(s.school)return s.platformSkills??[];
 const removed=new Set(s.removedPlatformSkillIds||[]);
 const saved=(s.platformSkills??[seed]).filter(k=>!removed.has(k.id));
 // Add new official templates while preserving edits and disabled states already saved.
 return [...saved,...officialSkillTemplates.filter(t=>!removed.has(t.id)&&!saved.some(k=>k.id===t.id||k.name===t.name))];
}
export function visiblePlatformSkills(s:Store,u:User):PlatformSkill[]{
 const actor=activeUser(s,u.id);return actor&&(actor.role==='教师端'||actor.role==='学生端')?platformSkills(s).filter(k=>k.roles.includes(actor.role as '教师端'|'学生端')):[];
}
export function builtinSkillsFor(s:Store,u:User):StudentSkill[]{
 return visiblePlatformSkills(s,u).map(k=>({id:k.id,name:k.name,description:k.description,category:k.category,kind:'builtin',fields:k.fields,outputSchema:k.outputSchema,config:k.instruction,skillPackage:k.skillPackage,enabled:k.enabled,avatarIds:(s.personal[u.id]?.skillBindings?.[k.id]||[]).filter(id=>s.personal[u.id]?.avatars.some(a=>a.id===id)),updatedAt:k.updatedAt}));
}
export function platformSkillIssue(s:Store,k:PlatformSkill):string{
 const existing=platformSkills(s).find(x=>x.id===k.id);
 if(!enabledSkillCategories(s).includes(k.category.trim())&&!(existing&&existing.category===k.category&&!k.enabled))return '请选择已启用的技能分类，请先在分类管理中添加或启用。';
 if(s.removedPlatformSkillIds?.includes(k.id))return '此技能已删除，请创建新技能。';
 if(!/^builtin-[a-zA-Z0-9-]{1,80}$/.test(k.id)||!k.name.trim()||k.name.trim().length>80||!k.category.trim()||k.category.length>40||!k.description.trim()||k.description.length>500||!k.instruction.trim()||k.instruction.length>12000)return '请完善名称、分类、用途及执行说明。';
 if(platformSkills(s).some(x=>x.id!==k.id&&x.name===k.name.trim()))return '技能名称已存在。';
 if(k.skillPackage){const issue=packageIssue(k.skillPackage);if(issue)return issue;if(k.instruction.length>4000)return '技能包正文最多 4000 字。'}
 if(!k.roles.length||k.roles.some(r=>!['教师端','学生端'].includes(r)))return '请选择开放范围。';
 const old=platformSkills(s).find(x=>x.id===k.id),removedRoles=old?.roles.filter(r=>!k.roles.includes(r))||[];
 if(removedRoles.length&&s.users.some(u=>removedRoles.includes(u.role as '教师端'|'学生端')&&s.personal[u.id]?.trainingProducts?.some(p=>p.skillId===k.id&&['待审核','已发布'].includes(p.status))))return '被取消开放的角色仍有审核中或已发布服务使用此技能，请先撤回或下架服务。';
 if(!Array.isArray(k.fields)||k.fields.length>20||k.fields.some(f=>!(/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/.test(f.name))||['__proto__','constructor','prototype'].includes(f.name)||!['string','number','boolean'].includes(f.type)||typeof f.required!=='boolean')||new Set(k.fields.map(f=>f.name)).size!==k.fields.length)return '输入参数名称或类型无效。';
 try{const schema=JSON.parse(k.outputSchema);if(!schema||schema.type!=='object'||Array.isArray(schema))return '输出结构须为 object JSON Schema。'}catch{return '输出结构不是有效 JSON。'}
 return '';
}
export function savePlatformSkill(s:Store,u:User,k:PlatformSkill):Store{
 if(!canManageAdminPage(s,u,'技能管理')||platformSkillIssue(s,k))return s;
 const all=platformSkills(s),old=all.find(x=>x.id===k.id),item={...k,name:k.name.trim(),description:k.description.trim(),category:k.category.trim(),instruction:k.instruction.trim(),roles:[...new Set(k.roles)],updatedAt:new Date().toISOString()};
 if(item.skillPackage)item.skillPackage=versionPackage(syncSkillMain(item.skillPackage,item.description,item.instruction),old?.skillPackage||(old&&old.instruction.length<=4000?makeSkillPackage(old.name,old.description,old.instruction):undefined));
 const base=old?freezeLegacySkill(s,{id:old.id,name:old.name,description:old.description,kind:'builtin',config:old.instruction,skillPackage:old.skillPackage}):s;
 const removedRoles=old?.roles.filter(r=>!item.roles.includes(r))||[];
 const personal={...base.personal};
 for(const account of base.users){
  const p=personal[account.id];if(!p?.skillBindings||!removedRoles.includes(account.role as '教师端'|'学生端')||!Object.hasOwn(p.skillBindings,k.id))continue;
  const bindings={...p.skillBindings};delete bindings[k.id];personal[account.id]={...p,skillBindings:bindings};
 }
 return audit({...base,personal,platformSkills:old?all.map(x=>x.id===k.id?item:x):[item,...all]},u,(old?'更新':'新增')+'内置技能 '+item.name);
}
export function platformSkillOfficialUsage(s:Store,id:string){
 const agents=(s.platformAgents||[]).filter(a=>a.skillIds.includes(id));
 return {agents:agents.length,published:(s.platformServices||[]).filter(p=>p.published&&agents.some(a=>a.id===p.agentId)).length};
}
export function platformSkillUsage(s:Store,id:string){return platformSkillOfficialUsage(s,id).agents+Object.values(s.personal).reduce((n,p)=>n+(p.skillBindings?.[id]||[]).filter(id=>p.avatars.some(a=>a.id===id)).length,0)}

export function platformSkillDeletionIssue(s:Store,id:string):string{
 if(!platformSkills(s).some(k=>k.id===id))return '技能不存在或已删除。';
 const bindings=platformSkillUsage(s,id);
 if(bindings)return '仍有 '+bindings+' 个分身关联此技能，请先在对应分身的能力配置中解除关联。';
 const count=productReference(s,'platform',id)??Object.values(s.personal).flatMap(p=>p.trainingProducts||[]).filter(p=>p.skillId===id&&p.status!=='已下架').length;
 if(count)return '仍有 '+count+' 个当前服务引用此技能，请先更换技能或处理服务。';
 return '';
}
export function removePlatformSkill(s:Store,u:User,id:string):Store{
 if(!canManageAdminPage(s,u,'技能管理')||platformSkillDeletionIssue(s,id))return s;
 const skill=platformSkills(s).find(k=>k.id===id)!;
 const base=freezeDeletedProductSkill(s,{id:skill.id,name:skill.name,description:skill.description,kind:'builtin',config:skill.instruction,skillPackage:skill.skillPackage});
 const personal={...base.personal};
 for(const [owner,p] of Object.entries(personal)){
  if(p.skillBindings&&Object.hasOwn(p.skillBindings,id)){
   const bindings={...p.skillBindings};delete bindings[id];personal[owner]={...p,skillBindings:bindings};
  }
 }
 return audit({...base,personal,platformSkills:platformSkills(s).filter(k=>k.id!==id),
  removedPlatformSkillIds:[...new Set([...(s.removedPlatformSkillIds||[]),id])]},u,'删除内置技能 '+skill.name);
}
