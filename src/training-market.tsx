import {ProductPersonalityQueue} from './product-personality-queue';
import {pointRateLabel} from './model-point-pricing';
import {ProductKnowledgeSummary} from './product-knowledge-picker';
import {canManageAdminPage} from './admin-roles';
import {ProductFeedbackAdmin} from './product-feedback-ui';
import {useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import {isFull,activeUser} from './identity';
import {isPersonalUser} from './personal-access';
import {PersonalitySummary} from './product-personality-preview';
import {productPersonality} from './avatar-personality';
import {reviewTrainingProduct,adminUnpublishTrainingProduct,trainingPublishIssue} from './training-commerce';
import {weekRange,businessOverview} from './business-overview';
import {spendablePoints} from './wallet-allocation';
import {skillsFor} from './student-skills';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void};
export function TrainingGovernance({store,user,setStore,notify,mode='products'}:Props&{mode?:'products'}){
 const [selected,setSelected]=useState(''),[selectedVersion,setSelectedVersion]=useState(''),[note,setNote]=useState('');
 const [productQuery,setProductQuery]=useState(''),[productStatus,setProductStatus]=useState('全部'),[productLimit,setProductLimit]=useState(20);
 const actor=activeUser(store,user.id);
 if(!actor||!canManageAdminPage(store,actor,'商品管理'))return <p>当前账号无审核权限。</p>;
 const products=store.users.filter(u=>u.role==='学生端'||u.role==='教师端').flatMap(u=>(store.personal[u.id]?.trainingProducts||[]).map(p=>({owner:u,product:p})));
 const current=products.find(x=>x.owner.id+'-'+x.product.id===selected);
 const pending=products.filter(x=>x.product.status!=='草稿'&&(productStatus==='全部'||x.product.status===productStatus)&&[x.product.name,x.owner.name].join(' ').toLowerCase().includes(productQuery.trim().toLowerCase()));
 const issue=current?(current.owner.status!=='启用'?'账号已停用':trainingPublishIssue(store,current.owner,current.product)):undefined;
 const stale=!!current&&current.product.updatedAt!==selectedVersion;
 const canApprove=!!current&&!issue&&!stale;
 const closeReview=()=>{if(note.trim()&&!window.confirm('放弃尚未保存的审核意见？'))return;setSelected('');setNote('')};
 const dialogRef=useDialogKeyboard(!!current,closeReview);
 function review(approved:boolean){if(!current||stale)return;const next=reviewTrainingProduct(store,user,current.owner.id,current.product.id,approved,note,selectedVersion);if(next===store){notify('审核失败，请检查意见及关联能力');return}setStore(next);setSelected('');setNote('');notify('审核结果已保存')}
 return <div className="training-commerce">{mode==='products'&&<section className="training-table"><div className="service-review-heading"><h2>师生服务</h2><p>审核师生提交的服务，管理发布状态。</p></div><div className="course-filters"><input aria-label="搜索师生服务" value={productQuery} onChange={e=>{setProductQuery(e.target.value);setProductLimit(20)}} placeholder="服务名称或作者姓名"/><select aria-label="师生服务状态" value={productStatus} onChange={e=>{setProductStatus(e.target.value);setProductLimit(20)}}>{['全部','待审核','已发布','审核未通过','已下架'].map(x=><option key={x}>{x}</option>)}</select><small>待审核 {products.filter(x=>x.product.status==='待审核').length} 件</small></div>{pending.length?pending.slice(0,productLimit).map(({owner,product:p})=><div className="business-record" key={owner.id+p.id}><span>{p.name} · {owner.name} · {p.status} · {p.policy?'按 Token 计费':p.price+' 积分'}</span><button onClick={()=>{setSelected(owner.id+'-'+p.id);setSelectedVersion(p.updatedAt);setNote('')}}>{p.status==='待审核'?'审核':'详情'}</button></div>):<p className="service-review-empty">{productQuery||productStatus!=='全部'?'没有匹配的服务。':'暂无提交运营的师生服务。'}</p>}{(productQuery||productStatus!=='全部')&&<button onClick={()=>{setProductQuery('');setProductStatus('全部');setProductLimit(20)}}>清除筛选</button>}{pending.length>productLimit&&<button onClick={()=>setProductLimit(n=>n+20)}>显示更多</button>}
 <ProductPersonalityQueue store={store} user={user} setStore={setStore} notify={notify}/></section>}

 {current&&<div className="overlay" onClick={closeReview}><div ref={dialogRef} className="modal training-modal" role="dialog" aria-modal="true" aria-label={current.product.status==='待审核'?'服务审核':'服务详情'} onClick={e=>e.stopPropagation()}><h2>{current.product.status==='待审核'?'服务审核':'服务详情'}</h2><h3>{current.product.name}</h3><p>{current.product.description}</p><ProductKnowledgeSummary store={store} user={current.owner} product={current.product} review/><details open><summary>审核技能指令版本</summary>{current.product.skillSnapshot?<><p className="muted">{current.product.skillSnapshot.name} · 版本 {current.product.skillSnapshot.version}</p><pre style={{whiteSpace:'pre-wrap'}}>{current.product.skillSnapshot.instruction}</pre></>:<p className="muted">旧版服务尚未固定技能版本，请核对当前关联技能。</p>}</details><details><summary>审核人格配置</summary><PersonalitySummary personality={productPersonality(store,current.owner.id,current.product)}/></details><div className="lead-detail-grid"><div><small>服务作者</small><b>{current.owner.name}</b></div><div><small>业务分类</small><b>{current.product.policy?.category||'未配置'}</b></div><div><small>服务咨询</small><b>{current.product.policy?.courseId!==undefined||current.product.consultationEnabled!==true?'关闭':'开放'}</b></div><div><small>关联分身</small><b>{store.personal[current.owner.id]?.avatars.find(a=>a.id===current.product.avatarId)?.name||'已失效'}</b></div><div><small>关联技能</small><b>{skillsFor(store,current.owner).find(k=>k.id===current.product.skillId)?.name||'已失效'}</b></div><div><small>发布范围</small><b>{current.product.policy?.courseId===undefined?'公开服务':'课程专属'}</b></div></div><p className="muted">最近更新 {new Date(current.product.updatedAt).toLocaleString('zh-CN',{hour12:false})}</p><p>计费 {current.product.policy?pointRateLabel(current.product.policy):current.product.price+' 积分（旧版）'}</p>{stale&&<p role="alert">商品版本已变化，请关闭后重新查看。</p>}{current.product.status==='待审核'&&<>{issue&&<p role="alert">{issue}，仅可驳回。</p>}<label className="field">审核意见<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="modal-actions"><button onClick={closeReview}>取消</button><button disabled={!note.trim()||stale} onClick={()=>review(false)}>驳回</button><button className="primary" disabled={!note.trim()||!canApprove} onClick={()=>review(true)}>审核发布</button></div></>}{current.product.status!=='待审核'&&<><p>状态 · {current.product.status}</p>{current.product.reviewNote&&<p>最近处理意见 · {current.product.reviewNote}</p>}{current.product.status==='已发布'&&<><label className="field">下架原因<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><button disabled={!note.trim()} onClick={()=>{if(!window.confirm('确定下架此服务？'))return;const next=adminUnpublishTrainingProduct(store,user,current.owner.id,current.product.id,note);if(next===store){notify('下架失败');return}setStore(next);setSelected('');setNote('');notify('服务已下架')}}>下架服务</button></>}<button onClick={closeReview}>关闭</button></>}<ProductFeedbackAdmin store={store} user={user} setStore={setStore} ownerId={current.owner.id} productId={current.product.id} legacyAgentIds={['personal-'+current.product.avatarId,'shared-'+current.owner.id+'-'+current.product.avatarId]}/></div></div>}
 </div>
}

