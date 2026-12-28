import {prependLedger} from './ledger-index.ts';
import type {Store,User} from './identity.ts';
import {activeUser,nextLedgerId,audit,emptyPersonal,roundPoints} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';

export type AllocationRole='教师端'|'学生端'|'访客端';
export type AllocationBatch={
 id:string;role:AllocationRole;amount:number;recipients:{id:string;name:string}[];
 actorId:string;time:string;total:number;note?:string;
};
export type AllocationRequest={id:string;role:AllocationRole;recipientIds:string[];amount:number;note?:string};

export function allocationRecipients(s:Store,role:AllocationRole){
 if(role==='访客端')return (s.visitorAccounts||[]).filter(v=>v.status!=='停用').map(v=>({id:v.id,name:v.name,profilePhoto:v.profilePhoto,orgId:'',number:v.id,balance:v.points}));
 return s.users.filter(u=>u.role===role&&u.status==='启用')
  .map(u=>({id:u.id,name:u.name,profilePhoto:u.profilePhoto,orgId:u.orgId,number:role==='教师端'?u.employeeNumber||u.id:u.studentNumber||u.id,balance:s.personal[u.id]?.points??0}));
}
export function allocationIssue(s:Store,u:User,r:AllocationRequest):string{
 const actor=activeUser(s,u.id);
 if(!actor||!canManageAdminPage(s,actor,'额度与兑换码'))return '当前账号没有积分分配权限。';
 if(!['教师端','学生端','访客端'].includes(r.role))return '请选择有效的账户类型。';
 if(!r.id||r.id.length>80||(s.creditAllocationBatches||[]).some(b=>b.id===r.id))return '本次分配已处理或编号无效，请刷新后核对记录。';
 if(r.note!==undefined&&(typeof r.note!=='string'||r.note.length>200))return '发放备注最多 200 字。';
 if(!Number.isFinite(r.amount)||r.amount<=0||r.amount>1000000||roundPoints(r.amount)!==r.amount)return '每人积分须大于零、不超过 1000000，最多四位小数。';
 if(!Array.isArray(r.recipientIds)||!r.recipientIds.length||r.recipientIds.length>1000||new Set(r.recipientIds).size!==r.recipientIds.length)return '请选择 1 至 1000 个不重复的账户。';
 const recipients=new Map(allocationRecipients(s,r.role).map(x=>[x.id,x]));
 if(r.recipientIds.some(id=>!recipients.has(id)))return '部分账户已停用或不存在，请重新选择。';
 for(const id of r.recipientIds){
  const balance=recipients.get(id)!.balance;
  if(!Number.isFinite(balance)||balance<0||roundPoints(balance+r.amount)>Number.MAX_SAFE_INTEGER/10000)return '部分账户余额异常或超出上限。';
 }
 if(!Number.isFinite(roundPoints(r.amount*r.recipientIds.length)))return '分配总额无效。';
 return '';
}
// Validate the entire batch before writing any wallet. A batch ID is also the retry key.
export function allocateCreditBatch(s:Store,u:User,r:AllocationRequest):Store{
 if(allocationIssue(s,u,r))return s;
 const actor=activeUser(s,u.id)!,targets=new Map(allocationRecipients(s,r.role).map(t=>[t.id,t])),time=new Date().toISOString();
 const recipients=r.recipientIds.map(id=>{const t=targets.get(id)!;return {id:t.id,name:t.name}});
 const batch:AllocationBatch={id:r.id,role:r.role,amount:r.amount,recipients,actorId:actor.id,time,total:roundPoints(r.amount*recipients.length),...(r.note?.trim()?{note:r.note.trim()}:{})};
 let next:Store={...s,creditAllocationBatches:[batch,...(s.creditAllocationBatches||[])]};
 if(r.role==='访客端'){
  const ids=new Set(r.recipientIds);
  next={...next,visitorAccounts:(s.visitorAccounts||[]).map(v=>ids.has(v.id)?{...v,points:roundPoints(v.points+r.amount),
   ledger:[{orderId:'allocation:batch:'+r.id+':'+v.id,amount:r.amount,time},...v.ledger]}:v)};
 }else{
  const personal={...s.personal};
  for(const id of r.recipientIds){
   const p=personal[id]||emptyPersonal(),stamp=nextLedgerId(p.ledger);
   personal[id]={...p,points:roundPoints(p.points+r.amount),ledger:prependLedger(p.ledger,{id:stamp,amount:r.amount,
    reason:'管理端批量分配'+(r.role==='教师端'?'教师':'学生')+'积分',walletKind:'赠送',allocationId:'batch:'+r.id+':'+id})};
  }
  next={...next,personal};
 }
 return audit(next,actor,'批量分配'+r.role+'积分 · '+recipients.length+'人 · '+batch.total+' · '+r.id);
}
