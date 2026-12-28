import {useEffect,useMemo,useRef,useState} from 'react';
import type {Ledger,Store,User} from './identity';
import {scopedLedgerTotals} from './identity';
import type {ReactNode} from 'react';
import type {HistoryPage} from './history-page';
import {historyTotal,visitAccountHistory} from './account-history';
import {filterHistory,readHistoryPage} from './history-page';
import type {HistorySource} from './history-page';

type Read<T>=(signal:AbortSignal)=>Promise<T>;

// A changed query has no visible data until its own request completes. This
// also covers the render between an account change and effect cleanup.
export function useHistoryRead<T>(request:Read<T>|undefined){
 const [state,setState]=useState<{request:Read<T>;data?:T;failed?:boolean}>();
 const [attempt,retry]=useState(0);
 useEffect(()=>{
  setState(undefined);
  if(!request)return;
  const controller=new AbortController(),{signal}=controller;
  void request(signal).then(data=>{
   if(!signal.aborted)setState({request,data});
  },()=>{
   if(!signal.aborted)setState({request,failed:true});
  });
  return ()=>controller.abort();
 },[request,attempt]);
 const active=request&&request===state?.request?state:undefined;
 return {data:active?.data,failed:active?.failed,loading:!!request&&!active,retry:()=>retry(n=>n+1)};
}

export function HistoryReadStatus({loading,failed,retry}:{loading:boolean;failed?:boolean;retry:()=>void}){
 if(failed)return <p role="alert">记录读取失败。 <button type="button" onClick={retry}>重试</button></p>;
 return loading?<p role="status" className="muted">加载中…</p>:null;
}

export function useHistoryPage<T>(source:HistorySource<T>|undefined,page:number,total?:number){
 const count=useRef<{source:HistorySource<T>;value:number}|undefined>(undefined);
 const request=useMemo(()=>source?async(signal:AbortSignal)=>{
  const known=total??(count.current?.source===source?count.current.value:undefined);
  const result=await readHistoryPage(source,page,known,signal);
  if(!signal.aborted)count.current={source,value:result.total};
  return result;
 }:undefined,[source,page,total]);
 useEffect(()=>()=>{count.current=undefined},[source]);
 return useHistoryRead(request);
}

export function useLedgerPage(store:Store,user:User,page:number,enabled:boolean,course:string,direction:string,query:string,scope:'personal'|'class',size?:number){
 const term=query.trim(),filtered=course!=='全部'||direction!=='全部'||!!term;
 const source=useMemo(()=>{
  if(!enabled)return;
  const selection=scope==='class'&&user.role==='管理端'?undefined:scope;
  const ledger:HistorySource<Ledger>=(visit,signal,offset)=>visitAccountHistory(store,user,'ledger',
   (row,owner)=>visit(scope==='class'?{...row,ownerId:owner}:row),signal,{scope:selection,offset,term:scope==='personal'?term:undefined});
  if(!filtered)return ledger;
  const names=scope==='class'?new Map(store.users.map(u=>[u.id,u.name])):undefined;
  return filterHistory(ledger,l=>{
   const id=l.courseId??l.grantCourseId;
   return (course==='全部'||(course==='未关联'?!id:String(id)===course))&&
    (direction==='全部'||(direction==='收入'?l.amount>0:l.amount<0))&&
    (!term||(names?[l.reason,names.get(l.ownerId||''),l.ownerId].join(' '):l.reason).includes(term));
  });
 },[store,user,course,direction,term,scope,enabled,filtered]);
 return useHistoryPage(source,page,enabled&&!filtered?(size??historyTotal(store,user,'ledger',scope)):undefined);
}

export function ScopedLedgerPage({store,user,page,course,direction,query,children}:{
 store:Store;user:User;page:number;course:string;direction:string;query:string;
 children:(items:HistoryPage<Ledger>,totals:ReturnType<typeof scopedLedgerTotals>,status:ReactNode)=>ReactNode;
}){
 const totals=useMemo(()=>scopedLedgerTotals(store,user),[store,user]);
 const history=useLedgerPage(store,user,page,true,course,direction,query,'class',totals.count);
 return children(history.data??{rows:[],total:0,current:1,pages:1},totals,history.failed||history.loading?<HistoryReadStatus {...history}/>:null);
}
