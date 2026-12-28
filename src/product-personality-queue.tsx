import type {ProductPage} from './product-records';
import './product-personality-queue.css';
import {useState} from 'react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {reviewProductPersonality,trainingPublishIssue} from './training-commerce';
import {productPersonality} from './avatar-personality';
import {PersonalitySummary} from './product-personality-preview';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ServiceReviewCard} from './service-review-card';

export function ProductPersonalityQueue({store,user,setStore,notify,meta,query,setQuery}:{meta?:ProductPage;query:string;setQuery:(value:string)=>void;store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void}){
 const [selected,setSelected]=useState(''),[version,setVersion]=useState(''),[note,setNote]=useState(''),[limit,setLimit]=useState(20);
 const rows=store.users.filter(u=>u.role==='教师端'||u.role==='学生端').flatMap(owner=>(store.personal[owner.id]?.trainingProducts||[]).filter(p=>(!meta||meta.revisionKeys?.includes('service:'+owner.id+':'+p.id))&&p.status==='已发布'&&p.personalityRevision?.status==='待审核').map(product=>({owner,product})));
 const filtered=rows.filter(({owner,product})=>[owner.name,owner.id,product.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const current=rows.find(r=>r.owner.id+'-'+r.product.id===selected);
 const close=()=>{if(note.trim()&&!window.confirm('放弃尚未保存的审核意见？'))return;setSelected('');setVersion('');setNote('')};
 const ref=useDialogKeyboard(!!current,close);
 if(!canManageAdminPage(store,user,'商品管理'))return null;
 const stale=!!current&&current.product.personalityRevision!.submittedAt!==version;
 const issue=current?current.owner.status!=='启用'?'账号已停用':trainingPublishIssue(store,current.owner,{...current.product,personality:current.product.personalityRevision!.candidate}):undefined;
 const review=(approved:boolean)=>{
  if(!current||stale)return;
  const next=reviewProductPersonality(store,user,current.owner.id,current.product.id,approved,note,version);
  if(next===store){notify('审核未保存，请重新检查商品版本、权限及安全规则。');return}
  setStore(next);setSelected('');setNote('');notify(approved?'人格变更已通过，线上版本已更新':'人格变更已驳回，线上版本保持不变');
 };
 return <div className="product-personality-queue"><div className="service-review-heading"><h2>商品人格变更 · {meta?.revisionTotal??rows.length} 待审</h2><p>审核通过前，商品继续使用已发布版本。</p></div>
 {(rows.length>0||query)&&<div className="course-filters"><input aria-label="搜索人格变更" placeholder="搜索商品、作者或账号" value={query} onChange={e=>{setQuery(e.target.value);setLimit(20)}}/>{query&&<button onClick={()=>{setQuery('');setLimit(20)}}>清除搜索</button>}</div>}
 {!!filtered.length&&<div className="service-review-grid">{filtered.slice(0,limit).map(({owner,product:p})=><ServiceReviewCard key={owner.id+'-'+p.id} name={p.name} author={owner.name} status="待审核" change date={new Date(p.personalityRevision!.submittedAt).toLocaleDateString('zh-CN')} onOpen={()=>{setSelected(owner.id+'-'+p.id);setVersion(p.personalityRevision!.submittedAt);setNote('')}}/>)}</div>}{!filtered.length&&<p className="muted">{query?'没有匹配的变更申请。':'暂无待审核的人格变更。'}</p>}
 {!meta&&filtered.length>limit&&<button onClick={()=>setLimit(n=>n+20)}>显示更多</button>}
 {current&&<div className="overlay" onClick={close}><div ref={ref} className="modal training-modal" role="dialog" aria-modal="true" aria-label="审核商品人格变更" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>审核商品人格变更</h2><button aria-label="关闭审核" onClick={close}>×</button></div><p>{current.product.name} · {current.owner.name}</p>
 <details><summary>查看当前线上人格</summary><PersonalitySummary personality={productPersonality(store,current.owner.id,current.product)}/></details><h3>拟发布人格</h3><PersonalitySummary personality={current.product.personalityRevision!.candidate}/>
 {stale&&<p role="alert">申请版本已变化，请关闭后重新查看。</p>}{issue&&<p role="alert">{issue}</p>}
 <label className="field">审核意见<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="modal-actions"><button onClick={close}>取消</button><button disabled={!note.trim()||stale} onClick={()=>review(false)}>驳回</button><button className="primary" disabled={!note.trim()||!!issue||stale} onClick={()=>review(true)}>通过变更</button></div>
 </div></div>}</div>;
}
