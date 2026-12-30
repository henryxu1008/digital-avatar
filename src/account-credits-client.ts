import {schoolFetch,schoolSession} from './school-session.ts';
import {requestBody} from '../shared/request-limits.mjs';
import {nextLedgerId} from './identity.ts';
import {prependLedger,ledgerIndex} from './ledger-index.ts';
// Static previews and the development demo retain their local teaching data.
import {useEffect,useState} from 'react';
import type {Store} from './identity';
export const remoteAccountCredits=!!schoolSession||import.meta.env?.PROD&&import.meta.env.VITE_STATIC_PREVIEW!=='true';
export const remoteAccountId=(id:string,role:string)=>role==='访客端'&&!schoolSession?'visitor:'+id:id;

async function request<T>(body?:object,readSignal?:AbortSignal):Promise<T>{
 const timeout=AbortSignal.timeout(30000),signal=readSignal?AbortSignal.any([timeout,readSignal]):timeout;
 const response=await schoolFetch('/api/account-credits',{method:body?'POST':'GET',credentials:'include',cache:'no-store',
  ...(body?{headers:{'Content-Type':'application/json'},body:requestBody('/api/account-credits',body)}:{}),signal});
 const data=await response.json().catch(()=>null);
 signal.throwIfAborted();
 if(!response.ok||!data)throw Object.assign(Error(data?.error||'账户积分服务暂不可用，请联系管理员。'),{status:response.status});
 return data as T;
}
export async function accountBalance(id:string){
 const result=await request<{accountId:string;balance:number;pending:boolean}>();
 if(result.accountId!==id||!Number.isFinite(result.balance)||result.balance<0)throw Error('服务端账户与当前页面不一致。');
 return {balance:result.balance,pending:result.pending};
}
export function grantAccountCredits(actorId:string,id:string,ids:string[],amount:number,note?:string,allocation?:{role:string;previous:number}){
 return request<{id:string;applied:boolean;count:number}>({action:'grant',actorId,id,ids,amount,note,...allocation});
}
export async function accountBalances(actorId:string,ids:string[]){
 const balances:{id:string;balance:number}[]=[];
 for(let i=0;i<ids.length;i+=1000){
  const result=await request<{balances:{id:string;balance:number}[]}>({action:'balances',actorId,ids:ids.slice(i,i+1000)});
  balances.push(...result.balances);
 }
 return balances;
}
export function initializeAccountCredits(actorId:string,accountId:string,amount:number){
 return request<{accountId:string;balance:number}>({action:'initialize',actorId,accountId,amount});
}
export async function accountCreditCode(actorId:string,action:'create'|'toggle'|'lookup'|'redeem'|'status',code:string,options:object={}){
 try{
  return await request<{amount?:number;published?:boolean;enabled?:boolean;uses?:number;limit?:number}>({action:'code-'+action,actorId,code,...options});
 }catch(error){
  // A lost redemption reply may be resolved through the existing user/code
  // membership proof. Never resubmit the mutation while its state is unknown.
  if(schoolSession?.active&&action==='redeem'&&!([400,401,403,409,429].includes((error as {status?:number}).status??0))){
   const receipt=await request<{redeemed:boolean}>({action:'code-receipt',actorId,code});
   if(receipt.redeemed)return {amount:undefined};
  }
  throw error;
 }
}
export type AccountLedgerEntry={id:string;amount:number;time:string;reason:string;courseId?:number};
type WalletPage={entries:AccountLedgerEntry[];truncated:boolean;next?:number[]|null};
export async function accountLedger(actorId:string,accountId=actorId){
 const action='ledger';
 if(!schoolSession)return request<WalletPage>({action,actorId,accountId});
 const entries:AccountLedgerEntry[]=[];
 const signal=schoolSession.guardRead(AbortSignal.timeout(60000));
 let before:number[]|undefined;
 do{
  const page:WalletPage=await request<WalletPage>({action,actorId,accountId,paged:true,before},signal);
  entries.push(...page.entries);
  before=page.next??undefined;
 }while(before);
 return {entries:entries.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time)),truncated:false};
}

export type CreditBatch={courseId:number;rosterVersion:number;ids:string[]};
export type CourseTransfer={id:string;previous:string|null;amount:number;batches:CreditBatch[]};
export type CourseReceipt={id:string;courseId:number;time:string;amount:number;each:number;ids:string[]};
type ReceiptPage={records:CourseReceipt[];revision:string|null;unseen:boolean;next:number};
export async function transferCourses(actorId:string,plan:CourseTransfer){
 const result=await request<{id:string;applied:boolean;count:number;receipts:{courseId:number;count:number}[]}>({
  action:'course-transfer',actorId,...plan
 });
 if(result.id!==plan.id||typeof result.applied!=='boolean'||result.receipts?.length!==plan.batches.length||
  !plan.batches.every(b=>result.receipts.some(r=>b.courseId===r.courseId&&b.ids.length===r.count)))
  throw Error('发放结果待核对，请用原编号重试。');
 return result;
}

