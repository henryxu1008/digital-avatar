import {requestBody} from '../shared/request-limits.mjs';
import {nextLedgerId} from './identity.ts';
import {prependLedger,ledgerIndex} from './ledger-index.ts';
// Static previews and the development demo retain their local teaching data.
import {useEffect,useState} from 'react';
import type {Store} from './identity';
export const remoteAccountCredits=import.meta.env?.PROD&&import.meta.env.VITE_STATIC_PREVIEW!=='true';
export const remoteAccountId=(id:string,role:string)=>role==='访客端'?'visitor:'+id:id;

async function request<T>(body?:object):Promise<T>{
 const response=await fetch('/api/account-credits',{method:body?'POST':'GET',credentials:'include',cache:'no-store',
  ...(body?{headers:{'Content-Type':'application/json'},body:requestBody('/api/account-credits',body)}:{}),signal:AbortSignal.timeout(30000)});
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data)throw Error(data?.error||'账户积分服务暂不可用，请联系管理员。');
 return data as T;
}
export async function accountBalance(id:string){
 const result=await request<{accountId:string;balance:number;pending:boolean}>();
 if(result.accountId!==id||!Number.isFinite(result.balance)||result.balance<0)throw Error('服务端账户与当前页面不一致。');
 return {balance:result.balance,pending:result.pending};
}
export function grantAccountCredits(actorId:string,id:string,ids:string[],amount:number,note?:string){
 return request<{id:string;applied:boolean;count:number}>({action:'grant',actorId,id,ids,amount,note});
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
export function accountCreditCode(actorId:string,action:'create'|'toggle'|'lookup'|'redeem'|'status',code:string,options:object={}){
 return request<{amount?:number;published?:boolean;enabled?:boolean;uses?:number;limit?:number}>({action:'code-'+action,actorId,code,...options});
}
export type AccountLedgerEntry={id:string;amount:number;time:string;reason:string;courseId?:number};
export function accountLedger(actorId:string,accountId=actorId){
 return request<{entries:AccountLedgerEntry[];truncated:boolean}>({action:'ledger',actorId,accountId});
}
export function useAccountLedger(id:string){
 const [state,setState]=useState<{id:string;entries?:AccountLedgerEntry[];truncated?:boolean;error?:string}>();
 useEffect(()=>{
  if(!remoteAccountCredits||!id)return;
  let live=true,sequence=0;
  const load=()=>{const n=++sequence;accountLedger(id).then(data=>{if(live&&n===sequence)setState({id,...data})})
   .catch(e=>{if(live&&n===sequence)setState({id,error:e instanceof Error?e.message:'积分流水读取失败。'})})};
  load();window.addEventListener('account-credits-changed',load);window.addEventListener('focus',load);
  return()=>{live=false;window.removeEventListener('account-credits-changed',load);window.removeEventListener('focus',load)};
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
  load();window.addEventListener('account-credits-changed',load);window.addEventListener('focus',load);
  return()=>{live=false;window.removeEventListener('account-credits-changed',load);window.removeEventListener('focus',load)};
 },[id]);
 return state?.id===id?state:undefined;
}
