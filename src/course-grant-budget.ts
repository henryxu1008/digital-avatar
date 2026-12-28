import type {Store} from './identity.ts';
import {campusMonth,ledgerIndex} from './ledger-index.ts';
export {campusMonth} from './ledger-index.ts';
export type CourseGrantBudget={courseId:number;monthlyLimit:number;updatedAt:string};
export function courseGrantUsage(s:Store,courseId:number,now=new Date()){
 const month=campusMonth(now);
 const units=Object.values(s.personal).reduce((n,p)=>n+(ledgerIndex(p.ledger).courses[courseId]?.months[month]??0),0);
 return {month,used:units/10000};
}
