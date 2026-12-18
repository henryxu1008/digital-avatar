import {useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import {isFull,activeUser} from './identity';
import {isPersonalUser} from './personal-access';
import {publishedProducts,createTrainingOrder,reviewTrainingProduct,actTrainingOrder,refundStalledTrainingOrder,validCapability} from './training-commerce';
import type {TrainingOrder} from './training-commerce';
import {weekRange,businessOverview} from './business-overview';
import {spendablePoints} from './wallet-allocation';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void};
export function OrderLedger({store,user,orderId}:{store:Store;user:User;orderId:string}){
 const actor=activeUser(store,user.id);
 if(!isPersonalUser(actor))return null;
 const reasons=['模拟订单扣款','模拟订单结算','模拟订单退款','模拟订单人工退款','模拟订单结算'].map(r=>r+' · '+orderId);
 const entries=(store.personal[actor.id]?.ledger||[]).filter(l=>reasons.includes(l.reason));
 return <div><h3>本人关联流水</h3>{entries.length?entries.map(l=><p key={l.id}>{new Date(l.id).toLocaleString('zh-CN',{hour12:false})} · {l.reason.split(' · ')[0]} · {l.amount>0?'+':''}{l.amount.toFixed(4)} 积分</p>):<p className="muted">暂无本人关联流水。</p>}</div>;
}
export function TrainingMarket({store,user,setStore,notify,onOrder}:Props&{onOrder:(id:string)=>void}){
 const listings=publishedProducts(store,user);
 const [selection,setSelection]=useState(''),[input,setInput]=useState(''),[requestId,setRequestId]=useState(''),[query,setQuery]=useState('');
 const visible=listings.filter(x=>[x.product.name,x.product.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const item=listings.find(x=>x.ownerId+'-'+x.product.id===selection);
 const close=()=>{if(!input.trim()||window.confirm('放弃未提交的任务输入？'))setSelection('')};
 const dialogRef=useDialogKeyboard(!!item,close);
 function open(key:string){setSelection(key);setInput('');setRequestId(crypto.randomUUID())}
 function create(){if(!item)return;const next=createTrainingOrder(store,user,item.ownerId,item.product.id,input,requestId);if(next===store){notify('商品已失效或输入不符合要求');return}setStore(next);setSelection('');notify('模拟订单已创建，请确认扣款');onOrder(requestId)}
 return <section className="training-table"><h2>可购买的模拟技能商品</h2><p className="muted">仅展示其他学生已审核发布且能力有效的商品。确认订单后扣除模拟积分。</p>
 {listings.length>0&&<label className="field">搜索可购商品<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="商品名称或服务说明"/></label>}
 {visible.length?visible.map(({ownerId,product:p})=><div className="business-record" key={ownerId+p.id}><span><b>{p.name}</b> · {p.price} 积分<p>{p.description}</p></span><button onClick={()=>open(ownerId+'-'+p.id)}>填写任务</button></div>):query?<><p className="muted">没有匹配的商品。</p><button onClick={()=>setQuery('')}>清除搜索</button></>:<p className="muted">暂无可购买商品。可使用另一学生账号创建商品，经完整管理员审核发布后查看。</p>}
 {item&&<div className="overlay" onClick={close}><div ref={dialogRef} className="modal training-modal" role="dialog" aria-modal="true" aria-label="填写模拟订单" onClick={e=>e.stopPropagation()}><h2>填写模拟订单</h2><h3>{item.product.name}</h3><p>{item.product.description}</p><p>价格 {item.product.price} 积分</p><label className="field">任务输入<textarea maxLength={2000} value={input} onChange={e=>setInput(e.target.value)} placeholder="描述需要交付的内容"/></label><div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!input.trim()} onClick={create}>创建待确认订单</button></div></div></div>}
 </section>
}
export function TrainingOrderActions({store,user,setStore,notify,order}:Props&{order:TrainingOrder}){
 const act=(action:'confirm'|'cancel'|'deliver'|'fail')=>{const next=actTrainingOrder(store,user,order.id,action);if(next===store){notify('操作失败，请检查余额、商品状态及权限');return}setStore(next);notify('模拟订单状态已更新')};
 if(!order.buyerId)return null;
 const buyer=store.users.find(u=>u.id===order.buyerId),seller=store.users.find(u=>u.id===order.sellerId);
 const product=store.personal[order.sellerId||'']?.trainingProducts?.find(p=>p.id===order.productId);
 const available=!!seller&&seller.status==='启用'&&!!product&&product.status==='已发布'&&product.updatedAt===order.productVersion&&validCapability(store,seller,product);
 const wallet=store.personal[order.buyerId],balance=Math.min(wallet?.points||0,spendablePoints(wallet?.ledger||[])),insufficient=balance<Number(order.price);
 return <div><h3>任务输入</h3><p className="training-description">{order.input||'暂无'}</p><div className="modal-actions">
 {order.buyerId===user.id&&order.status==='待确认'&&<><button onClick={()=>act('cancel')}>取消订单</button><button disabled={!available||insufficient} className="primary" onClick={()=>{if(window.confirm('确认扣除 '+order.price+' 模拟积分？'))act('confirm')}}>确认并扣款</button></>}
 {order.sellerId===user.id&&order.status==='待执行'&&<><button onClick={()=>{if(window.confirm('模拟失败将退回买方积分，继续？'))act('fail')}}>模拟失败退款</button><button disabled={!available} className="primary" onClick={()=>{if(window.confirm('模拟交付并结算积分？'))act('deliver')}}>模拟成功交付</button></>}
 </div>{order.buyerId===user.id&&order.status==='待确认'&&<p className="muted">可用于商品的共享积分 {balance.toFixed(4)} · {!available?'商品已变更或失效，请取消后重新选择':insufficient?'共享积分不足，课程专用积分不可用于商品':'确认后扣款'}</p>}
 {order.sellerId===user.id&&order.status==='待执行'&&!available&&<p className="muted">商品能力已失效，可模拟失败退款。</p>}
 <p className="muted">本地教学模拟。交付结果由操作模拟生成，未调用真实 AI。</p></div>
}
export function TrainingGovernance({store,user,setStore,notify}:Props){
 const [selected,setSelected]=useState(''),[note,setNote]=useState(''),[orderId,setOrderId]=useState(''),[refundReason,setRefundReason]=useState('');
 const [productQuery,setProductQuery]=useState(''),[orderQuery,setOrderQuery]=useState(''),[orderStatus,setOrderStatus]=useState('全部'),[orderLimit,setOrderLimit]=useState(20);
 const actor=activeUser(store,user.id);
 if(!actor||!isFull(actor))return <p>当前账号无审核权限。</p>;
 const products=store.users.filter(u=>u.role==='学生端'||u.role==='教师端').flatMap(u=>(store.personal[u.id]?.trainingProducts||[]).map(p=>({owner:u,product:p})));
 const current=products.find(x=>x.owner.id+'-'+x.product.id===selected);
 const orders=store.trainingTransactions||[],order=orders.find(o=>o.id===orderId);
 const pending=products.filter(x=>x.product.status==='待审核'&&[x.product.name,x.owner.name].join(' ').toLowerCase().includes(productQuery.trim().toLowerCase()));
 const visibleOrders=orders.filter(o=>(orderStatus==='全部'||o.status===orderStatus)&&[o.id,o.productName].join(' ').toLowerCase().includes(orderQuery.trim().toLowerCase()));
 const canApprove=!!current&&current.owner.status==='启用'&&validCapability(store,current.owner,current.product);
 const closeReview=()=>{if(note.trim()&&!window.confirm('放弃尚未保存的审核意见？'))return;setSelected('');setNote('')};
 const closeOrder=()=>{if(refundReason.trim()&&!window.confirm('放弃尚未提交的退款原因？'))return;setOrderId('');setRefundReason('')};
 const dialogRef=useDialogKeyboard(!!current||!!order,()=>current?closeReview():closeOrder());
 function review(approved:boolean){if(!current)return;const next=reviewTrainingProduct(store,user,current.owner.id,current.product.id,approved,note);if(next===store){notify('审核失败，请检查意见及关联能力');return}setStore(next);setSelected('');setNote('');notify('审核结果已保存')}
 return <div className="training-commerce"><div className="heading"><div><h1>技能商品与订单</h1><p>审核商品，查看模拟订单及结算结果。</p></div></div><section className="training-table"><h2>待审核商品</h2><label className="field">搜索待审商品<input value={productQuery} onChange={e=>setProductQuery(e.target.value)} placeholder="商品名称或学生姓名"/></label>{pending.length?pending.map(({owner,product:p})=><div className="business-record" key={owner.id+p.id}><span>{p.name} · {owner.name} · {p.price} 积分</span><button onClick={()=>{setSelected(owner.id+'-'+p.id);setNote('')}}>审核</button></div>):<p className="muted">{productQuery?'没有匹配的待审商品。':'暂无待审核商品。'}</p>}</section>
 <section className="training-table"><h2>模拟订单</h2><div className="course-filters"><input aria-label="搜索治理订单" placeholder="订单编号或商品名称" value={orderQuery} onChange={e=>{setOrderQuery(e.target.value);setOrderLimit(20)}}/><select aria-label="订单状态" value={orderStatus} onChange={e=>{setOrderStatus(e.target.value);setOrderLimit(20)}}>{['全部','待确认','待执行','已交付','已退款','已取消'].map(x=><option key={x}>{x}</option>)}</select></div>{visibleOrders.length?visibleOrders.slice(0,orderLimit).map(o=><div className="business-record" key={o.id}><span>{o.productName} · {o.status} · {o.price} 积分</span><button onClick={()=>setOrderId(o.id)}>查看详情</button></div>):<p className="muted">{orderQuery||orderStatus!=='全部'?'没有匹配的订单。':'暂无模拟订单。'}</p>}{visibleOrders.length>orderLimit&&<button onClick={()=>setOrderLimit(n=>n+20)}>显示更多</button>}</section>
 {current&&<div className="overlay" onClick={closeReview}><div ref={dialogRef} className="modal training-modal" role="dialog" aria-modal="true" aria-label="商品审核" onClick={e=>e.stopPropagation()}><h2>商品审核</h2><h3>{current.product.name}</h3><p>{current.product.description}</p><p>定价 {current.product.price} 积分 · {current.owner.name}</p>{!canApprove&&<p className="muted">账号或关联能力已失效，仅可驳回。</p>}<label className="field">审核意见<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="modal-actions"><button onClick={closeReview}>取消</button><button disabled={!note.trim()} onClick={()=>review(false)}>驳回下架</button><button className="primary" disabled={!note.trim()||!canApprove} onClick={()=>review(true)}>审核发布</button></div></div></div>}
 {order&&<div className="overlay" onClick={closeOrder}><div ref={dialogRef} className="modal training-modal" role="dialog" aria-modal="true" aria-label="模拟订单详情" onClick={e=>e.stopPropagation()}><h2>{order.productName}</h2><p>{order.id} · {order.status} · {order.price} 积分</p>{order.sourceSessionId&&<p>来源 {order.sourceKind} · 会话 {order.sourceSessionId} · 分身 {order.sourceAvatarId}</p>}<p>任务 {order.taskId||'暂无'} · 退款 {order.refundId||'暂无'}</p><p>{order.result||'暂无交付结果'}</p>
 {order.status==='待执行'&&<><label className="field">异常退款原因<textarea maxLength={1000} value={refundReason} onChange={e=>setRefundReason(e.target.value)}/></label><button disabled={!refundReason.trim()} onClick={()=>{if(!window.confirm('确认追加退款流水？'))return;const next=refundStalledTrainingOrder(store,user,order.id,refundReason);if(next===store){notify('退款失败，请检查订单状态');return}setStore(next);setRefundReason('');notify('退款已记录')}}>人工退款</button></>}
 <button onClick={closeOrder}>关闭</button></div></div>}
 </div>
}

export function TrainingStatistics({store,user,navigate}:{store:Store;user:User;navigate:(p:string)=>void}){
 const [offset,setOffset]=useState(0),range=weekRange(offset),actor=activeUser(store,user.id);
 if(!actor||!isFull(actor))return <p>当前账号无统计权限。</p>;
 const students=store.users.filter(isPersonalUser);
 const rows=students.map(u=>({user:u,stats:businessOverview(store,u,range.start,range.end)}));
 const orders=(store.trainingTransactions||[]).filter(o=>Date.parse(o.createdAt)>=range.start.getTime()&&Date.parse(o.createdAt)<range.end.getTime());
 const sum=(fn:(r:typeof rows[number])=>number)=>rows.reduce((n,r)=>n+fn(r),0);
 return <div className="business-overview"><div className="heading"><div><h1>经营实训统计</h1><p>按订单创建时间及咨询、访问时间汇总本地模拟记录。</p></div><button onClick={()=>navigate('技能商品与订单')}>商品与订单治理</button></div>
 <div className="business-period"><button onClick={()=>setOffset(n=>n-1)}>上一周</button><b>{range.start.toLocaleDateString('zh-CN')} — {new Date(range.end.getTime()-1).toLocaleDateString('zh-CN')}</b><button disabled={offset===0} onClick={()=>setOffset(n=>Math.min(0,n+1))}>下一周</button></div>
 <div className="business-tiles">{[['访问次数',sum(r=>r.stats.visits.length)],['新增咨询',sum(r=>r.stats.leads.length)],['模拟订单',orders.length],['已交付',orders.filter(o=>o.status==='已交付').length],['已退款',orders.filter(o=>o.status==='已退款').length]].map(([label,n])=><div className="business-tile" key={label}><span>{label}</span><strong>{n}</strong></div>)}</div>
 <section><h2>分身经营明细</h2><p className="muted">订单按卖方归集，避免重复计算。状态为当前状态，商品为当前数量。</p><div className="table-wrap"><table><thead><tr><th>账号</th><th>访问</th><th>咨询</th><th>商品</th><th>售出订单</th></tr></thead><tbody>{rows.filter(r=>r.stats.visits.length||r.stats.leads.length||r.stats.products.length||orders.some(o=>o.sellerId===r.user.id)).map(r=><tr key={r.user.id}><td>{r.user.name}</td><td>{r.stats.visits.length}</td><td>{r.stats.leads.length}</td><td>{r.stats.products.length}</td><td>{orders.filter(o=>o.sellerId===r.user.id).length}</td></tr>)}</tbody></table></div>{!rows.some(r=>r.stats.visits.length||r.stats.leads.length||r.stats.products.length||orders.some(o=>o.sellerId===r.user.id))&&<p className="muted">所选周期暂无经营记录。</p>}</section></div>
}
