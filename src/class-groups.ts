import type {Store,User} from './identity.ts';
import {activeUser,classesFor,audit} from './identity.ts';
export type StudentGroup={id:string;classId:string;name:string;studentIds:string[];createdBy:string;updatedAt:string};
export function classGroupsFor(s:Store,u:User,classId:string):StudentGroup[]{
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端')return [];
 const cls=classesFor(s,actor).find(c=>c.id===classId);if(!cls)return [];
 return (s.studentGroups||[]).filter(g=>g.classId===classId).map(g=>({...g,studentIds:g.studentIds.filter(id=>cls.studentIds.includes(id)&&s.users.some(x=>x.id===id&&x.role==='学生端'&&x.status==='启用'))}));
}
export function saveStudentGroup(s:Store,u:User,input:{id?:string;classId:string;name:string;studentIds:string[]}):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端')return s;
 const cls=classesFor(s,actor).find(c=>c.id===input.classId),name=input.name.trim(),ids=[...new Set(input.studentIds)];
 if(!cls||!name||name.length>60||!ids.length||ids.some(id=>!cls.studentIds.includes(id)||!s.users.some(x=>x.id===id&&x.role==='学生端'&&x.status==='启用')))return s;
 const all=s.studentGroups||[],old=all.find(g=>g.id===input.id&&g.classId===cls.id);
 if(input.id&&!old||all.some(g=>g.classId===cls.id&&g.id!==input.id&&(g.name===name||g.studentIds.some(id=>ids.includes(id)))))return s;
 const row:StudentGroup={id:old?.id||crypto.randomUUID(),classId:cls.id,name,studentIds:ids,createdBy:old?.createdBy||actor.id,updatedAt:new Date().toISOString()};
 return audit({...s,studentGroups:old?all.map(g=>g.id===row.id?row:g):[...all,row]},actor,'保存班级分组 '+name);
}
export function removeStudentGroup(s:Store,u:User,classId:string,id:string):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端'||!classGroupsFor(s,actor,classId).some(g=>g.id===id))return s;
 return audit({...s,studentGroups:(s.studentGroups||[]).filter(g=>g.id!==id)},actor,'删除班级分组 '+id);
}
