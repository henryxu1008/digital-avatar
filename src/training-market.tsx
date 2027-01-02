import {revokeProductShare} from './service-sharing-client';
import {ServiceReviewDialog} from './service-review-dialog';
import {ProductPersonalityQueue} from './product-personality-queue';
import {ServiceReviewCard} from './service-review-card';
import {AvatarTestDialog} from './avatar-test-dialog';
import {canManageAdminPage} from './admin-roles';
import {useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import {isFull,activeUser} from './identity';
import {isPersonalUser} from './personal-access';
import {reviewTrainingProduct,adminUnpublishTrainingProduct,trainingPublishIssue} from './training-commerce';
import {weekRange,businessOverview} from './business-overview';
import {spendablePoints} from './wallet-allocation';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void};
export function TrainingGovernance({store,user,setStore,notify,mode='products'}:Props&{mode?:'products'}){
 const [selected,setSelected]=useState(''),[selectedVersion,setSelectedVersion]=useState(''),[note,setNote]=useState('');
 const [testing,setTesting]=useState(()=>{try{const saved=JSON.parse(sessionStorage.getItem('digital-avatar:pending-service-review-test:'+user.id)||'null');return saved?.userId===user.id&&typeof saved.ownerId==='string'&&typeof saved.productId==='string'?saved.ownerId+'-'+saved.productId:''}catch{return ''}});
 const [productQuery,setProductQuery]=useState(''),[productStatus,setProductStatus]=useState('全部'),[productLimit,setProductLimit]=useState(20);
 const actor=activeUser(store,user.id);
 if(!actor||!canManageAdminPage(store,actor,'商品管理'))return <p>当前账号无审核权限。</p>;
 const products=store.users.filter(u=>u.role==='学生端'||u.role==='教师端').flatMap(u=>(store.personal[u.id]?.trainingProducts||[]).map(p=>({owner:u,product:p})));
 const current=products.find(x=>x.owner.id+'-'+x.product.id===selected);
 const testItem=products.find(x=>x.owner.id+'-'+x.product.id===testing);
 const testAvatar=testItem&&store.personal[testItem.owner.id]?.avatars.find(a=>a.id===testItem.product.avatarId);
 const pending=products.filter(x=>x.product.status!=='草稿'&&(productStatus==='全部'||x.product.status===productStatus)&&[x.product.name,x.owner.name].join(' ').toLowerCase().includes(productQuery.trim().toLowerCase()));
 const issue=current?(current.owner.status!=='启用'?'账号已停用':trainingPublishIssue(store,current.owner,current.product)):undefined;
 const stale=!!current&&current.product.updatedAt!==selectedVersion;
 const closeReview=()=>{if(note.trim()&&!window.confirm('放弃尚未保存的审核意见？'))return;setSelected('');setNote('')};
 const dialogRef=useDialogKeyboard(!!current,closeReview);
 function review(approved:boolean){if(!current||stale)return;const next=reviewTrainingProduct(store,user,current.owner.id,current.product.id,approved,approved&&!note.trim()?'审核通过':note,selectedVersion);if(next===store){notify('审核失败，请检查意见及关联能力');return}setStore(next);setSelected('');setNote('');notify(approved?'审核发布成功':'审核结果已保存')}
 return <div className="training-commerce">{mode==='products'&&<section className="training-table"><div className="service-review-heading"><h2>师生服务</h2><p>审核师生提交的服务，管理发布状态。</p></div><div className="course-filters"><input aria-label="搜索师生服务" value={productQuery} onChange={e=>{setProductQuery(e.target.value);setProductLimit(20)}} placeholder="服务名称或作者姓名"/><select aria-label="师生服务状态" value={productStatus} onChange={e=>{setProductStatus(e.target.value);setProductLimit(20)}}>{['全部','待审核','已发布','审核未通过','已下架'].map(x=><option key={x}>{x}</option>)}</select><small>待审核 {products.filter(x=>x.product.status==='待审核').length} 件</small></div>{pending.length?<div className="service-review-grid">{pending.slice(0,productLimit).map(({owner,product:p})=><ServiceReviewCard key={owner.id+'-'+p.id} name={p.name} description={p.description} author={owner.name} status={p.status} category={p.policy?.category} pricing={p.policy? '按 Token 计费':p.price+' 积分'} date={new Date(p.updatedAt).toLocaleDateString('zh-CN')} onTest={store.personal[owner.id]?.avatars.some(a=>a.id===p.avatarId)?()=>setTesting(owner.id+'-'+p.id):undefined} onOpen={()=>{setSelected(owner.id+'-'+p.id);setSelectedVersion(p.updatedAt);setNote('')}}/>)}</div>:<p className="service-review-empty">{productQuery||productStatus!=='全部'?'没有匹配的服务。':'暂无提交运营的师生服务。'}</p>}{(productQuery||productStatus!=='全部')&&<button onClick={()=>{setProductQuery('');setProductStatus('全部');setProductLimit(20)}}>清除筛选</button>}{pending.length>productLimit&&<button onClick={()=>setProductLimit(n=>n+20)}>显示更多</button>}
 <ProductPersonalityQueue store={store} user={user} setStore={setStore} notify={notify}/></section>}

 {testItem&&testAvatar&&<AvatarTestDialog key={testing+testItem.product.updatedAt} store={store} user={user} avatar={testAvatar} review={testItem} setStore={next=>setStore(typeof next==='function'?next(store):next)} onClose={()=>setTesting('')}/> }
 {current&&<ServiceReviewDialog key={selected} store={store} user={user} owner={current.owner} product={current.product} setStore={setStore} dialogRef={dialogRef} stale={stale} issue={issue} note={note} setNote={setNote} onClose={closeReview} onReview={review} onUnpublish={()=>{if(!window.confirm('确定下架此服务？'))return;const next=adminUnpublishTrainingProduct(store,user,current.owner.id,current.product.id,note);if(next===store){notify('下架失败');return}setStore(next);setSelected('');setNote('');notify('服务已下架');if(current.product.policy?.courseId===undefined)revokeProductShare(current.owner.id,current.product.id,notify)}}/>}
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
