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
import {reviewTrainingProduct,adminUnpublishTrainingProduct,actTrainingOrder,refundStalledTrainingOrder,validCapability,trainingPublishIssue} from './training-commerce';
import type {TrainingOrder} from './training-commerce';
import {weekRange,businessOverview} from './business-overview';
import {spendablePoints} from './wallet-allocation';
import {skillsFor} from './student-skills';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void};
export function OrderLedger({store,user,orderId}:{store:Store;user:User;orderId:string}){
 const actor=activeUser(store,user.id);
 if(!isPersonalUser(actor))return null;
 const reasons=['模拟订单扣款','模拟订单结算','模拟订单退款','模拟订单人工退款','模拟订单结算'].map(r=>r+' · '+orderId);
 const entries=(store.personal[actor.id]?.ledger||[]).filter(l=>reasons.includes(l.reason));
 return <div><h3>本人关联流水</h3>{entries.length?entries.map(l=><p key={l.id}>{new Date(l.id).toLocaleString('zh-CN',{hour12:false})} · {l.reason.split(' · ')[0]} · {l.amount>0?'+':''}{l.amount.toFixed(4)} 积分</p>):<p className="muted">暂无本人关联流水。</p>}</div>;
}
export function TrainingOrderActions({store,user,setStore,notify,order}:Props&{order:TrainingOrder}){
 const act=(action:'confirm'|'cancel'|'deliver'|'fail')=>{const next=actTrainingOrder(store,user,order.id,action);if(next===store){notify('操作失败，请检查余额、服务状态及权限');return}setStore(next);notify('订单状态已更新')};
 if(!order.buyerId)return null;
 const buyer=store.users.find(u=>u.id===order.buyerId),seller=store.users.find(u=>u.id===order.sellerId);
 const product=store.personal[order.sellerId||'']?.trainingProducts?.find(p=>p.id===order.productId);
 const available=!!seller&&seller.status==='启用'&&!!product&&product.status==='已发布'&&product.updatedAt===order.productVersion&&validCapability(store,seller,product);
 const wallet=store.personal[order.buyerId],balance=Math.min(wallet?.points||0,spendablePoints(wallet?.ledger||[])),insufficient=balance<Number(order.price);
 return <div><h3>任务输入</h3><p className="training-description">{order.input||'暂无'}</p><div className="modal-actions">
 {order.buyerId===user.id&&order.status==='待确认'&&<button onClick={()=>act('cancel')}>取消旧订单</button>}
 {order.sellerId===user.id&&order.status==='待执行'&&<><button onClick={()=>{if(window.confirm('模拟失败将退回买方积分，继续？'))act('fail')}}>模拟失败退款</button><button disabled={!available} className="primary" onClick={()=>{if(window.confirm('模拟交付并结算积分？'))act('deliver')}}>模拟成功交付</button></>}
 </div>{order.buyerId===user.id&&order.status==='待确认'&&<p className="muted">旧版固定价格订单已停止扣款，请取消后在资源广场按 Token 对话。</p>}
 {order.sellerId===user.id&&order.status==='待执行'&&!available&&<p className="muted">服务能力已失效，可模拟失败退款。</p>}
 <p className="muted">本地教学模拟。交付结果由操作模拟生成，未调用真实 AI。</p></div>
}
export function TrainingGovernance({store,user,setStore,notify,mode='products'}:Props&{mode?:'products'|'orders'}){
 const [selected,setSelected]=useState(''),[note,setNote]=useState(''),[orderId,setOrderId]=useState(''),[refundReason,setRefundReason]=useState('');
 const [productQuery,setProductQuery]=useState(''),[productStatus,setProductStatus]=useState('全部'),[productLimit,setProductLimit]=useState(20),[orderQuery,setOrderQuery]=useState(''),[orderStatus,setOrderStatus]=useState('全部'),[orderLimit,setOrderLimit]=useState(20);
 const actor=activeUser(store,user.id);
 if(!actor||!canManageAdminPage(store,actor,mode==='products'?'商品管理':'订单管理'))return <p>当前账号无审核权限。</p>;
 const products=store.users.filter(u=>u.role==='学生端'||u.role==='教师端').flatMap(u=>(store.personal[u.id]?.trainingProducts||[]).map(p=>({owner:u,product:p})));
 const current=products.find(x=>x.owner.id+'-'+x.product.id===selected);
 const orders=store.trainingTransactions||[],order=orders.find(o=>o.id===orderId);
 const pending=products.filter(x=>x.product.status!=='草稿'&&(productStatus==='全部'||x.product.status===productStatus)&&[x.product.name,x.owner.name].join(' ').toLowerCase().includes(productQuery.trim().toLowerCase()));
 const visibleOrders=orders.filter(o=>(orderStatus==='全部'||o.status===orderStatus)&&[o.id,o.productName].join(' ').toLowerCase().includes(orderQuery.trim().toLowerCase()));
 const issue=current?(current.owner.status!=='启用'?'账号已停用':trainingPublishIssue(store,current.owner,current.product)):undefined;
 const canApprove=!!current&&!issue;
 const closeReview=()=>{if(note.trim()&&!window.confirm('放弃尚未保存的审核意见？'))return;setSelected('');setNote('')};
 const closeOrder=()=>{if(refundReason.trim()&&!window.confirm('放弃尚未提交的退款原因？'))return;setOrderId('');setRefundReason('')};
 const dialogRef=useDialogKeyboard(!!current||!!order,()=>current?closeReview():closeOrder());
 function review(approved:boolean){if(!current)return;const next=reviewTrainingProduct(store,user,current.owner.id,current.product.id,approved,note);if(next===store){notify('审核失败，请检查意见及关联能力');return}setStore(next);setSelected('');setNote('');notify('审核结果已保存')}
 return <div className="training-commerce">{mode==='products'&&<section className="training-table"><h2>师生服务</h2><p className="muted">待审核 {products.filter(x=>x.product.status==='待审核').length} 件</p><div className="course-filters"><input aria-label="搜索师生服务" value={productQuery} onChange={e=>{setProductQuery(e.target.value);setProductLimit(20)}} placeholder="服务名称或作者姓名"/><select aria-label="师生服务状态" value={productStatus} onChange={e=>{setProductStatus(e.target.value);setProductLimit(20)}}>{['全部','待审核','已发布','审核未通过','已下架'].map(x=><option key={x}>{x}</option>)}</select></div>{pending.length?pending.slice(0,productLimit).map(({owner,product:p})=><div className="business-record" key={owner.id+p.id}><span>{p.name} · {owner.name} · {p.status} · {p.policy?'按 Token 计费':p.price+' 积分'}</span><button onClick={()=>{setSelected(owner.id+'-'+p.id);setNote('')}}>{p.status==='待审核'?'审核':'详情'}</button></div>):<p className="muted">{productQuery||productStatus!=='全部'?'没有匹配的服务。':'暂无提交运营的师生服务。'}</p>}{(productQuery||productStatus!=='全部')&&<button onClick={()=>{setProductQuery('');setProductStatus('全部');setProductLimit(20)}}>清除筛选</button>}{pending.length>productLimit&&<button onClick={()=>setProductLimit(n=>n+20)}>显示更多</button>}</section>}
 {mode==='orders'&&<section className="training-table"><h2>历史订单</h2><div className="course-filters"><input aria-label="搜索治理订单" placeholder="订单编号或服务名称" value={orderQuery} onChange={e=>{setOrderQuery(e.target.value);setOrderLimit(20)}}/><select aria-label="订单状态" value={orderStatus} onChange={e=>{setOrderStatus(e.target.value);setOrderLimit(20)}}>{['全部','待确认','待执行','执行中','已交付','已退款','异常待处理','已取消'].map(x=><option key={x}>{x}</option>)}</select></div>{visibleOrders.length?visibleOrders.slice(0,orderLimit).map(o=><div className="business-record" key={o.id}><span>{o.productName} · {o.status} · {o.price} 积分</span><button onClick={()=>setOrderId(o.id)}>查看详情</button></div>):<p className="muted">{orderQuery||orderStatus!=='全部'?'没有匹配的订单。':'暂无订单。'}</p>}{visibleOrders.length>orderLimit&&<button onClick={()=>setOrderLimit(n=>n+20)}>显示更多</button>}</section>}
 {current&&<div className="overlay" onClick={closeReview}><div ref={dialogRef} className="modal training-modal" role="dialog" aria-modal="true" aria-label={current.product.status==='待审核'?'服务审核':'服务详情'} onClick={e=>e.stopPropagation()}><h2>{current.product.status==='待审核'?'服务审核':'服务详情'}</h2><h3>{current.product.name}</h3><p>{current.product.description}</p><ProductKnowledgeSummary store={store} user={current.owner} product={current.product} review/><details open><summary>审核技能指令版本</summary>{current.product.skillSnapshot?<><p className="muted">{current.product.skillSnapshot.name} · 版本 {current.product.skillSnapshot.version}</p><pre style={{whiteSpace:'pre-wrap'}}>{current.product.skillSnapshot.instruction}</pre></>:<p className="muted">旧版服务尚未固定技能版本，请核对当前关联技能。</p>}</details><details><summary>审核人格配置</summary><PersonalitySummary personality={productPersonality(store,current.owner.id,current.product)}/></details><div className="lead-detail-grid"><div><small>服务作者</small><b>{current.owner.name}</b></div><div><small>业务分类</small><b>{current.product.policy?.category||'未配置'}</b></div><div><small>关联分身</small><b>{store.personal[current.owner.id]?.avatars.find(a=>a.id===current.product.avatarId)?.name||'已失效'}</b></div><div><small>关联技能</small><b>{skillsFor(store,current.owner).find(k=>k.id===current.product.skillId)?.name||'已失效'}</b></div><div><small>发布范围</small><b>{current.product.policy?.courseId===undefined?'公开服务':'课程专属'}</b></div></div><p className="muted">最近更新 {new Date(current.product.updatedAt).toLocaleString('zh-CN',{hour12:false})}</p><p>计费 {current.product.policy?pointRateLabel(current.product.policy):current.product.price+' 积分（旧版）'}</p>{current.product.status==='待审核'&&<>{issue&&<p role="alert">{issue}，仅可驳回。</p>}<label className="field">审核意见<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="modal-actions"><button onClick={closeReview}>取消</button><button disabled={!note.trim()} onClick={()=>review(false)}>驳回</button><button className="primary" disabled={!note.trim()||!canApprove} onClick={()=>review(true)}>审核发布</button></div></>}{current.product.status!=='待审核'&&<><p>状态 · {current.product.status}</p>{current.product.reviewNote&&<p>最近处理意见 · {current.product.reviewNote}</p>}{current.product.status==='已发布'&&<><label className="field">下架原因<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><button disabled={!note.trim()} onClick={()=>{if(!window.confirm('确定下架此服务？'))return;const next=adminUnpublishTrainingProduct(store,user,current.owner.id,current.product.id,note);if(next===store){notify('下架失败');return}setStore(next);setSelected('');setNote('');notify('服务已下架')}}>下架服务</button></>}<button onClick={closeReview}>关闭</button></>}<ProductFeedbackAdmin store={store} user={user} setStore={setStore} ownerId={current.owner.id} productId={current.product.id} legacyAgentIds={['personal-'+current.product.avatarId,'shared-'+current.owner.id+'-'+current.product.avatarId]}/></div></div>}
 {order&&<div className="overlay" onClick={closeOrder}><div ref={dialogRef} className="modal training-modal" role="dialog" aria-modal="true" aria-label="订单详情" onClick={e=>e.stopPropagation()}><h2>{order.productName}</h2><p>{order.id} · {order.status} · {order.price} 积分</p>{order.sourceSessionId&&<p>来源 {order.sourceKind} · 会话 {order.sourceSessionId} · 分身 {order.sourceAvatarId}</p>}<p>任务 {order.taskId||'暂无'} · 退款 {order.refundId||'暂无'}</p><p>{order.result||'暂无交付结果'}</p>
 {order.status==='待执行'&&<><label className="field">异常退款原因<textarea maxLength={1000} value={refundReason} onChange={e=>setRefundReason(e.target.value)}/></label><button disabled={!refundReason.trim()} onClick={()=>{if(!window.confirm('确认追加退款流水？'))return;const next=refundStalledTrainingOrder(store,user,order.id,refundReason);if(next===store){notify('退款失败，请检查订单状态');return}setStore(next);setRefundReason('');notify('退款已记录')}}>人工退款</button></>}
 <button onClick={closeOrder}>关闭</button></div></div>}
 </div>
}

