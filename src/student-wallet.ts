import {availableCreditCode} from './credit-governance.ts';
import {isPersonalUser} from './personal-access.ts';
import type {Store,User,Ledger} from './identity.ts';
import {activeUser,roundPoints,courseIds,audit} from './identity.ts';
import {walletAllocation} from './wallet-allocation.ts';

export const walletKinds=['赠送','订阅','充值'] as const;
export type WalletKind=typeof walletKinds[number];
// Local teaching codes only. Each student may redeem each code once.
export const demoWalletCodes=[{code:'DEMO-STUDY-20',amount:20,kind:'赠送' as const},{code:'DEMO-MONTH-50',amount:50,kind:'订阅' as const}];
export function walletBreakdown(ledger:Ledger[]){
 return walletAllocation(ledger).balances;
}
export function studentWallet(s:Store,u:User){
 const actor=activeUser(s,u.id),p=isPersonalUser(actor)?s.personal[actor.id]:undefined;
 if(!p)return null;
 const allocation=walletAllocation(p.ledger),allowed=courseIds(s,actor!),ids=new Set([...allowed,...p.ledger.flatMap(l=>l.courseId?[l.courseId]:[])]);
 const courses=[...ids].map(id=>{const rows=p.ledger.filter(l=>l.courseId===id);const granted=roundPoints(rows.filter(l=>l.grantId&&l.amount>0).reduce((n,l)=>n+l.amount,0));const used=roundPoints(-rows.filter(l=>l.amount<0).reduce((n,l)=>n+l.amount,0));return {id,name:s.courses.find(c=>c.id===id)?.name||'历史课程',granted,used,remaining:allocation.courses.get(id)||0,authorized:allowed.includes(id)}});
 return {balance:p.points,shared:allocation.shared,balances:walletBreakdown(p.ledger),ledger:p.ledger,courses,redeemed:p.ledger.flatMap(l=>l.redeemCode?[l.redeemCode]:[])};
}
export function walletCodeFor(s:Store,code:string){return demoWalletCodes.find(c=>c.code===code.trim().toUpperCase())||availableCreditCode(s,code)}
export function redeemWalletCode(s:Store,u:User,code:string):Store{
 const actor=activeUser(s,u.id),p=actor&&s.personal[actor.id],item=walletCodeFor(s,code);
 if(!isPersonalUser(actor)||!p||!item||p.ledger.some(l=>l.redeemCode===item.code))return s;
 const next=roundPoints(p.points+item.amount);if(!Number.isFinite(next)||next>Number.MAX_SAFE_INTEGER/10000)return s;
 const id=Math.max(Date.now(),...p.ledger.map(l=>l.id+1));
 return audit({...s,personal:{...s.personal,[actor.id]:{...p,points:next,ledger:[{id,amount:item.amount,reason:'教学兑换码兑换',walletKind:item.kind,redeemCode:item.code},...p.ledger]}}},actor,'兑换积分');
}
