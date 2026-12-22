import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import {isPersonalUser} from './personal-access.ts';

export function personalSkillCategories(s:Store,u:User):string[]{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return [];
 const p=s.personal[actor.id];return [...new Set([...(p?.skillCategories||[]),...(p?.skills||[]).map(k=>k.category||'').filter(Boolean)])];
}
const same=(a:string,b:string)=>a.toLocaleLowerCase()===b.toLocaleLowerCase();
export function changePersonalSkillCategory(s:Store,u:User,action:'add'|'rename'|'delete',name:string,next=''):Store{
 const actor=activeUser(s,u.id),p=s.personal[u.id];if(!isPersonalUser(actor)||!p)return s;
 const cats=personalSkillCategories(s,actor),value=(action==='add'?name:next).trim();
 if(action!=='add'&&!cats.includes(name))return s;
 if(action!=='delete'&&(!value||value.length>40||['全部','未分类'].includes(value)||cats.some(c=>same(c,value)&&(action==='add'||c!==name))))return s;
 if(action==='delete'&&(p.skills||[]).some(k=>k.category===name))return s;
 const categories=action==='add'?[...cats,value]:action==='rename'?cats.map(c=>c===name?value:c):cats.filter(c=>c!==name);
 const skills=action==='rename'?p.skills?.map(k=>k.category===name?{...k,category:value}:k):p.skills;
 return {...s,personal:{...s.personal,[u.id]:{...p,skillCategories:categories,skills}}};
}

export function movePersonalSkillCategory(s:Store,u:User,name:string,delta:-1|1):Store{
 const actor=activeUser(s,u.id),p=s.personal[u.id];if(!isPersonalUser(actor)||!p)return s;
 const cats=personalSkillCategories(s,actor),i=cats.indexOf(name),j=i+delta;
 if(i<0||j<0||j>=cats.length)return s;
 [cats[i],cats[j]]=[cats[j],cats[i]];
 return {...s,personal:{...s.personal,[u.id]:{...p,skillCategories:cats}}};
}

// Classification is personal organization and does not change the skill package.
export function classifyPersonalSkill(s:Store,u:User,id:string,category:string):Store{
 const actor=activeUser(s,u.id),p=s.personal[u.id];if(!isPersonalUser(actor)||!p)return s;
 const skill=p.skills?.find(k=>k.id===id);
 if(!skill||category&&!personalSkillCategories(s,actor).includes(category)||(skill.category||'')===category)return s;
 return {...s,personal:{...s.personal,[u.id]:{...p,skills:p.skills!.map(k=>k.id===id?{...k,category:category||undefined}:k)}}};
}
