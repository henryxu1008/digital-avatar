import {prependLedger} from './ledger-index.ts';
import {randomId} from './random-id.ts';
import {nextLedgerId,activeUser,audit,emptyPersonal,roundPoints,type Store,type User} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {defaultCreditAutomation,automationRuleIssues,planCreditAutomation,type AutomationSnapshot,type CreditAutomationRule,type AutomationAward} from './credit-automation-engine.ts';

export function courseSchedule({id,courseGroupId,name,classId,teachingStatus,teachingStartDate,teachingEndDate}:Store['courses'][number]){
 return {id,courseGroupId,name,classId,teachingStatus,teachingStartDate,teachingEndDate};
}
export function automationSnapshot(s:Store,courses?:AutomationSnapshot['courses']):AutomationSnapshot{
 return {
  users:s.users.filter(u=>u.role==='教师端'||u.role==='学生端').map(({id,name,role,status,major,createdAt})=>({id,name,role,status,major,createdAt})),
  visitors:(s.visitorAccounts||[]).map(({id,name,status,createdAt})=>({id,name,status,createdAt})),
  classes:s.classes.map(({id,teacherId,teacherIds,studentIds})=>({id,teacherId,teacherIds,studentIds})),
  courses:courses??s.courses.map(courseSchedule)
 };
}
export const automationRule=(s:Store)=>s.creditAutomationRule||defaultCreditAutomation();
function authorize(s:Store,u:User){
 const a=activeUser(s,u.id);
 if(!a||!canManageAdminPage(s,a,'额度与兑换码'))throw Error('当前账号没有积分规则管理权限。');
 return a;
}
export function saveAutomationRule(s:Store,u:User,rule:CreditAutomationRule,expected:string):Store{
 const a=authorize(s,u);
 if(automationRule(s).version!==expected)throw Error('规则已更新，请重新载入后修改。');
 const issues=automationRuleIssues(rule);
 if(issues.length)throw Error(issues.join(' '));
 return audit({...s,creditAutomationActorId:a.id,creditAutomationRule:{...rule,version:randomId()}},a,'更新自动积分发放规则');
}
// Validate the entire set before changing wallets. Stable award IDs also protect imports from retries.
export function applyAutomationAwards(s:Store,u:User,awards:AutomationAward[]):Store{
 const actor=authorize(s,u),known=new Set((s.creditAutomationAwards||[]).map(a=>a.id));
 const pending=awards.filter(a=>!known.has(a.id));
 if(!pending.length)return s;
 if(new Set(pending.map(a=>a.id)).size!==pending.length)throw Error('发放记录编号重复。');
 const personal={...s.personal},visitors=(s.visitorAccounts||[]).map(v=>({...v})),users=new Map(s.users.map(x=>[x.id,x]));
 for(const a of pending){
  if(!a.id.startsWith('auto:')||!Number.isFinite(a.amount)||a.amount<=0||!Number.isSafeInteger(Math.round(a.amount*10000))||roundPoints(a.amount)!==a.amount||!Number.isFinite(Date.parse(a.createdAt)))throw Error('发放记录无效。');
  if(a.role==='访客端'){
   const v=visitors.find(x=>x.id===a.accountId&&x.status!=='停用');
   if(!v||!Number.isFinite(v.points)||v.points<0||!Number.isFinite(v.points+a.amount)||v.points+a.amount>Number.MAX_SAFE_INTEGER/10000)throw Error('访客账户已停用或余额异常。');
   if(v.ledger.some(l=>l.orderId===a.id))continue;
   v.points=roundPoints(v.points+a.amount);v.ledger=[{orderId:a.id,amount:a.amount,time:a.createdAt},...v.ledger];
  }else{
   const user=users.get(a.accountId),p=personal[a.accountId]||emptyPersonal();
   if(!user||user.status!=='启用'||user.role!==a.role||!Number.isFinite(p.points)||p.points<0||!Number.isFinite(p.points+a.amount)||p.points+a.amount>Number.MAX_SAFE_INTEGER/10000)throw Error('账户已停用或余额异常。');
   if(p.ledger.some(l=>l.allocationId===a.id))continue;
   const id=nextLedgerId(p.ledger);
   personal[a.accountId]={...p,points:roundPoints(p.points+a.amount),ledger:prependLedger(p.ledger,{id,amount:a.amount,reason:'自动积分 · '+a.lines.map(l=>l.label).join('、').slice(0,200),walletKind:'赠送',allocationId:a.id})};
  }
 }
 return audit({...s,personal,visitorAccounts:visitors,creditAutomationAwards:[...pending,...(s.creditAutomationAwards||[])]},actor,'自动积分入账 · '+pending.length+' 笔');
}
export function runLocalAutomation(s:Store,u:User,now=new Date(),courses?:AutomationSnapshot['courses']):Store{
 if(s.creditAutomationRemote?.enabled)throw Error('服务端调度已启用，请刷新服务端状态并同步凭据。');
 const rule=automationRule(s);
 if(!rule.enabled)throw Error('请先保存并启用自动发放规则。');
 const plan=planCreditAutomation(automationSnapshot(s,courses),rule,s.creditAutomationAwards||[],now);
 if(plan.issues.length)throw Error(plan.issues.join(' '));
 return applyAutomationAwards(s,u,plan.awards);
}