export function TrainingStatistics({store,user,navigate}:{store:Store;user:User;navigate:(p:string)=>void}){
 const [offset,setOffset]=useState(0),range=weekRange(offset),actor=activeUser(store,user.id);
 if(!actor||!canManageAdminPage(store,actor,'订单管理'))return <p>当前账号无统计权限。</p>;
 const students=store.users.filter(isPersonalUser);
 const rows=students.map(u=>({user:u,stats:businessOverview(store,u,range.start,range.end)}));
 const orders=(store.trainingTransactions||[]).filter(o=>Date.parse(o.createdAt)>=range.start.getTime()&&Date.parse(o.createdAt)<range.end.getTime());
 const usage=(store.serviceUsage||[]).filter(x=>Date.parse(x.time)>=range.start.getTime()&&Date.parse(x.time)<range.end.getTime());
 const sum=(fn:(r:typeof rows[number])=>number)=>rows.reduce((n,r)=>n+fn(r),0);
 return <div className="business-overview"><div className="heading"><div><h1>资源运营概况</h1><p>按订单创建时间及咨询、访问时间汇总本地模拟记录。</p></div><div className="actions"><button onClick={()=>navigate('商品管理')}>服务管理</button><button onClick={()=>navigate('订单管理')}>订单管理</button></div></div>
 <div className="business-period"><button onClick={()=>setOffset(n=>n-1)}>上一周</button><b>{range.start.toLocaleDateString('zh-CN')} — {new Date(range.end.getTime()-1).toLocaleDateString('zh-CN')}</b><button disabled={offset===0} onClick={()=>setOffset(n=>Math.min(0,n+1))}>下一周</button></div>
 <div className="business-tiles">{[['访问次数',sum(r=>r.stats.visits.length)],['新增咨询',sum(r=>r.stats.leads.length)],['订单',orders.length],['已交付',orders.filter(o=>o.status==='已交付').length],['已退款',orders.filter(o=>o.status==='已退款').length],['商品对话轮次',usage.length],['会话计费积分',usage.reduce((n,x)=>n+x.points,0).toFixed(4)]].map(([label,n])=><div className="business-tile" key={label}><span>{label==='商品对话轮次'?'服务对话轮次':label}</span><strong>{n}</strong></div>)}</div>
 <section><h2>分身经营明细</h2><p className="muted">订单按卖方归集，避免重复计算。状态为当前状态，服务为当前数量。</p><div className="table-wrap"><table><thead><tr><th>账号</th><th>访问</th><th>咨询</th><th>服务</th><th>售出订单</th></tr></thead><tbody>{rows.filter(r=>r.stats.visits.length||r.stats.leads.length||r.stats.products.length||orders.some(o=>o.sellerId===r.user.id)).map(r=><tr key={r.user.id}><td>{r.user.name}</td><td>{r.stats.visits.length}</td><td>{r.stats.leads.length}</td><td>{r.stats.products.length}</td><td>{orders.filter(o=>o.sellerId===r.user.id).length}</td></tr>)}</tbody></table></div>{!rows.some(r=>r.stats.visits.length||r.stats.leads.length||r.stats.products.length||orders.some(o=>o.sellerId===r.user.id))&&<p className="muted">所选周期暂无经营记录。</p>}</section></div>
}