export function TrainingStatistics({store,user,navigate}:{store:Store;user:User;navigate:(p:string)=>void}){
 const [offset,setOffset]=useState(0),range=weekRange(offset),actor=activeUser(store,user.id);
 if(!actor||!canManageAdminPage(store,actor,'服务结算'))return <p>当前账号无统计权限。</p>;
 const students=store.users.filter(isPersonalUser);
 const rows=students.map(u=>({user:u,stats:businessOverview(store,u,range.start,range.end)}));
 const usage=(store.serviceUsage||[]).filter(x=>Date.parse(x.time)>=range.start.getTime()&&Date.parse(x.time)<range.end.getTime());
 const sum=(fn:(r:typeof rows[number])=>number)=>rows.reduce((n,r)=>n+fn(r),0);
 return <div className="business-overview"><div className="heading"><div><h1>资源运营概况</h1><p>按服务调用、咨询与访问时间汇总。</p></div><div className="actions"><button onClick={()=>navigate('商品管理')}>服务管理</button><button onClick={()=>navigate('服务结算')}>服务结算</button></div></div>
 <div className="business-period"><button onClick={()=>setOffset(n=>n-1)}>上一周</button><b>{range.start.toLocaleDateString('zh-CN')} — {new Date(range.end.getTime()-1).toLocaleDateString('zh-CN')}</b><button disabled={offset===0} onClick={()=>setOffset(n=>Math.min(0,n+1))}>下一周</button></div>
 <div className="business-tiles">{[['访问次数',sum(r=>r.stats.visits.length)],['新增咨询',sum(r=>r.stats.leads.length)],['商品对话轮次',usage.length],['会话计费积分',usage.reduce((n,x)=>n+x.points,0).toFixed(4)]].map(([label,n])=><div className="business-tile" key={label}><span>{label==='商品对话轮次'?'服务对话轮次':label}</span><strong>{n}</strong></div>)}</div>
 <section><h2>分身经营明细</h2><p className="muted">服务使用按作者归集，服务数量为当前快照。</p><div className="table-wrap"><table><thead><tr><th>账号</th><th>访问</th><th>咨询</th><th>服务</th><th>服务调用</th></tr></thead><tbody>{rows.filter(r=>r.stats.visits.length||r.stats.leads.length||r.stats.products.length||r.stats.usage.length).map(r=><tr key={r.user.id}><td>{r.user.name}</td><td>{r.stats.visits.length}</td><td>{r.stats.leads.length}</td><td>{r.stats.products.length}</td><td>{r.stats.usage.length}</td></tr>)}</tbody></table></div>{!rows.some(r=>r.stats.visits.length||r.stats.leads.length||r.stats.products.length||r.stats.usage.length)&&<p className="muted">所选周期暂无经营记录。</p>}</section></div>
}
