import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit,roundPoints} from './identity.ts';
export type CourseGrantBudget={courseId:number;monthlyLimit:number;updatedAt:string};
export function courseGrantUsage(s:Store,courseId:number,now=new Date()){
 const month=now.toISOString().slice(0,7);
 const used=roundPoints(Object.values(s.personal).flatMap(p=>p.ledger).filter(l=>l.courseId===courseId&&l.grantId&&l.amount>0&&l.id>1000000000000&&new Date(l.id).toISOString().startsWith(month)).reduce((n,l)=>n+l.amount,0));
 const limit=s.courseGrantBudgets?.find(b=>b.courseId===courseId)?.monthlyLimit;
 return {month,used,limit,remaining:limit===undefined?undefined:roundPoints(Math.max(0,limit-used))};
}
export function saveCourseGrantBudget(s:Store,u:User,courseId:number,limit:number|undefined):Store{
 const a=activeUser(s,u.id);if(!a||!isFull(a)||!s.courses.some(c=>c.id===courseId)||limit!==undefined&&(!Number.isFinite(limit)||limit<0||limit>100000000||roundPoints(limit)!==limit||limit<courseGrantUsage(s,courseId).used))return s;
 const rows=(s.courseGrantBudgets||[]).filter(b=>b.courseId!==courseId);
 return audit({...s,courseGrantBudgets:limit===undefined?rows:[...rows,{courseId,monthlyLimit:limit,updatedAt:new Date().toISOString()}]},a,'更新课程月度发放额度 '+courseId);
}
export function canGrantCourse(s:Store,courseId:number,amount:number,count:number){
 const r=courseGrantUsage(s,courseId);return r.remaining===undefined||roundPoints(amount*count)<=r.remaining;
}
