import {canManageAdminPage} from './admin-roles.ts';
import {studentEligibleForClass} from './class-roster.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,saveClass,audit} from './identity.ts';
import {matchStudentIdentifiers} from './student-number.ts';
import {classHasTeacher} from './class-teachers.ts';
export type ClassImport={id:string;classId:string;requesterId:string;studentIds:string[];createdAt:string;status:'待审批'|'已通过'|'已拒绝';reason?:string;reviewerId?:string};
function access(s:Store,u:User,classId:string){const a=activeUser(s,u.id),c=s.classes.find(c=>c.id===classId);return a&&c&&(canManageAdminPage(s,a,'课程与班级')||a.role==='教师端'&&classHasTeacher(c,a.id))?{a,c}:undefined}
export function previewClassImport(s:Store,u:User,classId:string,text:string){
 const ctx=access(s,u,classId);if(!ctx||text.length>100000)return [];
 const seen=new Set<string>(),pending=new Set((s.classImports||[]).filter(r=>r.classId===classId&&r.status==='待审批').flatMap(r=>r.studentIds));
 return text.split(/\r?\n/).map((line,i)=>({line:i+1,value:line.trim().replace(/^\uFEFF/,'').split(/[,，\t]/)[0].trim()})).filter(r=>r.value&&!['学号','账号','手机号','学生账号'].includes(r.value)).map(r=>{
  const matches=matchStudentIdentifiers(s.users.filter(u=>u.role==='学生端'&&u.status==='启用'&&(canManageAdminPage(s,ctx.a,'课程与班级')||studentEligibleForClass(s,ctx.c,u.id))),r.value);
  const user=matches.length===1?matches[0]:undefined;
  const error=matches.length>1?'账号或学号存在歧义，请核对并调整学号':!user?'身份不存在、已停用或超出可导入范围':seen.has(user.id)?'名单内重复':ctx.c.studentIds.includes(user.id)?'已在班级':pending.has(user.id)?'已在待审批名单':'';
  if(user)seen.add(user.id);return {...r,studentId:user?.id,error};
 });
}
export function requestClassImport(s:Store,u:User,classId:string,text:string):Store{
 const ctx=access(s,u,classId);if(!ctx||text.length>100000)return s;
 const ids=previewClassImport(s,u,classId,text).filter(r=>!r.error&&r.studentId).map(r=>r.studentId!);
 if(!ids.length||ids.length>500)return s;
 const pending=new Set((s.classImports||[]).filter(r=>r.classId===classId&&r.status==='待审批').flatMap(r=>r.studentIds));
 const fresh=ids.filter(id=>!pending.has(id));if(!fresh.length)return s;
 const row:ClassImport={id:crypto.randomUUID(),classId,requesterId:ctx.a.id,studentIds:fresh,createdAt:new Date().toISOString(),status:'待审批'};
 return audit({...s,classImports:[row,...(s.classImports||[])]},ctx.a,'申请班级导入 '+classId);
}
export function classImportsFor(s:Store,u:User,classId:string){const ctx=access(s,u,classId);return ctx?(s.classImports||[]).filter(r=>r.classId===classId&&(canManageAdminPage(s,ctx.a,'课程与班级')||r.requesterId===ctx.a.id)):[]}
export function reviewClassImport(s:Store,u:User,id:string,approve:boolean,reason:string):Store{
 const a=activeUser(s,u.id),r=(s.classImports||[]).find(r=>r.id===id);reason=reason.trim();
 if(!a||!canManageAdminPage(s,a,'课程与班级')||!r||r.status!=='待审批'||!reason||reason.length>500)return s;
 let next=s;
 if(approve){
  const c=s.classes.find(c=>c.id===r.classId),requester=activeUser(s,r.requesterId);
  if(!c||!requester||!access(s,requester,c.id))return s;
  const valid=r.studentIds.filter(id=>s.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'&&(canManageAdminPage(s,requester,'课程与班级')||studentEligibleForClass(s,c,u.id))));
  if(valid.length!==r.studentIds.length)return s;
  next=saveClass(s,a,{...c,studentIds:[...new Set([...c.studentIds,...valid])]});if(next===s)return s;
 }
 return audit({...next,classImports:(next.classImports||[]).map(x=>x.id===id?{...x,status:approve?'已通过':'已拒绝',reason,reviewerId:a.id}:x)},a,'审核班级导入 '+r.classId);
}