export async function courseReceipts(actorId:string,controller:AbortSignal,seen?:string){
 const signal=schoolSession?.guardRead(controller)??controller;
 const records:CourseReceipt[]=[];
 let before:number|undefined,revision:string|null|undefined;
 for(;;){
  const page:ReceiptPage=await request<ReceiptPage>({action:'course-receipts',actorId,before,seen},signal);
  if(revision!==undefined&&page.revision!==revision)throw Error('发放记录已更新，请重新读取。');
  records.push(...page.records);
  if(!page.next)return {revision:page.revision,unseen:page.unseen,records};
  before=page.next;revision=page.revision;seen=undefined;
 }
}
export function useAccountLedger(id:string){
 const [state,setState]=useState<{id:string;entries?:AccountLedgerEntry[];truncated?:boolean;error?:string}>();
 useEffect(()=>{
  if(!remoteAccountCredits||!id)return;
  let live=true,sequence=0;
  const load=()=>{const n=++sequence;accountLedger(id).then(data=>{if(live&&n===sequence)setState({id,...data})})
   .catch(e=>{if(live&&n===sequence)setState({id,error:e instanceof Error?e.message:'积分流水读取失败。'})})};
  load();window.addEventListener('account-credits-changed',load);window.addEventListener('focus',load);window.addEventListener('online',load);
  return()=>{live=false;window.removeEventListener('account-credits-changed',load);window.removeEventListener('focus',load);window.removeEventListener('online',load)};
 },[id]);
 return state?.id===id?state:undefined;
}
export function transferAccountCredits(actorId:string,id:string,ids:string[],amount:number,note?:string){
 return request<{id:string;applied:boolean;count:number}>({action:'transfer',actorId,id,ids,amount,note});
}
export function creditsChanged(){window.dispatchEvent(new Event('account-credits-changed'))}
// Reconcile the browser's display cache with the server. This never credits the server.
export function reconcileAccountBalance(store:Store,id:string,balance:number):Store{
 const p=store.personal[id];if(!p)return store;
 const index=ledgerIndex(p.ledger);
 const deltaUnits=Math.round(balance*10000)-(index.incomeUnits-index.expenseUnits);
 if(!deltaUnits&&Math.round(p.points*10000)===Math.round(balance*10000))return store;
 const stamp=nextLedgerId(p.ledger);
 return {...store,personal:{...store.personal,[id]:{...p,points:balance,ledger:deltaUnits?
  prependLedger(p.ledger,{id:stamp,amount:deltaUnits/10000,reason:'账户余额同步（本地记录校准）'}):p.ledger}}};
}
export function useAccountBalance(id:string){
 const [state,setState]=useState<{id:string;balance?:number;pending?:boolean;error?:string}>();
 useEffect(()=>{
  if(!remoteAccountCredits||!id)return;
  let live=true,sequence=0;
  const load=()=>{const n=++sequence;accountBalance(id).then(snapshot=>{if(live&&n===sequence)setState({id,...snapshot})})
   .catch(e=>{if(live&&n===sequence)setState({id,error:e instanceof Error?e.message:'账户余额读取失败。'})})};
  load();window.addEventListener('account-credits-changed',load);window.addEventListener('focus',load);window.addEventListener('online',load);
  return()=>{live=false;window.removeEventListener('account-credits-changed',load);window.removeEventListener('focus',load);window.removeEventListener('online',load)};
 },[id]);
 return state?.id===id?state:undefined;
}

type Page<T>=import('./history-page.ts').HistoryPage<T>;
type DirectoryRow={id:string;name:string;role:string;balance:number};
type Difference=ReturnType<typeof import('./credit-governance.ts').reconciliationRows>[number];
type Rule=import('./credit-automation-engine.ts').CreditAutomationRule;
export type AutomationStatus={revision:string;rule:Rule;lastCheck?:string;issue?:string};
export type AutomationPreview={period:string;digest:string;count:number;total:number;matched:number;accounts:number;
 awards:import('./credit-automation-engine.ts').AutomationAward[]};
