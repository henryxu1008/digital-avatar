import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import type {TrainingProductInput} from './training-commerce';
import {productKnowledgeOptions,productMountedKnowledge,productPublicReleaseOptions} from './product-knowledge';
import type {ProductKnowledgeGrant} from './product-knowledge';
import {KnowledgeDocumentButton} from './knowledge-document-preview';
import './product-knowledge.css';

export function confirmPublicKnowledgeRelease(product:TrainingProductInput){
 const count=product.knowledgeGrants?.filter(g=>g.publicReleaseConfirmedAt).length||0;
 return !count||window.confirm(`本次将申请公开 ${count} 项课程资料。请确认你有权将这些资料用于公开服务，且资料不含未经授权的个人或保密信息。管理员审核通过后资料可用于服务对话。确定提交？`);
}

export function ProductKnowledgePicker({store,user,product,onChange}:{store:Store;user:User;product:TrainingProductInput;onChange:(g:ProductKnowledgeGrant[])=>void}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(1);
 const grants=product.knowledgeGrants||[],options=productKnowledgeOptions(store,user,product);
 const mounted=productMountedKnowledge(store,user,product);
 const publicCandidates=productPublicReleaseOptions(store,user,product);
 const initializedScope=useRef<string|null>(null);
 const scope=product.avatarId?`${product.avatarId}:${product.policy?.courseId??'public'}`:null;
 useEffect(()=>{
  if(!scope){initializedScope.current=null;return}
  if(initializedScope.current===scope)return;
  const first=initializedScope.current===null;initializedScope.current=scope;
  // Preserve saved choices when editing, including an explicitly empty selection.
  if(first&&product.id&&product.knowledgeGrants!==undefined)return;
  const defaults=options.map(o=>({baseId:o.baseId,entryId:o.entryId,updatedAt:o.updatedAt}));
  if(defaults.length||!first)onChange(defaults);
 },[scope,product.id,product.knowledgeGrants,options,onChange]);
 const matches=options.filter(o=>(o.entry.title+' '+o.baseName).toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(matches.length/8)),current=Math.min(page,pages);
 const valid=(g:ProductKnowledgeGrant)=>options.some(o=>o.baseId===g.baseId&&o.entryId===g.entryId&&o.updatedAt===g.updatedAt);
 const stale=grants.filter(g=>!valid(g));
 const remove=(baseId:string,entryId:string)=>onChange(grants.filter(g=>g.baseId!==baseId||g.entryId!==entryId));
 return <section className="product-knowledge-picker" aria-label="服务知识资料授权">
  <div className="product-knowledge-heading"><div><h3>服务知识资料</h3><p>默认选择本服务范围内可授权的资料。可取消勾选。公开服务审核人员可查看授权文本，命中片段可能发送给所配置的模型服务。</p></div><span>已选 {grants.length} 项</span></div>
  {!product.avatarId?<p className="muted">请先关联分身，再选择该分身已挂载的知识资料。</p>:<>
   {mounted.length>0&&<div className="product-knowledge-libraries"><h4>分身已挂载知识库 · {mounted.length} 个</h4>
    {mounted.map(b=>{const entries=options.filter(o=>o.baseId===b.id),selected=entries.filter(o=>grants.some(g=>g.baseId===o.baseId&&g.entryId===o.entryId&&g.updatedAt===o.updatedAt));
     return <div key={b.id}><span><b>{b.name}</b><small>{b.count?`${b.count} 项可授权 · 已勾选 ${selected.length} 项`:b.reason}</small></span>
      {b.count>0&&<button type="button" onClick={()=>{
       if(selected.length===entries.length){onChange(grants.filter(g=>g.baseId!==b.id));return}
       onChange([...grants.filter(g=>g.baseId!==b.id),...entries.map(o=>grants.find(g=>g.baseId===o.baseId&&g.entryId===o.entryId&&g.updatedAt===o.updatedAt)||({baseId:o.baseId,entryId:o.entryId,updatedAt:o.updatedAt}))]);
      }}>{selected.length===entries.length?'取消本库选择':'选择本库资料'}</button>}
     </div>})}
   </div>}
   {publicCandidates.length>0&&<div className="product-knowledge-libraries"><h4>课程资料公开申请</h4><p className="muted">可申请公开本人授课课程中有权使用的资料，提交时需确认，审核通过后生效。</p>
    {publicCandidates.map(o=>{const selected=grants.some(g=>g.baseId===o.baseId&&g.entryId===o.entryId&&g.updatedAt===o.updatedAt&&g.publicReleaseConfirmedAt);
     return <div key={o.baseId+':'+o.entryId}><span><b>{o.entry.title}</b><small>{o.baseName} · 课程资料</small></span>
      <div className="product-knowledge-actions"><KnowledgeDocumentButton store={store} entry={o.entry}/><button type="button" onClick={()=>{if(selected){remove(o.baseId,o.entryId);return}onChange([...grants.filter(g=>g.baseId!==o.baseId||g.entryId!==o.entryId),{baseId:o.baseId,entryId:o.entryId,updatedAt:o.updatedAt,publicReleaseConfirmedAt:new Date().toISOString()}])}}>{selected?'取消公开申请':'申请公开'}</button></div>
     </div>})}
   </div>}
   {!!stale.length&&<div className="product-knowledge-warning" role="alert">有 {stale.length} 项授权已失效或版本变更。请核对后重新授权或移除。
    {stale.map(g=>{const current=options.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId);
     return <div className="product-knowledge-stale" key={g.baseId+':'+g.entryId}>
      <b>{current?.entry.title||'资料已停用、移除或超出授权范围'}</b>
      <small>原授权版本 · {g.updatedAt}</small>
      {current&&<KnowledgeDocumentButton store={store} entry={current.entry} label="查看当前版本"/>}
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
   </>:<p className="muted">{mounted.length?'已挂载的知识库暂无可用于此服务的资料，请查看上方原因。':'暂无挂载的知识库，请先在分身能力配置中选择并保存知识库。'} 课程资料仅可用于对应课程服务。</p>}
  </>}
  {!!grants.some(valid)&&<div className="product-knowledge-selected"><h4>本次授权选择</h4>
   {grants.filter(valid).map(g=>{const o=options.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId)!;
    return <div key={g.baseId+':'+g.entryId}><span>{o.entry.title}</span><KnowledgeDocumentButton store={store} entry={o.entry}/>
     <button type="button" aria-label={'移除授权 '+o.entry.title} onClick={()=>remove(g.baseId,g.entryId)}>移除</button></div>;
   })}
  </div>}
  <p className="muted">提交时会记录挂载的知识库名称供管理员核对。勾选后才授权对应资料用于服务对话；资料更新后需重新选择并发布。</p>
 </section>;
}
export function ProductKnowledgeSummary({store,user,product,review=false}:{store:Store;user:User;product:TrainingProductInput;review?:boolean}){
 const grants=product.knowledgeGrants||[];if(!grants.length)return null;
 const options=productKnowledgeOptions(store,user,product);
 return <details className="product-knowledge-summary"><summary>{review?'审核知识资料授权':'知识资料授权'} · {grants.length} 项</summary>
  {grants.map(g=>{const current=options.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId),o=current?.updatedAt===g.updatedAt?current:undefined;
   return <div key={g.baseId+':'+g.entryId}><b>{o?.entry.title||current?.entry.title||'资料不可用'}</b><small>{o?o.baseName+' · '+g.updatedAt:'授权版本已失效'}</small>{o&&review&&<KnowledgeDocumentButton store={store} entry={o.entry} label="查看授权文本"/>}</div>;
  })}
 </details>;
}
