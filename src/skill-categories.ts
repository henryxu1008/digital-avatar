import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {platformSkills} from './platform-skills.ts';

export type SkillCategory={name:string;enabled:boolean};
const reserved=['全部','全部分类'];
export function skillCategorySettings(s:Store):SkillCategory[]{
 if(s.skillCategories)return s.skillCategories;
 const names=new Set([...platformSkills(s).map(k=>k.category),...(s.skillStudio||[]).map(r=>r.data.category),'教学辅助']);
 return [...names].filter(n=>!!n&&n.length<=40&&!reserved.includes(n)).map(name=>({name,enabled:true}));
}
export const enabledSkillCategories=(s:Store)=>skillCategorySettings(s).filter(c=>c.enabled).map(c=>c.name);
export function skillCategoryReferences(s:Store,name:string){
 const ids=new Set(platformSkills(s).filter(k=>k.category===name).map(k=>k.id));
 for(const r of s.skillStudio||[])if(r.data.category===name||r.history.some(v=>v.data.category===name))ids.add(r.id);
 return ids.size;
}
function permitted(s:Store,u:User){const a=activeUser(s,u.id);return a&&canManageAdminPage(s,a,'技能管理')?a:undefined}
function validName(name:string){return !!name&&name.length<=40&&!reserved.includes(name)}
const sameName=(a:string,b:string)=>a.trim().toLocaleLowerCase()===b.trim().toLocaleLowerCase();
export function addSkillCategory(s:Store,u:User,name:string):Store{
 const actor=permitted(s,u),rows=skillCategorySettings(s),value=name.trim();
 if(!actor||!validName(value)||rows.some(c=>sameName(c.name,value)))return s;
 return audit({...s,skillCategories:[...rows,{name:value,enabled:true}]},actor,'新增技能分类 '+value);
}
export function renameSkillCategory(s:Store,u:User,name:string,nextName:string):Store{
 const actor=permitted(s,u),rows=skillCategorySettings(s),value=nextName.trim();
 if(!actor||!validName(value)||value===name||!rows.some(c=>c.name===name)||rows.some(c=>c.name!==name&&sameName(c.name,value)))return s;
 const draft=(d:NonNullable<Store['skillStudio']>[number]['data'])=>d.category===name?{...d,category:value}:d;
 return audit({...s,skillCategories:rows.map(c=>c.name===name?{...c,name:value}:c),
  platformSkills:platformSkills(s).map(k=>k.category===name?{...k,category:value}:k),
  skillStudio:s.skillStudio?.map(r=>({...r,data:draft(r.data),history:r.history.map(v=>({...v,data:draft(v.data)}))}))},actor,'重命名技能分类 '+name+' → '+value);
}
export function setSkillCategoryEnabled(s:Store,u:User,name:string,enabled:boolean):Store{
 const actor=permitted(s,u),rows=skillCategorySettings(s);
 if(!actor||!rows.some(c=>c.name===name&&c.enabled!==enabled))return s;
 return audit({...s,skillCategories:rows.map(c=>c.name===name?{...c,enabled}:c)},actor,(enabled?'启用':'停用')+'技能分类 '+name);
}
export function deleteSkillCategory(s:Store,u:User,name:string):Store{
 const actor=permitted(s,u),rows=skillCategorySettings(s);
 if(!actor||!rows.some(c=>c.name===name)||skillCategoryReferences(s,name))return s;
 return audit({...s,skillCategories:rows.filter(c=>c.name!==name)},actor,'删除技能分类 '+name);
}
export function moveSkillCategory(s:Store,u:User,name:string,delta:-1|1):Store{
 const actor=permitted(s,u),rows=[...skillCategorySettings(s)],i=rows.findIndex(c=>c.name===name),j=i+delta;
 if(!actor||i<0||j<0||j>=rows.length)return s;
 [rows[i],rows[j]]=[rows[j],rows[i]];
 return audit({...s,skillCategories:rows},actor,'调整技能分类顺序 '+name);
}
