import {schoolSession,schoolFetch} from './school-session.ts';
import {useEffect,useState} from 'react';

export const PAYMENT_CONFIG_KEY='digital-avatar-demo-payment-config';
export const DEFAULT_POINTS_PER_YUAN=100;
export const validPointBasis=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=1&&n<=100000;
export function readLocalPointBasis(storage:Pick<Storage,'getItem'>):number|undefined{
 try{
  const raw=storage.getItem(PAYMENT_CONFIG_KEY);
  if(!raw)return DEFAULT_POINTS_PER_YUAN;
  const config=JSON.parse(raw);
  const value=config?.custom?.pointsPerYuan;
  return validPointBasis(value)?value:undefined;
 }catch{return undefined}
}
const remote=!!schoolSession||import.meta.env?.VITE_PAYMENT_SERVICE==='true'||(import.meta.env?.PROD&&import.meta.env?.VITE_STATIC_PREVIEW!=='true');
export function usePlatformPointBasis(){
 const [basis,setBasis]=useState<number|undefined>(()=>remote?undefined:readLocalPointBasis(localStorage));
 const [loading,setLoading]=useState(remote),[error,setError]=useState(''),[revision,refresh]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  async function load(){
   setError('');
   if(!remote){
    const n=readLocalPointBasis(localStorage);setBasis(n);setLoading(false);
    if(n===undefined)setError('平台积分兑换比例无效，请检查支付与充值设置。');
    return;
   }
   setLoading(true);setBasis(undefined);
   try{
    const res=await schoolFetch('/api/payments',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'pricing-basis'}),signal:controller.signal});
    const data=await res.json();const n=data?.pointsPerYuan;
    if(!res.ok||!validPointBasis(n))throw Error('无法读取平台兑换比例，请检查模型管理权限和服务连接。');
    if(!controller.signal.aborted)setBasis(n);
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'平台兑换比例读取失败。')}
   finally{if(!controller.signal.aborted)setLoading(false)}
  }
  void load();
  const changed=(e:StorageEvent)=>{if(e.key===PAYMENT_CONFIG_KEY)refresh(v=>v+1)};
  const focused=()=>{if(remote)refresh(v=>v+1)};
  window.addEventListener('storage',changed);window.addEventListener('focus',focused);
  return()=>{controller.abort();window.removeEventListener('storage',changed);window.removeEventListener('focus',focused)};
 },[revision]);
 return {basis,loading,error,refresh:()=>refresh(v=>v+1)};
}
