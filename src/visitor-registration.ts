import {visitorOpening} from './commerce-index.ts';
import type {VisitorAccount} from './market-conversations.ts';

function validTime(value?:string):value is string{
 return !!value&&Number.isFinite(Date.parse(value));
}

/** Only an explicit opening entry can establish a missing historical registration time. */
export function visitorRegistrationTime(visitor:VisitorAccount):string|undefined{
 if(validTime(visitor.createdAt))return visitor.createdAt;
 return visitor.ledger?.find(entry=>entry.orderId==='opening:'+visitor.id&&validTime(entry.time))?.time??visitorOpening(visitor.ledger);
}

export function restoreVisitorRegistrationTimes(visitors:VisitorAccount[]):VisitorAccount[]{
 return visitors.map(visitor=>{
  const time=visitorRegistrationTime(visitor);
  return time&&time!==visitor.createdAt?{...visitor,createdAt:time}:visitor;
 });
}
