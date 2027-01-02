import {marketMediaIntent,textOnlyMarketNotice} from '../shared/market-media-intent.ts';
import {checkTaskCursor} from './task-stream.ts';
import {waitForAccount} from './course-ai-gateway.ts';
import type {MarketTask} from './service-market-client.ts';
import {getMany,update} from 'idb-keyval';
import {teachingDrafts} from './remote-teaching/draft-store.ts';
import {marketRequest,MarketError} from './service-market-client.ts';
import {workspaceKey,workspacePrincipal,type Workspace} from './market-workspace-data.ts';
import type {MarketPrincipal} from './market-conversations.ts';

type Intent={id:string;digest:string;created:number};
export class PendingPurchase extends Error{
 readonly requestId:string;
 constructor(id:string){super('上次请求尚未确认，请先核对原请求及服务记录。');this.requestId=id}
}
export async function reservePurchase(scope:string,body:object,originalId:string=crypto.randomUUID()){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)));
 const digest=btoa(String.fromCharCode(...new Uint8Array(bytes)));
 let chosen:Intent|undefined;
 // One atomic IndexedDB read-modify-write, including across tabs. Keep only
 // the opaque id and fingerprint. Loss of storage must not issue a new debit.
 await update<Intent>(scope,prior=>{
  if(prior&&prior.digest!==digest)throw new PendingPurchase(prior.id);
  chosen=prior??{id:originalId,digest,created:Date.now()};
  return chosen;
 },teachingDrafts);
 const selected=chosen!;
 return {id:selected.id,created:selected.created,complete:()=>finishPurchase(scope,selected.id)};
}
export async function finishPurchase(scope:string,id:string){
 await update<Intent|undefined>(scope,prior=>prior?.id===id?undefined:prior,teachingDrafts);
}
const scopeOf=(role:string,sub:string,key:string)=>JSON.stringify(['market-purchase-v1',role,sub,key]);

export async function purchase(view:Workspace,principal:MarketPrincipal,key:string,sessionId:string|undefined,
 text:string,signal:AbortSignal,onReserved?:(id:string)=>void){
 const actor=workspacePrincipal(view,principal);
 const product=view.state.items.find(p=>workspaceKey(p)===key&&p.state==='live');
 if(!actor||view.visitor&&!actor.permissions.includes('invoke'))throw Error('未获得该服务的调用授权。');
 if(!product||view.state.paused)throw Error('服务已下架或授权已失效。');
 if(marketMediaIntent(text))throw Error(textOnlyMarketNotice);
 const {id,version}=product;
 const previous=sessionId&&!sessionId.startsWith('draft:')?
  view.state.calls.find(c=>c.conversationId===sessionId&&workspaceKey(c)===key):undefined;
 if(sessionId&&!sessionId.startsWith('draft:')&&!previous)throw Error('会话已更新，请重新打开后核对。');
 if(previous&&!['completed','failed'].includes(previous.status))throw Error('原任务仍在处理，请先核对结果。');
 const body={action:'invoke',actorId:actor.sub,id,version,text:text.trim(),
  ...(previous?{conversationId:previous.conversationId,expectedRevision:previous.revision}:
   {expectedCallCount:view.state.counts[id+'/'+version]??0})};
 signal.throwIfAborted();
 const scope=scopeOf(actor.role,actor.sub,key),url=view.visitor?'/api/market/public':'/api/market';
 let intent;
 try{
  intent=await reservePurchase(scope,body);
 }catch(error){
  if(!(error instanceof PendingPurchase))throw error;
  // The prior tab may have closed before dispatch, or the receipt may have
  // fallen out of the recent list. Never expire or replace an unproven id.
  const requestId=error.requestId;
  const prior=await marketRequest({action:'resolve-invoke',actorId:actor.sub,id,version,requestId},url,signal);
  if(prior.requestId!==requestId||prior.id!==id||prior.version!==version||
     typeof prior.cancelled!=='boolean'||!prior.cancelled&&prior.revoked!==true&&
      (typeof prior.taskId!=='string'||typeof prior.conversationId!=='string'))
   throw Error('原请求核对失败，请重试。');
  await finishPurchase(scope,requestId);
  if(prior.revoked===true)throw Error('原请求已撤权，本次没有发送。请核对后再提交。');
  if(!prior.cancelled)throw Error('已确认原请求被受理，本次没有重复发送。请先核对原会话和服务记录。');
  signal.throwIfAborted();
  intent=await reservePurchase(scope,body);
 }
 onReserved?.(intent.id);
 signal.throwIfAborted();
 try{
  const receipt=await marketRequest({...body,requestId:intent.id},url,signal);
  if(receipt.requestId!==intent.id||receipt.id!==id||receipt.version!==version||
    typeof receipt.taskId!=='string'||typeof receipt.conversationId!=='string'||
    previous&&receipt.conversationId!==previous.conversationId)throw Error('请重新核对原任务回执。');
  // The durable task now owns recovery. Completion, failure and interrupted
  // streams are all read by task id and never submitted to the model again.
  await intent.complete();
  return receipt as {requestId:string;conversationId:string;taskId:string};
 }catch(error){
  if(error instanceof MarketError&&[400,401,403,404,409,410].includes(error.status))await intent.complete();
  throw error;
 }
}

