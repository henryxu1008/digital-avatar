import {useEffect,useState} from 'react';
import {sharedAction,sharedRows,sharingStatus} from './service-sharing-client';
import type {SharedRow} from './service-sharing-client';
export function SharedLeadInbox({ownerId}:{ownerId:string}){
 const [configured,setConfigured]=useState<boolean|null>(null),[rows,setRows]=useState<SharedRow[]>([]),[token,setToken]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 async function load(){
  setBusy(true);setMessage('');
  try{const result=await sharedRows(false,token);if(result.actorId!==ownerId)throw Error('服务端账号与当前账号不一致。');setRows(result.rows)}
  catch(e){setRows([]);setMessage(e instanceof Error?e.message:'加载失败，请重新登录后重试。')}finally{setBusy(false)}
 }
 useEffect(()=>{let active=true;sharingStatus().then(r=>{if(active)setConfigured(r.configured)}).catch(()=>{if(active)setConfigured(false)});return()=>{active=false}},[]);
 useEffect(()=>{if(configured)void load()},[configured]);
 async function update(key:string,id:string,status:string){
  setBusy(true);setMessage('');
  try{await sharedAction({action:'lead-status',key,id,status},token);await load()}
  catch(e){setMessage(e instanceof Error?e.message:'更新失败。')}finally{setBusy(false)}
 }
 if(!configured)return null;
 const leads=rows.flatMap(r=>(r.leads||[]).map(l=>({...l,key:r.key,service:r.published?.name||r.pending?.name||r.key}))).sort((a,b)=>b.time.localeCompare(a.time));
 return <section className="shared-lead-inbox"><div className="course-list-toolbar"><div><h2>跨设备分享咨询</h2><p className="muted">来自公开分享链接的服务端咨询。</p></div><button type="button" disabled={busy} onClick={()=>void load()}>{busy?'加载中…':'刷新咨询'}</button></div>
  <details><summary>服务端登录设置</summary><label className="field">服务端会话令牌（已登录可留空）<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></label><button type="button" disabled={busy} onClick={()=>void load()}>重新加载</button></details>
  {message&&<p role="alert">{message}</p>}
  {leads.length?<div className="shared-lead-list" tabIndex={0} aria-label="跨设备分享咨询记录">{leads.map(l=><div className="shared-lead-row" key={l.id}><div><strong>{l.service} · {l.name}</strong><small>{new Date(l.time).toLocaleString('zh-CN')} · {l.contactType} {l.contact}</small><p>{l.need}</p></div>
   <label>跟进状态 <select disabled={busy} value={l.status} onChange={e=>void update(l.key,l.id,e.target.value)}>{['待跟进','跟进中','已完成','已关闭'].map(s=><option key={s}>{s}</option>)}</select></label>
  </div>)}</div>:!busy&&!message&&<p className="muted">暂无跨设备分享咨询。</p>}
 </section>;
}
