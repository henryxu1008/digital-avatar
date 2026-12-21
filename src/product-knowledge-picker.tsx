import {useState} from 'react';
import type {Store,User} from './identity';
import type {TrainingProductInput} from './training-commerce';
import {productKnowledgeOptions} from './product-knowledge';
import type {ProductKnowledgeGrant} from './product-knowledge';
import './product-knowledge.css';

export function ProductKnowledgePicker({store,user,product,onChange}:{store:Store;user:User;product:TrainingProductInput;onChange:(g:ProductKnowledgeGrant[])=>void}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(1);
 const grants=product.knowledgeGrants||[],options=productKnowledgeOptions(store,user,product);
 const matches=options.filter(o=>(o.entry.title+' '+o.baseName).toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(matches.length/8)),current=Math.min(page,pages);
 const valid=(g:ProductKnowledgeGrant)=>options.some(o=>o.baseId===g.baseId&&o.entryId===g.entryId&&o.updatedAt===g.updatedAt);
 const stale=grants.filter(g=>!valid(g));
 const remove=(baseId:string,entryId:string)=>onChange(grants.filter(g=>g.baseId!==baseId||g.entryId!==entryId));
 return <section className="product-knowledge-picker" aria-label="服务知识资料授权">
  <div className="product-knowledge-heading"><div><h3>服务知识资料</h3><p>选中的资料可用于本服务对话。公开服务审核人员可查看授权文本，命中片段可能发送给所配置的模型服务。</p></div><span>已选 {grants.length} 项</span></div>
  {!product.avatarId?<p className="muted">请先关联分身，再选择该分身已挂载的知识资料。</p>:<>
   {!!stale.length&&<div className="product-knowledge-warning" role="alert">有 {stale.length} 项授权已失效或版本变更。请核对后重新授权或移除。
    {stale.map(g=>{const current=options.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId);
     return <div className="product-knowledge-stale" key={g.baseId+':'+g.entryId}>
      <b>{current?.entry.title||'资料已停用、移除或超出授权范围'}</b>
      <small>原授权版本 · {g.updatedAt}</small>
      {current&&<details><summary>查看当前版本</summary><p>{current.entry.content}</p></details>}
      <div className="actions">{current&&<button type="button" aria-label={'授权此版本 '+current.entry.title} onClick={()=>onChange(grants.map(x=>x.baseId===g.baseId&&x.entryId===g.entryId?{baseId:current.baseId,entryId:current.entryId,updatedAt:current.updatedAt}:x))}>授权此版本</button>}
       <button type="button" aria-label={'移除失效选择 '+(current?.entry.title||g.updatedAt)} onClick={()=>remove(g.baseId,g.entryId)}>移除失效选择</button></div>
     </div>;
    })}</div>}
   {options.length?<><label className="field">搜索可授权资料<input value={query} placeholder="资料名称或知识库" onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label>
    <div className="product-knowledge-options">{matches.slice((current-1)*8,current*8).map(o=>{
     const checked=grants.some(g=>g.baseId===o.baseId&&g.entryId===o.entryId&&g.updatedAt===o.updatedAt);
     return <label key={o.baseId+':'+o.entryId}><input type="checkbox" checked={checked} onChange={e=>{
      if(!e.target.checked){remove(o.baseId,o.entryId);return}
      onChange([...grants.filter(g=>g.baseId!==o.baseId||g.entryId!==o.entryId),{baseId:o.baseId,entryId:o.entryId,updatedAt:o.updatedAt}]);
     }}/><span><b>{o.entry.title}</b><small>{o.baseName} · {o.entry.sourceType}</small></span></label>;
    })}{!matches.length&&<p className="muted">没有匹配资料，请调整关键词。</p>}</div>
    {pages>1&&<div className="knowledge-pagination"><small>第 {current}/{pages} 页</small><div className="actions"><button type="button" disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button type="button" disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div></div>}
   </>:<p className="muted">暂无符合范围的资料。请先在分身能力配置中挂载知识库。课程资料仅可用于对应课程服务。</p>}
  </>}
  {!!grants.some(valid)&&<div className="product-knowledge-selected"><h4>本次授权选择</h4>
   {grants.filter(valid).map(g=>{const o=options.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId)!;
    return <div key={g.baseId+':'+g.entryId}><details><summary>{o.entry.title} · 查看授权文本</summary><p>{o.entry.content}</p></details>
     <button type="button" aria-label={'移除授权 '+o.entry.title} onClick={()=>remove(g.baseId,g.entryId)}>移除</button></div>;
   })}
  </div>}
  <p className="muted">勾选即授权该版本用于此服务。资料更新后需重新选择并发布，未选择的资料不会参与会话。</p>
 </section>;
}
export function ProductKnowledgeSummary({store,user,product,review=false}:{store:Store;user:User;product:TrainingProductInput;review?:boolean}){
 const grants=product.knowledgeGrants||[];if(!grants.length)return null;
 const options=productKnowledgeOptions(store,user,product);
 return <details className="product-knowledge-summary"><summary>{review?'审核知识资料授权':'知识资料授权'} · {grants.length} 项</summary>
  {grants.map(g=>{const current=options.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId),o=current?.updatedAt===g.updatedAt?current:undefined;
   return <div key={g.baseId+':'+g.entryId}><b>{o?.entry.title||current?.entry.title||'资料不可用'}</b><small>{o?o.baseName+' · '+g.updatedAt:'授权版本已失效'}</small>{o&&review&&<details><summary>查看授权文本</summary><p>{o.entry.content}</p></details>}</div>;
  })}
 </details>;
}
