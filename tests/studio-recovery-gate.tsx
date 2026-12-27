// Test-only sibling of the real runner. Hold a wallet refresh in React's
// concurrent render, or observe the first microtask after it commits.
import {startTransition,Suspense,useEffect,useLayoutEffect,useState,type ComponentProps} from 'react';
import {StudioTaskRunner as Runner} from '../src/studio-task-runner';
import {reconcileAccountBalance} from '../src/account-credits-client';
import {STORE_KEY} from '../src/identity';

type Probe={balance:number;suspend:boolean;ready:(points:number)=>void};
const hold=new Promise<never>(()=>{});

function WalletGate({points,pending}:{points:number;pending?:Probe}){
 useLayoutEffect(()=>{
  if(!pending||pending.balance!==points||pending.suspend)return;
  queueMicrotask(()=>pending.ready(JSON.parse(localStorage.getItem(STORE_KEY)!).personal.S001.points));
 },[points,pending]);
 if(pending?.suspend&&points===pending.balance){
  pending.ready(points);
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
 return <><Runner {...props}/><Suspense fallback={null}><WalletGate pending={probe} points={store.personal[user.id]?.points}/></Suspense></>;
}
