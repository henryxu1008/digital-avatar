// Test-only sibling of the real runner. Hold a wallet refresh in React's
// concurrent render, or observe the first microtask after it commits.
import {startTransition,Suspense,useEffect,useLayoutEffect,useState,type ComponentProps} from 'react';
import {StudioTaskRunner as Runner} from '../src/studio-task-runner';
import {reconcileAccountBalance} from '../src/account-credits-client';
import {flushLearningWrites,isCurrentStore} from '../src/local-persistence';

type Probe={balance:number;suspend:boolean;ready:()=>void;reject:(error:unknown)=>void};
const hold=new Promise<never>(()=>{});

function WalletGate({store,user,pending}:Pick<ComponentProps<typeof Runner>,'store'|'user'>&{pending?:Probe}){
 const points=store.personal[user.id]?.points;
 useLayoutEffect(()=>{
  if(!pending||pending.balance!==points||pending.suspend)return;
  // Capture writes already queued at this boundary. The test reads their
  // committed value from persistent storage after the transaction finishes.
  queueMicrotask(()=>{
   if(!isCurrentStore(store))return pending.reject(Error('wallet refresh was not queued during the commit'));
   flushLearningWrites().then(pending.ready,pending.reject);
  });
 },[store,points,pending]);
 if(pending?.suspend&&points===pending.balance){
  pending.ready();
  throw hold;
 }
 return null;
}

export function StudioTaskRunner(props:ComponentProps<typeof Runner>){
 const {store,user,setStore}=props;
 const [probe,setProbe]=useState<Probe>();
 useEffect(()=>{
  const refresh=(event:Event)=>{
   const next=(event as CustomEvent<Probe>).detail;
   startTransition(()=>{
    setProbe(next);
    setStore(s=>reconcileAccountBalance(s,user.id,next.balance));
   });
  };
  window.addEventListener('test-wallet-refresh',refresh);
  return ()=>window.removeEventListener('test-wallet-refresh',refresh);
 },[user.id,setStore]);
 return <><Runner {...props}/><Suspense fallback={null}><WalletGate pending={probe} store={store} user={user}/></Suspense></>;
}
