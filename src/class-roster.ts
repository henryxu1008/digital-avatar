import type {Store,User} from './identity.ts';
import {activeUser,audit,saveClass,organizationDescendants} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';

export function classRosterAccess(s:Store,u:User,id:string){
 const actor=activeUser(s,u.id),cls=s.classes.find(c=>c.id===id);
 return actor&&cls&&(canManageAdminPage(s,actor,'课程与班级')||actor.role==='教师端'&&cls.teacherId===actor.id)?{actor,cls}:undefined;
}
export function studentEligibleForClass(s:Store,cls:Store['classes'][number],id:string){
 const student=s.users.find(u=>u.id===id&&u.role==='学生端'&&u.status==='启用');
 return !!student&&(cls.studentIds.includes(id)||student.orgId===cls.orgId||organizationDescendants(s,cls.orgId).has(student.orgId));
}
export function rosterCandidates(s:Store,u:User,id:string){
 const ctx=classRosterAccess(s,u,id);if(!ctx)return [];
 const admin=canManageAdminPage(s,ctx.actor,'课程与班级');
 return s.users.filter(x=>x.role==='学生端'&&(x.status==='启用'||ctx.cls.studentIds.includes(x.id))&&(admin||ctx.cls.studentIds.includes(x.id)||studentEligibleForClass(s,ctx.cls,x.id)));
}
export function saveClassRoster(s:Store,u:User,id:string,studentIds:string[]):Store{
 const ctx=classRosterAccess(s,u,id);if(!ctx)return s;
 const ids=[...new Set(studentIds)],allowed=new Set(rosterCandidates(s,ctx.actor,id).map(x=>x.id));
 if(ids.some(id=>!allowed.has(id))||ids.length===ctx.cls.studentIds.length&&ids.every(id=>ctx.cls.studentIds.includes(id)))return s;
 const next=canManageAdminPage(s,ctx.actor,'课程与班级')
  ?saveClass(s,ctx.actor,{...ctx.cls,studentIds:ids})
  :audit({...s,classes:s.classes.map(c=>c.id===id?{...c,studentIds:ids}:c)},ctx.actor,'维护班级学生 '+id);
 if(next===s)return s;
 const removed=new Set(ctx.cls.studentIds.filter(x=>!ids.includes(x)));
 // A pending import must not silently restore a student removed from the roster.
 if(!removed.size)return next;
 const pending=(next.classImports||[]).filter(r=>r.classId===id&&r.status==='待审批'&&r.studentIds.some(x=>removed.has(x)));
 if(!pending.length)return next;
 const closed=new Set(pending.map(r=>r.id));
 return audit({...next,classImports:(next.classImports||[]).map(r=>closed.has(r.id)
  ?{...r,status:'已拒绝' as const,reason:'学生名单已调整，请重新提交申请。',reviewerId:undefined}:r)},ctx.actor,'关闭失效的班级导入申请 '+id);
}
export function classDeletionIssue(s:Store,id:string):string|undefined{
 const cls=s.classes.find(c=>c.id===id);if(!cls)return '班级不存在。';
 if(cls.teacherId)return '班级已分配教师，请先解除教师关联。';
 if(cls.studentIds.length)return '班级仍有授权学生，请先调整名单。';
 if(s.courses.some(c=>c.classId===id))return '班级已关联课程，无法删除。';
 if(s.notices.some(n=>n.classId===id)||(s.studentGroups||[]).some(g=>g.classId===id)||(s.classImports||[]).some(r=>r.classId===id)||Object.values(s.personal).some(p=>p.ledger.some(l=>l.classId===id)))return '班级已有通知、分组、导入或积分记录，需保留历史。';
}
export function removeClass(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id),cls=s.classes.find(c=>c.id===id);
 if(!actor||!canManageAdminPage(s,actor,'课程与班级')||!cls||classDeletionIssue(s,id))return s;
 return audit({...s,classes:s.classes.filter(c=>c.id!==id)},actor,'删除班级 '+cls.name+' · '+id);
}
