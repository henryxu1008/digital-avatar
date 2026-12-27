import {prependLedger} from './ledger-index.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,nextLedgerId,isFull,audit,roundPoints} from './identity.ts';
export function allocateTeacherPoints(s:Store,u:User,teacherId:string,amount:number,requestId:string):Store{
 const actor=activeUser(s,u.id),teacher=activeUser(s,teacherId),p=s.personal[teacherId];
 if(!actor||!canManageAdminPage(s,actor,'额度与兑换码')||teacher?.role!=='教师端'||!p||!Number.isFinite(amount)||amount<=0||amount>1000000||roundPoints(amount)!==amount||!requestId||requestId.length>100||Object.values(s.personal).some(x=>x.ledger.some(l=>l.allocationId===requestId)))return s;
 const id=nextLedgerId(p.ledger),points=roundPoints(p.points+amount);
 if(!Number.isFinite(points)||points>Number.MAX_SAFE_INTEGER/10000)return s;
 return audit({...s,personal:{...s.personal,[teacherId]:{...p,points,ledger:prependLedger(p.ledger,{id,amount,reason:'管理端分配教师积分',walletKind:'赠送',allocationId:requestId})}}},actor,'分配教师积分 '+teacherId+' · '+amount);
}
