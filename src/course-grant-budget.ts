import type {Store} from './identity.ts';
import {roundPoints} from './identity.ts';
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
 return {month,used};
}
