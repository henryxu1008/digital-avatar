import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit,roundPoints} from './identity.ts';

export function allocateVisitorPoints(s:Store,u:User,visitorId:string,amount:number,requestId:string):Store{
 const actor=activeUser(s,u.id),visitor=s.visitorAccounts?.find(v=>v.id===visitorId);
 if(!actor||!canManageAdminPage(s,actor,'额度与兑换码')||!visitor||visitor.status==='停用'||!Number.isFinite(amount)||amount<=0||amount>1000000||roundPoints(amount)!==amount||!requestId||requestId.length>100)return s;
 if(s.visitorAccounts?.some(v=>v.ledger.some(l=>l.orderId==='allocation:'+requestId)))return s;
 const points=roundPoints(visitor.points+amount);if(!Number.isFinite(points)||points>Number.MAX_SAFE_INTEGER/10000)return s;
 return audit({...s,visitorAccounts:s.visitorAccounts!.map(v=>v.id===visitorId?{...v,points,ledger:[{orderId:'allocation:'+requestId,amount,time:new Date().toISOString()},...v.ledger]}:v)},actor,'分配访客积分 '+visitorId+' · '+amount);
}
