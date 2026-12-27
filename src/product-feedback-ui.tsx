import {serviceProductUsed} from './commerce-index.ts';
import {resolveAgentFeedback} from './agent-feedback';
import {useState} from 'react';
import {Star,Send} from 'lucide-react';
import type {Store,User} from './identity';
import type {MarketPrincipal} from './market-conversations';
import {principalKey} from './market-conversations';
import {saveProductFeedback,resolveProductFeedback} from './product-feedback';
export function ProductFeedbackForm({store,setStore,principal,ownerId,productId}:{store:Store;setStore:(s:Store)=>void;principal:MarketPrincipal;ownerId:string;productId:string}){
 const buyer=principalKey(store,principal),old=store.productFeedback?.find(x=>x.buyerId===buyer&&x.ownerId===ownerId&&x.productId===productId);
 const [rating,setRating]=useState(old?.rating||0),[comment,setComment]=useState(old?.comment||''),[status,setStatus]=useState('');
 if(!buyer||!serviceProductUsed(store,ownerId,productId,buyer))return null;
 return <div className="market-feedback-wrap"><form className="market-feedback-form" onSubmit={e=>{
  e.preventDefault();const next=saveProductFeedback(store,principal,ownerId,productId,rating,comment);
  if(next===store){setStatus('保存失败，请检查评价内容。');return}
  setStore(next);setStatus('评价已发送。');
 }}>
  <span className="market-feedback-title">评价此服务</span><fieldset className="market-feedback-stars"><legend className="sr-only">服务评分</legend>
   {[1,2,3,4,5].map(n=><label key={n} className={n<=rating?'filled':''} title={n+' 星'}>
    <input type="radio" name={'rating-'+productId} value={n} checked={rating===n} aria-label={n+' 星'} onChange={()=>{setRating(n);setStatus('')}}/>
    <Star size={17} aria-hidden="true" fill={n<=rating?'currentColor':'none'}/>
   </label>)}
  </fieldset>
  <input className="market-feedback-input" aria-label="评价内容" placeholder="写下你的评价" maxLength={1000} value={comment}
   onChange={e=>{setComment(e.target.value);setStatus('')}}/>
  <button type="submit" aria-label="发送评价" className="market-feedback-send" disabled={!rating||!comment.trim()||!!old&&old.rating===rating&&old.comment===comment.trim()}><Send size={15} aria-hidden="true"/>发送</button>
 </form>{status&&<small role="status">{status}</small>}</div>;
}
export function ProductFeedbackAdmin({store,user,setStore,ownerId,productId,legacyAgentIds=[]}:{store:Store;user:User;setStore:(s:Store)=>void;ownerId:string;productId:string;legacyAgentIds?:string[]}){
 const rows=(store.productFeedback||[]).filter(x=>x.ownerId===ownerId&&x.productId===productId);
 const legacy=(store.agentFeedback||[]).filter(x=>legacyAgentIds.includes(x.agentId));
 const [selected,setSelected]=useState(''),[resolution,setResolution]=useState(''),[status,setStatus]=useState('');
 return <section><h3>服务评价</h3>{!rows.length&&<p className="muted">暂无评价。</p>}{rows.map(x=><div className="business-record" key={x.id}><div><b>{x.rating} 分</b><p>{x.comment}</p>{x.resolution&&<small>处理结果 · {x.resolution}</small>}
 {selected===x.id?<form onSubmit={e=>{e.preventDefault();const next=resolveProductFeedback(store,user,x.id,resolution);if(next===store){setStatus('保存失败');return}setStore(next);setSelected('');setResolution('');setStatus('处理结果已保存')}}><label className="field">处理结果<textarea required maxLength={1000} value={resolution} onChange={e=>setResolution(e.target.value)}/></label><button disabled={!resolution.trim()}>保存</button><button type="button" onClick={()=>{if(resolution.trim()&&!window.confirm('放弃未保存的处理结果？'))return;setSelected('');setResolution('')}}>取消</button></form>:<button onClick={()=>{if(selected&&resolution.trim()&&!window.confirm('放弃当前未保存的处理结果？'))return;setStatus('');setSelected(x.id);setResolution(x.resolution||'')}}>处理评价</button>}</div></div>)}{legacy.length>0&&<details><summary>关联智能体的历史评价</summary><p className="muted">历史评价按智能体记录，可能涉及多个服务。</p>{legacy.map(x=><div className="business-record" key={x.id}><div><b>{x.rating} 分 · {x.status}</b><p>{x.comment}</p>{x.resolution&&<small>{x.resolution}</small>}{x.status==='待处理'&&(selected===x.id?<form onSubmit={e=>{e.preventDefault();const next=resolveAgentFeedback(store,user,x.id,resolution);if(next===store){setStatus('保存失败');return}setStore(next);setSelected('');setResolution('');setStatus('处理结果已保存')}}><label className="field">处理结果<textarea required maxLength={1000} value={resolution} onChange={e=>setResolution(e.target.value)}/></label><button disabled={!resolution.trim()}>保存</button><button type="button" onClick={()=>setSelected('')}>取消</button></form>:<button onClick={()=>{setSelected(x.id);setResolution('')}}>处理历史评价</button>)}</div></div>)}</details>}<p role="status">{status}</p></section>;
}
