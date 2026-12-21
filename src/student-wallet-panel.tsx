import {useState} from 'react';
import type {Store,User,Ledger} from './identity';
import {studentWallet,redeemWalletCode,walletKinds,demoWalletCodes,walletCodeFor} from './student-wallet';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './student-wallet.css';

const tabs=['流水','课程额度','兑换码'] as const;
type Tab=typeof tabs[number];
export function StudentWallet({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const tabs:readonly Tab[]=user.role==='教师端'?['流水','兑换码']:['流水','课程额度','兑换码'];
 const wallet=studentWallet(store,user);
 const [tab,setTab]=useState<Tab>('流水'),[course,setCourse]=useState('全部'),[direction,setDirection]=useState('全部'),[query,setQuery]=useState(''),[page,setPage]=useState(1),[code,setCode]=useState(''),[confirm,setConfirm]=useState(false),[detail,setDetail]=useState<Ledger|null>(null);
 const close=()=>{setConfirm(false);setDetail(null)};
 const dialogRef=useDialogKeyboard(confirm||!!detail,close);
 const moveTab=(e:React.KeyboardEvent<HTMLButtonElement>,index:number)=>{
  const next=e.key==='ArrowRight'?(index+1)%tabs.length:e.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:-1;
  if(next<0)return;e.preventDefault();setTab(tabs[next]);(e.currentTarget.parentElement?.children[next] as HTMLElement|undefined)?.focus();
 };
 if(!wallet)return <p>当前账号无法查看个人钱包。</p>;
 const filtered=wallet.ledger.filter(l=>(course==='全部'||String(l.courseId??l.grantCourseId??'未关联')===course)&&(direction==='全部'||(direction==='收入'?l.amount>0:l.amount<0))&&l.reason.includes(query.trim()));
 const pages=Math.max(1,Math.ceil(filtered.length/15)),current=Math.min(page,pages);
 const candidate=walletCodeFor(store,code);
 const codeError=code.trim()&&!candidate?'兑换码无效、已停用、过期或用完。':candidate&&wallet.redeemed.includes(candidate.code)?'此兑换码已使用。':'';
 const redeem=()=>{const next=redeemWalletCode(store,user,code);if(next===store){notify('兑换失败：兑换码无效或已使用');close();return}setStore(next);close();setCode('');setTab('流水');setPage(1);setCourse('全部');setDirection('全部');setQuery('');notify('兑换成功，积分及流水已更新')};
 const courseName=(id?:number)=>id?store.courses.find(c=>c.id===id)?.name||'历史课程':'未关联';
 return <div className="student-wallet">
 <div className="heading"><div><h1>{user.role==='教师端'?'个人积分':'实验积分'}</h1><p>查看钱包余额、课程发放记录及积分使用明细。</p></div></div>
 <div className="wallet-cards"><div className="wallet-card wallet-total"><span>钱包总余额</span><strong>{wallet.balance.toFixed(4)}</strong><small>总余额 · 共享可用 {wallet.shared.toFixed(4)}</small></div>{walletKinds.map(k=><div className="wallet-card" key={k}><span>{k}积分</span><strong>{wallet.balances[k].toFixed(4)}</strong><small>{k==='赠送'?'含历史教学积分':'本地分类余额'}</small></div>)}<div className="wallet-card"><span>服务收益积分</span><strong>{wallet.earnings.toFixed(4)}</strong><small>可用于会话和积分分配</small></div></div>
 <section className="wallet-section"><div className="wallet-tabs" role="tablist" aria-label="钱包内容">{tabs.map((t,i)=><button role="tab" id={'wallet-tab-'+i} aria-controls="wallet-tabpanel" aria-selected={tab===t} tabIndex={tab===t?0:-1} onKeyDown={e=>moveTab(e,i)} className={tab===t?'selected':''} key={t} onClick={()=>setTab(t)}>{t}</button>)}</div>
 <div id="wallet-tabpanel" role="tabpanel" aria-labelledby={'wallet-tab-'+tabs.indexOf(tab)}>
 {tab==='流水'&&<><div className="course-list-toolbar"><h2>积分流水</h2><div className="course-filters"><select aria-label="流水课程" value={course} onChange={e=>{setCourse(e.target.value);setPage(1)}}><option>全部</option><option>未关联</option>{wallet.courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><select aria-label="流水收支" value={direction} onChange={e=>{setDirection(e.target.value);setPage(1)}}>{['全部','收入','支出'].map(d=><option key={d}>{d}</option>)}</select><input aria-label="搜索业务" placeholder="搜索业务" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></div></div>
 <div className="wallet-table"><table><thead><tr><th>业务说明</th><th>关联课程</th><th>积分变化</th><th>记录时间</th><th>操作</th></tr></thead><tbody>{filtered.slice((current-1)*15,current*15).map(l=><tr key={l.id}><td>{l.reason}</td><td>{courseName(l.courseId??l.grantCourseId)}</td><td>{l.amount>0?'+':''}{l.amount.toFixed(4)}</td><td>{l.id>1000000000000?new Date(l.id).toLocaleString('zh-CN'):'历史时间未知'}</td><td><button onClick={()=>setDetail(l)}>详情</button></td></tr>)}</tbody></table></div>
 {!filtered.length&&<div className="muted"><p>暂无匹配流水。</p>{(course!=='全部'||direction!=='全部'||query)&&<button onClick={()=>{setCourse('全部');setDirection('全部');setQuery('');setPage(1)}}>清除筛选</button>}</div>}
 {pages>1&&<div className="points-pagination"><span>共 {filtered.length} 条 · 第 {current}/{pages} 页</span><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</>}
 {tab==='课程额度'&&<><h2>课程额度</h2><p className="muted">课程专用积分优先用于对应课程，不足时使用共享积分。表中已用仅统计专用积分，完整扣费见流水。已撤权课程的专用余额不可用于其他课程。</p><div className="wallet-table"><table><thead><tr><th>课程</th><th>累计发放</th><th>专用积分已用</th><th>课程剩余</th><th>操作</th></tr></thead><tbody>{wallet.courses.map(c=><tr key={c.id}><td>{c.name}{!c.authorized&&<small> · 已撤销课程权限</small>}</td><td>{c.granted.toFixed(4)}</td><td>{c.used.toFixed(4)}</td><td>{c.remaining.toFixed(4)}</td><td><button onClick={()=>{setCourse(String(c.id));setDirection('全部');setQuery('');setPage(1);setTab('流水')}}>查看流水</button></td></tr>)}</tbody></table></div>{!wallet.courses.length&&<p className="muted">暂无关联课程。</p>}</>}
 {tab==='兑换码'&&<><h2>兑换积分</h2><p className="muted">输入管理端提供的兑换码，每个账号每码限用一次。</p><form className="wallet-redeem" onSubmit={e=>{e.preventDefault();if(candidate&&!codeError)setConfirm(true)}}><input aria-label="兑换码" placeholder="输入兑换码" value={code} maxLength={80} onChange={e=>setCode(e.target.value)}/><button className="primary" disabled={!candidate||!!codeError}>核对兑换</button></form>{codeError&&<p role="alert">{codeError}</p>}{demoWalletCodes.some(c=>walletCodeFor(store,c.code))&&<p className="muted">演示码 {demoWalletCodes.filter(c=>walletCodeFor(store,c.code)).map(c=>c.code+'（'+c.amount+' 积分）').join('、')}</p>}</>}
 </div></section>
 <p className="muted">Token 用量及任务成本需真实计量服务核验。</p>
 {(confirm||detail)&&<div className="overlay" onClick={close}><div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label={confirm?'确认兑换':'流水详情'} onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{confirm?'确认兑换':'流水详情'}</h2><button aria-label="关闭" onClick={close}>×</button></div>{confirm?<><p>将兑换 {candidate?.amount.toFixed(4)} {candidate?.kind}积分。</p><div className="modal-actions"><button onClick={close}>取消</button><button className="primary" onClick={redeem}>确认到账</button></div></>:detail&&<><p>业务 {detail.reason}</p><p>课程 {courseName(detail.courseId??detail.grantCourseId)}</p><p>变化 {detail.amount.toFixed(4)} 积分</p><p>记录编号 {detail.id}</p></>}</div></div>}
 </div>;
}
