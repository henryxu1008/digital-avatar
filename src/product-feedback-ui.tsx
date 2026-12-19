import {resolveAgentFeedback} from './agent-feedback';
import {useState} from 'react';
import type {Store,User} from './identity';
import type {MarketPrincipal} from './market-conversations';
import {principalKey} from './market-conversations';
import {saveProductFeedback,resolveProductFeedback} from './product-feedback';
export function ProductFeedbackForm({store,setStore,principal,ownerId,productId}:{store:Store;setStore:(s:Store)=>void;principal:MarketPrincipal;ownerId:string;productId:string}){
 const buyer=principalKey(store,principal),old=store.productFeedback?.find(x=>x.buyerId===buyer&&x.ownerId===ownerId&&x.productId===productId);
 const [rating,setRating]=useState(old?.rating||5),[comment,setComment]=useState(old?.comment||''),[status,setStatus]=useState('');
 if(!buyer||!(store.serviceUsage||[]).some(x=>x.buyerId===buyer&&x.ownerId===ownerId&&x.productId===productId))return null;
 return <details className="training-table"><summary>评价此商品</summary><form onSubmit={e=>{e.preventDefault();const next=saveProductFeedback(store,principal,ownerId,productId,rating,comment);if(next===store){setStatus('保存失败，请检查评价内容。');return}setStore(next);setStatus('评价已保存。')}}>
 <label className="field">评分<select value={rating} onChange={e=>{setRating(Number(e.target.value));setStatus('')}}>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} 分</option>)}</select></label>
 <label className="field">评价内容<textarea required maxLength={1000} value={comment} onChange={e=>{setComment(e.target.value);setStatus('')}}/></label><button className="primary" disabled={!comment.trim()||!!old&&old.rating===rating&&old.comment===comment.trim()}>保存评价</button><p role="status">{status}</p></form></details>;
}
export function ProductFeedbackAdmin({store,user,setStore,ownerId,productId,legacyAgentIds=[]}:{store:Store;user:User;setStore:(s:Store)=>void;ownerId:string;productId:string;legacyAgentIds?:string[]}){
 const rows=(store.productFeedback||[]).filter(x=>x.ownerId===ownerId&&x.productId===productId);
 const legacy=(store.agentFeedback||[]).filter(x=>legacyAgentIds.includes(x.agentId));
 const [selected,setSelected]=useState(''),[resolution,setResolution]=useState(''),[status,setStatus]=useState('');
 return <section><h3>商品评价</h3>{!rows.length&&<p className="muted">暂无评价。</p>}{rows.map(x=><div className="business-record" key={x.id}><div><b>{x.rating} 分</b><p>{x.comment}</p>{x.resolution&&<small>处理结果 · {x.resolution}</small>}
 {selected===x.id?<form onSubmit={e=>{e.preventDefault();const next=resolveProductFeedback(store,user,x.id,resolution);if(next===store){setStatus('保存失败');return}setStore(next);setSelected('');setResolution('');setStatus('处理结果已保存')}}><label className="field">处理结果<textarea required maxLength={1000} value={resolution} onChange={e=>setResolution(e.target.value)}/></label><button disabled={!resolution.trim()}>保存</button><button type="button" onClick={()=>{if(resolution.trim()&&!window.confirm('放弃未保存的处理结果？'))return;setSelected('');setResolution('')}}>取消</button></form>:<button onClick={()=>{if(selected&&resolution.trim()&&!window.confirm('放弃当前未保存的处理结果？'))return;setStatus('');setSelected(x.id);setResolution(x.resolution||'')}}>处理评价</button>}</div></div>)}{legacy.length>0&&<details><summary>关联智能体的历史评价</summary><p className="muted">历史评价按智能体记录，可能涉及多个商品。</p>{legacy.map(x=><div className="business-record" key={x.id}><div><b>{x.rating} 分 · {x.status}</b><p>{x.comment}</p>{x.resolution&&<small>{x.resolution}</small>}{x.status==='待处理'&&(selected===x.id?<form onSubmit={e=>{e.preventDefault();const next=resolveAgentFeedback(store,user,x.id,resolution);if(next===store){setStatus('保存失败');return}setStore(next);setSelected('');setResolution('');setStatus('处理结果已保存')}}><label className="field">处理结果<textarea required maxLength={1000} value={resolution} onChange={e=>setResolution(e.target.value)}/></label><button disabled={!resolution.trim()}>保存</button><button type="button" onClick={()=>setSelected('')}>取消</button></form>:<button onClick={()=>{setSelected(x.id);setResolution('')}}>处理历史评价</button>)}</div></div>)}</details>}<p role="status">{status}</p></section>;
}
