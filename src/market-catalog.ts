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
