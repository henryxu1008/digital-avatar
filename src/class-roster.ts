import type {Store,User} from './identity.ts';
import {activeUser,audit,organizationDescendants} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {matchStudentIdentifiers} from './student-number.ts';
import {classHasTeacher,classTeacherIds} from './class-teachers.ts';

export function classRosterAccess(s:Store,u:User,id:string){
 const actor=activeUser(s,u.id),cls=s.classes.find(c=>c.id===id);
 return actor&&cls&&actor.role==='教师端'&&classHasTeacher(cls,actor.id)?{actor,cls}:undefined;
}
export function studentEligibleForClass(s:Store,cls:Store['classes'][number],id:string){
 const student=s.users.find(u=>u.id===id&&u.role==='学生端'&&u.status==='启用');
 return !!student&&(cls.studentIds.includes(id)||student.orgId===cls.orgId||organizationDescendants(s,cls.orgId).has(student.orgId));
}
export function rosterCandidates(s:Store,u:User,id:string){
 const ctx=classRosterAccess(s,u,id);if(!ctx)return [];
 return s.users.filter(x=>x.role==='学生端'&&(x.status==='启用'||ctx.cls.studentIds.includes(x.id))&&(ctx.cls.studentIds.includes(x.id)||studentEligibleForClass(s,ctx.cls,x.id)));
}
export function previewRosterImport(s:Store,u:User,id:string,text:string){
 const ctx=classRosterAccess(s,u,id);if(!ctx||text.length>100000)return [];
 const candidates=rosterCandidates(s,u,id),seen=new Set<string>();
 return text.split(/\r?\n/).map((line,i)=>({line:i+1,value:line.trim().replace(/^\uFEFF/,'').split(/[,，\t]/)[0].trim()}))
  .filter(r=>r.value&&!['学号','账号','手机号','学生账号'].includes(r.value)).map(r=>{
   const matches=matchStudentIdentifiers(candidates.filter(x=>x.status==='启用'),r.value);
   const student=matches.length===1?matches[0]:undefined;
   const error=matches.length>1?'账号或学号存在歧义，请核对并调整学号':!student?'身份不存在、已停用或超出范围':seen.has(student.id)?'名单内重复':ctx.cls.studentIds.includes(student.id)?'已在班级':'';
   if(student)seen.add(student.id);return {...r,studentId:student?.id,error};
  });
}
export function saveClassRoster(s:Store,u:User,id:string,studentIds:string[]):Store{
 const ctx=classRosterAccess(s,u,id);if(!ctx)return s;
 const ids=[...new Set(studentIds)],allowed=new Set(rosterCandidates(s,ctx.actor,id).map(x=>x.id));
 if(ids.some(id=>!allowed.has(id))||ids.length===ctx.cls.studentIds.length&&ids.every(id=>ctx.cls.studentIds.includes(id)))return s;
 const next=audit({...s,classes:s.classes.map(c=>c.id===id?{...c,studentIds:ids}:c)},ctx.actor,'维护班级学生 '+id);
 const removed=new Set(ctx.cls.studentIds.filter(x=>!ids.includes(x)));
 // Resolve legacy requests without allowing them to restore removed students.
 const pending=(next.classImports||[]).filter(r=>r.classId===id&&r.status==='待审批'&&(r.studentIds.some(x=>removed.has(x))||r.studentIds.every(x=>ids.includes(x))));
 if(!pending.length)return next;
 const closed=new Set(pending.map(r=>r.id));
 return audit({...next,classImports:(next.classImports||[]).map(r=>closed.has(r.id)
  ?{...r,status:r.studentIds.some(x=>removed.has(x))?'已拒绝' as const:'已通过' as const,reason:r.studentIds.some(x=>removed.has(x))?'学生名单已调整，请在教师端重新核对。':'授课教师已维护学生名单。',reviewerId:ctx.actor.id}:r)},ctx.actor,'处理历史班级导入申请 '+id);
}
export function classDeletionIssue(s:Store,id:string):string|undefined{
 const cls=s.classes.find(c=>c.id===id);if(!cls)return '班级不存在。';
 if(classTeacherIds(cls).length)return '班级已分配教师，请先解除教师关联。';
 if(cls.studentIds.length)return '班级仍有授权学生，请先调整名单。';
 if(s.courses.some(c=>c.classId===id))return '班级已关联课程，无法删除。';
 if(s.notices.some(n=>n.classId===id)||(s.studentGroups||[]).some(g=>g.classId===id)||(s.classImports||[]).some(r=>r.classId===id)||Object.values(s.personal).some(p=>p.ledger.some(l=>l.classId===id)))return '班级已有通知、分组、导入或积分记录，需保留历史。';
}
export function removeClass(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id),cls=s.classes.find(c=>c.id===id);
 if(!actor||!canManageAdminPage(s,actor,'课程与班级')||!cls||classDeletionIssue(s,id))return s;
 return audit({...s,classes:s.classes.filter(c=>c.id!==id)},actor,'删除班级 '+cls.name+' · '+id);
}
