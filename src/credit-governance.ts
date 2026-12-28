import {visitorTotals,visitorReviewMatches} from './commerce-index.ts';
import {ledgerIndex,matchesLegacyReview} from './ledger-index.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit,roundPoints} from './identity.ts';
import type {WalletKind} from './student-wallet.ts';
export type CreditCode={code:string;amount:number;kind:WalletKind;limit:number;expiresAt:string;enabled:boolean;createdAt:string};
export type ReconciliationReview={ownerId:string;fingerprint:string;reason:string;reviewerId:string;time:string};
export function campusDateTime(value:string):Date|undefined{
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))return;
 const date=new Date(value+'+08:00');if(!Number.isFinite(date.getTime()))return;
 const local=new Date(date.getTime()+8*3600000).toISOString().slice(0,16);
 return local===value?date:undefined;
}
// Existing demo codes remain usable until an administrator disables them.
export const demoCreditCodes=[{code:'DEMO-STUDY-20',amount:20,kind:'赠送' as const},{code:'DEMO-MONTH-50',amount:50,kind:'订阅' as const}];
function effectiveCodes(s:Store):CreditCode[]{
 const saved=s.creditCodes||[];
 return [...saved,...demoCreditCodes.filter(d=>!saved.some(c=>c.code===d.code)).map(d=>({...d,limit:100000,expiresAt:'2100-01-01T00:00:00.000Z',createdAt:'2026-01-01T00:00:00.000Z',enabled:true}))];
}
export function creditCodesFor(s:Store,u:User){const a=activeUser(s,u.id);return a&&canManageAdminPage(s,a,'额度与兑换码')?effectiveCodes(s):[]}
export const codeUsage=Symbol('campus redemption counts');
export function codeUses(s:Store,code:string){
 const counts=(s as Store&{[codeUsage]?:Map<string,number>})[codeUsage];
 const local=Object.values(s.personal).filter(p=>p.ledger.some(l=>l.redeemCode===code)).length;
 return Math.max(local,counts?.get(code)??0);
}
export function createCreditCode(s:Store,u:User,input:{code:string;amount:number;kind:WalletKind;limit:number;expiresAt:string}):Store{
 const a=activeUser(s,u.id),code=input.code.trim().toUpperCase();
 if(!a||!canManageAdminPage(s,a,'额度与兑换码')||!/^[A-Z0-9-]{6,40}$/.test(code)||code.startsWith('DEMO-')||(s.creditCodes||[]).some(c=>c.code===code)||!Number.isFinite(input.amount)||input.amount<=0||input.amount>100000||roundPoints(input.amount)!==input.amount||!['赠送','订阅','充值'].includes(input.kind)||!Number.isInteger(input.limit)||input.limit<1||input.limit>100000||!Number.isFinite(Date.parse(input.expiresAt))||Date.parse(input.expiresAt)<=Date.now())return s;
 const row:CreditCode={...input,code,enabled:true,createdAt:new Date().toISOString()};
 return audit({...s,creditCodes:[row,...effectiveCodes(s)]},a,'创建积分兑换码 '+code);
}
export function setCreditCodeEnabled(s:Store,u:User,code:string,enabled:boolean,expected?:boolean):Store{
 const a=activeUser(s,u.id),codes=effectiveCodes(s),current=codes.find(c=>c.code===code);
 if(!a||!canManageAdminPage(s,a,'额度与兑换码')||!current||current.enabled===enabled||
  expected!==undefined&&current.enabled!==expected||
  enabled&&(!Number.isFinite(Date.parse(current.expiresAt))||Date.parse(current.expiresAt)<=Date.now()||codeUses(s,code)>=current.limit))return s;
 return audit({...s,creditCodes:codes.map(c=>c.code===code?{...c,enabled}:c)},a,(enabled?'启用':'停用')+'兑换码 '+code);
}
export function toggleCreditCode(s:Store,u:User,code:string):Store{
 const current=effectiveCodes(s).find(c=>c.code===code);
 return current?setCreditCodeEnabled(s,u,code,!current.enabled,current.enabled):s;
}
export function availableCreditCode(s:Store,code:string){
 const c=effectiveCodes(s).find(c=>c.code===code.trim().toUpperCase());
 return c&&c.enabled&&Date.parse(c.expiresAt)>Date.now()&&codeUses(s,c.code)<c.limit?c:undefined;
}
export function reconciliationRows(s:Store,u:User){
 const a=activeUser(s,u.id);if(!a||!canManageAdminPage(s,a,'对账管理'))return [];
 const personal=s.users.filter(x=>['学生端','教师端'].includes(x.role)&&s.personal[x.id]).flatMap(x=>{
  const p=s.personal[x.id],index=ledgerIndex(p.ledger),sum=(index.incomeUnits-index.expenseUnits)/10000,difference=roundPoints(p.points-sum);
  if(!difference)return [];
  const fingerprint=JSON.stringify([p.points,index.count,index.fingerprint]);
  const review=(s.reconciliationReviews||[]).find(r=>r.ownerId===x.id&&(r.fingerprint===fingerprint||matchesLegacyReview(r.fingerprint,p.points,index)));
  return [{ownerId:x.id,name:x.name,balance:p.points,ledgerTotal:sum,difference,fingerprint,review}];
 });
 const visitors=(s.visitorAccounts||[]).flatMap(v=>{
  const ownerId='visitor:'+v.id,index=visitorTotals(s,v),ledgerTotal=index.units/10000,difference=roundPoints(v.points-ledgerTotal);
  if(!difference)return [];
  const fingerprint=JSON.stringify([v.points,index.count,index.fingerprint]);
  const review=(s.reconciliationReviews||[]).find(r=>r.ownerId===ownerId&&(r.fingerprint===fingerprint||visitorReviewMatches(r.fingerprint,index)));
  return [{ownerId,name:v.name+'（访客）',balance:v.points,ledgerTotal,difference,fingerprint,review}];
 });
 return [...personal,...visitors];
}
export function reviewReconciliation(s:Store,u:User,ownerId:string,reason:string):Store{
 return saveReconciliationReview(s,u,reconciliationRows(s,u).find(r=>r.ownerId===ownerId),reason);
}
export function saveReconciliationReview(s:Store,u:User,row:ReturnType<typeof reconciliationRows>[number]|undefined,reason:string){
 const a=activeUser(s,u.id);reason=reason.trim();
 if(!a||!canManageAdminPage(s,a,'对账管理')||!row||row.review||!reason||reason.length>1000)return s;
 const ownerId=row.ownerId;
 const review:ReconciliationReview={ownerId,fingerprint:row.fingerprint,reason,reviewerId:a.id,time:new Date().toISOString()};
 return audit({...s,reconciliationReviews:[review,...(s.reconciliationReviews||[])]},a,'人工核查积分差异 '+ownerId);
}
