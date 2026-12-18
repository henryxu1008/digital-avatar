import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit,roundPoints} from './identity.ts';
import type {WalletKind} from './student-wallet.ts';
export type CreditCode={code:string;amount:number;kind:WalletKind;limit:number;expiresAt:string;enabled:boolean;createdAt:string};
export type ReconciliationReview={ownerId:string;fingerprint:string;reason:string;reviewerId:string;time:string};
export function creditCodesFor(s:Store,u:User){const a=activeUser(s,u.id);return a&&isFull(a)?s.creditCodes||[]:[]}
export function codeUses(s:Store,code:string){return Object.values(s.personal).filter(p=>p.ledger.some(l=>l.redeemCode===code)).length}
export function createCreditCode(s:Store,u:User,input:{code:string;amount:number;kind:WalletKind;limit:number;expiresAt:string}):Store{
 const a=activeUser(s,u.id),code=input.code.trim().toUpperCase();
 if(!a||!isFull(a)||!/^[A-Z0-9-]{6,40}$/.test(code)||code.startsWith('DEMO-')||(s.creditCodes||[]).some(c=>c.code===code)||!Number.isFinite(input.amount)||input.amount<=0||input.amount>100000||roundPoints(input.amount)!==input.amount||!['赠送','订阅','充值'].includes(input.kind)||!Number.isInteger(input.limit)||input.limit<1||input.limit>100000||!Number.isFinite(Date.parse(input.expiresAt))||Date.parse(input.expiresAt)<=Date.now())return s;
 const row:CreditCode={...input,code,enabled:true,createdAt:new Date().toISOString()};
 return audit({...s,creditCodes:[row,...(s.creditCodes||[])]},a,'创建积分兑换码 '+code);
}
export function toggleCreditCode(s:Store,u:User,code:string):Store{
 const a=activeUser(s,u.id);if(!a||!isFull(a)||!s.creditCodes?.some(c=>c.code===code))return s;
 return audit({...s,creditCodes:s.creditCodes.map(c=>c.code===code?{...c,enabled:!c.enabled}:c)},a,'切换兑换码状态 '+code);
}
export function availableCreditCode(s:Store,code:string){
 const c=s.creditCodes?.find(c=>c.code===code.trim().toUpperCase());
 return c&&c.enabled&&Date.parse(c.expiresAt)>Date.now()&&codeUses(s,c.code)<c.limit?c:undefined;
}
export function reconciliationRows(s:Store,u:User){
 const a=activeUser(s,u.id);if(!a||!isFull(a))return [];
 return s.users.filter(x=>['学生端','教师端'].includes(x.role)&&s.personal[x.id]).flatMap(x=>{
  const p=s.personal[x.id],sum=roundPoints(p.ledger.reduce((n,l)=>n+l.amount,0)),difference=roundPoints(p.points-sum);
  if(!difference)return [];
  const fingerprint=JSON.stringify([p.points,p.ledger.map(l=>[l.id,l.amount])]);
  const review=(s.reconciliationReviews||[]).find(r=>r.ownerId===x.id&&r.fingerprint===fingerprint);
  return [{ownerId:x.id,name:x.name,balance:p.points,ledgerTotal:sum,difference,fingerprint,review}];
 });
}
export function reviewReconciliation(s:Store,u:User,ownerId:string,reason:string):Store{
 const a=activeUser(s,u.id),row=reconciliationRows(s,u).find(r=>r.ownerId===ownerId);reason=reason.trim();
 if(!a||!isFull(a)||!row||row.review||!reason||reason.length>1000)return s;
 const review:ReconciliationReview={ownerId,fingerprint:row.fingerprint,reason,reviewerId:a.id,time:new Date().toISOString()};
 return audit({...s,reconciliationReviews:[review,...(s.reconciliationReviews||[])]},a,'人工核查积分差异 '+ownerId);
}