export type PublishedCode=import('./credit-governance.ts').CreditCode&{uses:number;version:number};
export function creditDirectory(actorId:string,page:number,role:string,term:string,signal:AbortSignal){
 return request<Page<DirectoryRow>&{accounts:number;balance:number}>({actorId,action:'credit-directory',page,role,term},schoolSession?.guardRead(signal)??signal);
}
export function creditDifferences(actorId:string,page:number,signal:AbortSignal){
 return request<Page<Difference>>({actorId,action:'credit-differences',page},schoolSession?.guardRead(signal)??signal);
}
export function reviewDifference(actorId:string,ownerId:string,fingerprint:string,reason:string){
 return request<{saved:boolean}>({actorId,action:'review-difference',ownerId,fingerprint,reason});
}
export async function publishedCodes(actorId:string,input:AbortSignal){
 const signal=schoolSession?.guardRead(input)??input,codes:PublishedCode[]=[];
 let before:number|undefined;
 do{
  const page:{codes:PublishedCode[];next:number}=await request({actorId,action:'code-list',before},signal);
  codes.push(...page.codes);
  before=page.next;
 }while(before);
 return codes;
}
export function automationStatus(actorId:string,signal:AbortSignal){
 return request<AutomationStatus>({actorId,action:'automation-status'},schoolSession?.guardRead(signal)??signal);
}
export function previewAutomationRule(actorId:string,revision:string,rule:Rule,details:{query:string;role:string;page:number},signal:AbortSignal){
 return request<AutomationPreview>({actorId,action:'automation-preview',revision,rule,details},schoolSession?.guardRead(signal)??signal);
}
export function commitAutomationRule(actorId:string,revision:string,rule:Rule,digest?:string){
 return request<AutomationStatus>({actorId,action:'automation-save',revision,rule,digest});
}

type Audience=import('./credit-allocation.ts').AllocationRole;
type ManualGrant={id:string;actorId:string;role:Audience;amount:number;note?:string;time:string;ids:string[]};
type Award=import('./credit-automation-engine.ts').AutomationAward;
type AudiencePage={rows:{id:string;name:string;role:Audience}[];pages:number;total:number;members?:{id:string;name:string;account:string}[]};
// Feed the existing recipient selector and history from the authorized school
// view. This projection is private to the workspace and is never persisted.
export async function schoolAllocationData(store:Store,history:boolean,abort:AbortSignal):Promise<Store>{
 const actorId=store.school!.userId,signal=schoolSession?.guardRead(abort)??abort;
 const users=store.users.filter(u=>u.id===actorId),visitors:NonNullable<Store['visitorAccounts']>=[];
 const groups=new Map<string,Store['classes'][number]>(),names=new Map<string,string>();
 for(let page=1;;page++){
  const data=await request<AudiencePage>({action:'credit-directory',actorId,page,role:'',term:'',allocation:!history},signal);
  const teachers=new Set<string>();
  for(const {id,name,role} of data.rows){
   names.set(id,name);
   if(role==='访客端')visitors.push({id,name,status:'启用',points:0,ledger:[]});
   else{
    users.push({id,name,role,orgId:'school',access:'普通',phone:'',status:'启用'});
    if(role==='教师端')teachers.add(id);
   }
  }
  for(const {id,name,account} of data.members??[]){
   const group:Store['classes'][number]=groups.get(id)??{id,name,orgId:'school',teacherId:'',studentIds:[] as string[]};
   if(teachers.has(account)){
    group.teacherId||=account;
    (group.teacherIds??=[]).push(account);
   }else group.studentIds.push(account);
   groups.set(id,group);
  }
  if(page>=data.pages){
   if(names.size!==data.total)throw Error('账户列表已变化，请重新读取。');
   break;
  }
 }
 const jobs:NonNullable<Store['creditDistributionJobs']>=[],batches:NonNullable<Store['creditAllocationBatches']>=[];
 let before:number|undefined;
 for(;;){
  const data=await request<{records:ManualGrant[];next:number}>({action:'credit-grants',actorId,before},signal);
  for(const {ids,time,...row} of data.records){
   const recipients=ids.map(id=>({id,name:names.get(id)??id}));
   batches.push({...row,time,recipients,total:Math.round(row.amount*10000)*ids.length/10000});
   jobs.push({...row,scopeLabel:'筛选与勾选 · '+ids.length+' 人',createdAt:time,updatedAt:time,sequence:1,
    batchIds:[row.id],recipients:recipients.map(r=>({...r,status:'success'}))});
  }
  if(!data.next)break;
  before=data.next;
 }
 const awards:Award[]=[];
 let cursor:string|undefined;
 while(history){
  const data=await request<{rows:Award[];next:string|null}>({action:'credit-grants',actorId,automatic:true,cursor},signal);
  awards.push(...data.rows);
  if(!data.next)break;
  cursor=data.next;
 }
 return {...store,users,visitorAccounts:visitors,classes:[...groups.values()],creditDistributionJobs:jobs,
  creditAllocationBatches:batches,creditAutomationAwards:awards};
}