// After a lost HTTP response, a fresh authorized projection can acknowledge
// the exact accepted id even on a subsequent page load.
export async function acknowledgePurchase(actor:NonNullable<Workspace['state']['actor']>,receipt:{requestId:string;id:string;version:number}){
 await finishPurchase(scopeOf(actor.role,actor.sub,workspaceKey(receipt)),receipt.requestId);
}
export async function acknowledgePurchases(view:Workspace['state']){
 const {actor,calls}=view;
 if(!actor)return;
 const ids=new Map<string,Set<string>>();
 for(const c of calls){
  const scope=scopeOf(actor.role,actor.sub,workspaceKey(c));
  const set=ids.get(scope)??new Set<string>();set.add(c.requestId);ids.set(scope,set);
 }
 if(!ids.size)return;
 const scopes=[...ids.keys()];
 const pending=await getMany<Intent|undefined>(scopes,teachingDrafts);
 await Promise.all(pending.map((row,i)=>row&&ids.get(scopes[i])?.has(row.id)?finishPurchase(scopes[i],row.id):undefined));
}

// Waiting is interruptible, whereas the accepted task and its receipt survive
// closing the tab. Network recovery only requests subsequent task events.
export async function waitForMarketTask(view:Workspace,receipt:{requestId:string;taskId:string;conversationId:string},
 signal:AbortSignal,onDelta:(text:string)=>void){
 const actorId=view.state.actor?.sub;
 if(!actorId)throw Error('请重新核对市场身份。');
 let after=0,failures=0;
 for(;;){
  signal.throwIfAborted();
  let task:MarketTask&{requestId:string};
  try{
   task=await marketRequest({action:'task',actorId,taskId:receipt.taskId,after},
    view.visitor?'/api/market/public':'/api/market',signal);
   signal.throwIfAborted();
   if(task.requestId!==receipt.requestId||task.conversationId!==receipt.conversationId)throw Error('服务回执不一致。');
   checkTaskCursor(task,receipt.taskId,after);
  }catch(error){
   signal.throwIfAborted();
   if(error instanceof MarketError&&error.status<500&&![408,429].includes(error.status))throw error;
   if(++failures>5)throw Error('连接中断，请从原会话核对结果。');
   await waitForAccount(250*2**(failures-1),signal);
   continue;
  }
  if(task.status==='revoked')throw Error('该服务已撤权。');
  failures=0;
  for(const e of task.events)if(e.kind==='delta')onDelta(e.text);
  after=task.lastSeq;
  if(task.status==='completed')return task;
  if(task.status==='failed')throw Error('生成失败，请核对服务记录。');
  if(task.status==='uncertain')throw Error('正在核对费用与结果，请勿重复提交。');
  await waitForAccount(400,signal);
 }
}
