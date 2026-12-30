import {useCallback,useEffect,useRef,useState} from 'react';
import './market-open-grants.css';

type Props={id?:string;version?:number;request:(body:Record<string,unknown>)=>Promise<any>};
type Grant={id:string;name:string;version:number;ref:string;expires:number;revoked:number|null;
 used:number;limit:number;suffix:string;requestId:string;webhook:number};

export function MarketOpenGrants({id,version,request}:Props){
 const [grants,setGrants]=useState<Grant[]>([]),[enabled,setEnabled]=useState<boolean>();
 const [name,setName]=useState(''),[limit,setLimit]=useState(10),[consent,setConsent]=useState(false);
 const [secret,setSecret]=useState<{ref:string;value:string}>(),[message,setMessage]=useState('');
 const [unavailable,setUnavailable]=useState(false);
 const pending=useRef<Record<string,unknown>|undefined>(undefined);
 const [busy,setBusy]=useState(false),loading=useRef(0);
 const reload=useCallback(async()=>{
  const current=++loading.current;
  try{
   const result=await request({action:'open-list'});
   if(current!==loading.current)return;
   setUnavailable(false);setEnabled(result.configured);setGrants(result.grants);
   setSecret(key=>result.grants.some((g:Grant)=>g.ref===key?.ref&&!g.revoked&&g.expires>Date.now())?key:undefined);
   if(pending.current&&result.grants.some((g:Grant)=>g.requestId===pending.current?.requestId)){
    pending.current=undefined;setConsent(false);
    setMessage('授权已生成，凭据无法再次显示。请撤销后重新授权。');
   }
  }catch{
   if(current===loading.current){setSecret(undefined);setUnavailable(true)}
  }
 },[request]);
 useEffect(()=>{
  if(busy)return;
  let checking=false;
  const refresh=async()=>{
   if(checking||document.hidden)return;
   checking=true;
   try{await reload()}finally{checking=false}
  };
  window.addEventListener('online',refresh);
  window.addEventListener('focus',refresh);
  const timer=window.setInterval(refresh,15000);
  void refresh();
  return ()=>{
   loading.current++;window.clearInterval(timer);
   window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh);
  };
 },[reload,busy]);
 async function grant(){
  if(busy||!consent)return;
  setBusy(true);setMessage('');setSecret(undefined);
  const action=pending.current??={action:'open-grant',requestId:crypto.randomUUID(),id,version,name,limit,consent};
  try{
   const result=await request(action);
   pending.current=undefined;setConsent(false);
   if(result.value)setSecret({ref:result.grant.ref,value:result.value});
   else setMessage('授权已生成，凭据无法再次显示。请撤销后重新授权。');
  }catch(error){
   const status=(error as {status?:number}).status??0;
   if(status>=400&&status<500){pending.current=undefined;setMessage((error as Error).message)}
   else setMessage('授权结果待核对，请联网后刷新或重试原申请。');
  }finally{setBusy(false)}
 }
 async function revoke(ref:string){
  if(busy)return;
  setBusy(true);setMessage('');
  if(secret?.ref===ref)setSecret(undefined);
  try{await request({action:'open-revoke',ref});setMessage('已撤销授权。')}
  catch{setMessage('撤销结果待核对，请联网后刷新。')}
  finally{setBusy(false)}
 }
 const locked=busy||!!pending.current;
 const rows=grants.filter(g=>!id||g.id===id&&g.version===version);
 return <section className="market-grants">
  <h3>开放应用授权</h3>
  {enabled===false&&<p>本站尚未启用开放平台。</p>}
  {enabled&&id&&<>
   <label>应用名称<input maxLength={60} disabled={locked} value={name} onChange={e=>setName(e.target.value)}/></label>
   <label>最多请求次数<input type="number" min={1} max={1000} value={limit} disabled={locked}
    onChange={e=>setLimit(Number(e.target.value))}/></label>
   <label><input type="checkbox" disabled={locked} checked={consent} onChange={e=>setConsent(e.target.checked)}/>
    我同意该应用在 24 小时内调用此版本，按商品费率从我的账户扣除积分。</label>
   <button type="button" disabled={busy||!name.trim()||!consent||!Number.isInteger(limit)||limit<1||limit>1000}
    onClick={()=>void grant()}>{pending.current?'重试原申请':'授权并生成凭据'}</button>
   {secret&&<div>
    <label>凭据仅显示一次，请妥善保存。<input value={secret.value} readOnly onFocus={e=>e.target.select()}/></label>
    <button type="button" onClick={()=>setSecret(undefined)}>关闭显示</button>
   </div>}
  </>}
  <button type="button" disabled={busy} onClick={()=>{setMessage('');void reload()}}>刷新授权</button>
  {unavailable&&<p role="alert">无法核对授权，请联网后刷新。</p>}
  {message&&<p role="status">{message}</p>}
  {enabled&&!rows.length&&<p>暂无应用授权。</p>}
  {rows.map(g=><div key={g.ref}>
   <strong>{g.name}</strong> · {g.id} v{g.version} · …{g.suffix} · {g.used}/{g.limit}
   <span>{new Date(g.expires).toLocaleString()}</span>
   {g.revoked?<span>已撤销</span>:g.expires<=Date.now()?<span>已过期</span>:
    <>
     <button type="button" onClick={()=>void revoke(g.ref)} disabled={busy}>撤销授权</button>
     {g.webhook===1&&<label>Webhook<input readOnly value={location.origin+'/api/v1/inbound/'+g.ref} onFocus={e=>e.target.select()}/></label>}
    </>}
  </div>)}
 </section>;
}
