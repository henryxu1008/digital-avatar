import {useEffect,useMemo,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store} from './identity.ts';
import {marketEnabled} from './service-market-route.ts';
import {marketRequest} from './service-market-client.ts';
import {projectMarket,type WorkspaceState} from './market-workspace-data.ts';
import {acknowledgePurchases} from './market-purchase.ts';
import {schoolSession} from './school-session.ts';

const refreshEvent='market-workspace-refresh';
export const refreshMarket=()=>window.dispatchEvent(new Event(refreshEvent));
export const visitorCommand=(body:Record<string,unknown>,signal?:AbortSignal)=>marketRequest(body,'/api/market/visitor',signal);
export const marketAPI=(visitor:boolean)=>visitor?'/api/market/public':'/api/market';

export function useMarketCatalog(store:Store,userId?:string,_setStore?:Dispatch<SetStateAction<Store>>){
 type Snapshot={userId?:string;state:WorkspaceState;balance?:number};
 const [current,set]=useState<Snapshot>();
 useEffect(()=>{
  if(!marketEnabled)return;
  const life=new AbortController();
  let read:AbortController|undefined,timer:number|undefined;
  const clear=()=>{read?.abort();window.clearTimeout(timer)};
  const stop=()=>{clear();set(undefined)};
  async function update(){
   clear();
   if(document.hidden||!navigator.onLine){stop();return}
   read=new AbortController();
   const guard=AbortSignal.any([read.signal,life.signal]);
   const signal=userId&&schoolSession?.active?schoolSession.guardRead(guard):guard;
   try{
    const state:WorkspaceState=await marketRequest({action:'state',actorId:userId,workspace:true},marketAPI(!userId),signal);
    if(userId&&state.actor?.sub!==userId||!Array.isArray(state.items)||!Array.isArray(state.calls)||!Array.isArray(state.charges)||!state.counts)throw Error();
    const balance=!userId&&state.actor?(await marketRequest({action:'balance',actorId:state.actor.sub},marketAPI(true),signal).catch(()=>undefined))?.points:undefined;
    signal.throwIfAborted();
    set({state,userId,balance});
    void acknowledgePurchases(state).catch(()=>{});
   }catch{if(!guard.aborted)set(undefined)}
   if(!guard.aborted)timer=window.setTimeout(update,15000);
  }
  for(const event of ['online','offline','focus','pageshow',refreshEvent])window.addEventListener(event,update,{signal:life.signal});
  document.addEventListener('visibilitychange',update,{signal:life.signal});
  window.addEventListener('pagehide',stop,{signal:life.signal});
  void update();
  return ()=>{life.abort();clear()};
 },[userId]);
 return useMemo(()=>marketEnabled&&current&&current.userId===userId?
  projectMarket(store,current.state,!userId,current.balance):store,[store,current,userId]);
}

type MarketChange={title?:string;archived?:boolean};
export async function readMarketMessages(view:import('./market-workspace-data.ts').Workspace,room:string,start:number,size:number,signal:AbortSignal){
 const row=view.state.calls.find(r=>r.conversationId===room),actor=view.state.actor;
 if(!row||!actor)throw Error();
 const page=await marketRequest({action:'room-history',actorId:actor.sub,id:row.id,version:row.version,
  conversationId:room,revision:row.revision,start,size},marketAPI(view.visitor),signal);
 if(!Array.isArray(page.messages)||page.messages.length!==size)throw Error();
 return page.messages;
}

export type MarketRequestStatus=Pick<import('./service-market-client.ts').MarketCall,'id'|'version'|'requestId'|'taskId'|'conversationId'|'revision'|'status'>&{total:number;after:number};
export async function readMarketRequestStatus(view:import('./market-workspace-data.ts').Workspace,entryKey:string,requestId:string,signal:AbortSignal):Promise<MarketRequestStatus>{
 const actor=view.state.actor,product=view.state.items.find(p=>'unified:'+p.id+':'+p.version===entryKey);
 if(!actor||!product||product.state!=='live'||view.state.paused)throw Error();
 const row=await marketRequest({action:'request-status',actorId:actor.sub,id:product.id,version:product.version,requestId},marketAPI(view.visitor),signal);
 signal.throwIfAborted();
 if(row.requestId!==requestId||row.id!==product.id||row.version!==product.version||
  typeof row.taskId!=='string'||typeof row.conversationId!=='string'||
  !Number.isSafeInteger(row.revision)||row.revision<1||!Number.isSafeInteger(row.total)||row.total<1||
  !Number.isSafeInteger(row.after)||row.after<0||row.after>=row.total||
  !['queued','running','uncertain','failed','completed'].includes(row.status))throw Error();
 return row;
}
export async function searchMarketMessages(view:import('./market-workspace-data.ts').Workspace,owner:string,term:string,signal:AbortSignal){
 const actor=view.state.actor;
 if(!actor||owner!==(view.visitor?'visitor:'+actor.sub:actor.sub))throw Error();
 const page=await marketRequest({action:'room-search',actorId:actor.sub,term},marketAPI(view.visitor),signal);
 if(!Array.isArray(page.rooms))throw Error();
 return new Set<string>(page.rooms);
}

export async function saveMarketPreference(store:Store,principal:import('./market-conversations.ts').MarketPrincipal,room:string,change:MarketChange){
 const {marketWorkspace,workspacePrincipal}=await import('./market-workspace-data.ts');
 const view=marketWorkspace(store),actor=view&&workspacePrincipal(view,principal);
 const row=view?.state.calls.find(r=>r.conversationId===room);
 if(!view||!actor||!row?.preferenceRevision)throw Error();
 const {fingerprintOf,reserveOperation}=await import('./operation-receipt.ts');
 const body={action:'room-preference',actorId:actor.sub,id:row.id,version:row.version,
  conversationId:room,preferenceRevision:row.preferenceRevision,...change};
 const pending=await reserveOperation('market-room:'+await fingerprintOf([actor.role,body]));
 try{
  const ack=await marketRequest({...body,requestId:pending.id},marketAPI(view.visitor));
  if(ack.requestId!==pending.id||ack.conversationId!==room||ack.preferenceRevision!==row.preferenceRevision+1)throw Error();
  await pending.confirm();
 }finally{refreshMarket()}
}

// Keep the existing history status and editor. A failed rename leaves the text
// editable. Retry re-reads the server to resolve a lost acknowledgement.
export function useMarketRoomEdit(store:Store,principal:import('./market-conversations.ts').MarketPrincipal,
 local:(id:string,change:MarketChange)=>void){
 const [failed,setFailed]=useState(false);
 async function update(id:string,change:MarketChange){
  if(!marketEnabled){local(id,change);return true}
  setFailed(false);
  try{await saveMarketPreference(store,principal,id,change);return true}
  catch{setFailed(true);return false}
 }
 return {update,failed,retry:()=>{setFailed(false);refreshMarket()}};
}
