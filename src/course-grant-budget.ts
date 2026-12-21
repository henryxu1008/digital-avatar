import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit,roundPoints} from './identity.ts';
export type CourseGrantBudget={courseId:number;monthlyLimit:number;updatedAt:string};
const campusMonthFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'});
export function campusMonth(date:Date){
 const parts=campusMonthFormatter.formatToParts(date);
 return parts.find(p=>p.type==='year')!.value+'-'+parts.find(p=>p.type==='month')!.value;
}
export function courseGrantUsage(s:Store,courseId:number,now=new Date()){
 const month=campusMonth(now);
 const used=roundPoints(Object.values(s.personal).flatMap(p=>p.ledger).filter(l=>{
  if(l.courseId!==courseId||!l.grantId||l.amount<=0)return false;
  // Ledger IDs can advance beyond wall-clock time to stay unique.
  const recorded=l.grantTime?Date.parse(l.grantTime):NaN;
  const timestamp=Number.isFinite(recorded)?recorded:l.id>1000000000000?l.id:NaN;
  return Number.isFinite(new Date(timestamp).getTime())&&campusMonth(new Date(timestamp))===month;
 }).reduce((n,l)=>n+l.amount,0));
 const limit=s.courseGrantBudgets?.find(b=>b.courseId===courseId)?.monthlyLimit;
 return {month,used,limit,remaining:limit===undefined?undefined:roundPoints(Math.max(0,limit-used))};
}
export function saveCourseGrantBudget(s:Store,u:User,courseId:number,limit:number|undefined):Store{
 const a=activeUser(s,u.id);if(!a||!canManageAdminPage(s,a,'额度与兑换码')||!s.courses.some(c=>c.id===courseId)||limit!==undefined&&(!Number.isFinite(limit)||limit<0||limit>100000000||roundPoints(limit)!==limit||limit<courseGrantUsage(s,courseId).used))return s;
 const rows=(s.courseGrantBudgets||[]).filter(b=>b.courseId!==courseId);
 return audit({...s,courseGrantBudgets:limit===undefined?rows:[...rows,{courseId,monthlyLimit:limit,updatedAt:new Date().toISOString()}]},a,'更新课程月度发放额度 '+courseId);
}
export function canGrantCourse(s:Store,courseId:number,amount:number,count:number){
 const r=courseGrantUsage(s,courseId);return r.remaining===undefined||roundPoints(amount*count)<=r.remaining;
}
