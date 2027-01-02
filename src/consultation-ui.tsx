import {avatarHref,loginHref} from './app-routes';
import {Inbox,Clock3,MessagesSquare,CheckCircle2,Archive,Search,SlidersHorizontal,ArrowUpRight,MessageSquareText,Layers3} from 'lucide-react';
import './lead-workspace.css';
import {SharedLeadInbox} from './shared-lead-inbox';
import './shared-lead-inbox.css';

import {useEffect,useMemo,useRef,useState} from 'react';
import {leadPage,leadDetail,updateLead,receiptFor} from './lead-query';
import {HistoryReadStatus,useHistoryRead} from './history-list';
import {BusinessOverviewPanel} from './business-overview-panel';
import type {BusinessTarget} from './business-overview-panel';
import type {Store,User,Lead,LeadStatus} from './identity';
import {currentProject} from './local-persistence';
import {getPlatformBrand} from './platform-brand';
import {PlatformBrandMark,brandName} from './platform-brand-mark';
import {createLead,publicProfile,recordVisit,leadNextStates,validateConsultation} from './consultation';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {PublicRoute,ConsultationInput} from './consultation';
import {claimAvatarShare,shareAccess} from './personal-avatar';
import {getLanguage,useLanguage} from './i18n';
type SetStore=React.Dispatch<React.SetStateAction<Store>>;
const time=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false});
const statuses:('全部'|LeadStatus)[]=['全部','待跟进','跟进中','待成交','已成交','已完成','已关闭'];
const makeInput=():ConsultationInput=>({requestId:crypto.randomUUID(),name:'',contactType:'手机号',contact:'',need:'',consent:false});
export function AvatarProfileView({profile,onConsult,preview=false,accessText,onChat,onShare}:{profile:{id:number;name:string;intro:string;image?:string;consultation?:boolean;providerKind?:string;providerName?:string};onConsult?:()=>void;preview?:boolean;accessText?:string;onChat?:()=>void;onShare?:()=>void}){
 const language=useLanguage(),t=(zh:string,en:string)=>language==='en'?en:zh;
 return <><div className="visitor-profile"><span className="visitor-avatar">{profile.image?<img src={profile.image} alt={profile.name+t('头像',' avatar')}/>:profile.name.slice(0,1)||'AI'}</span><span className="visitor-kicker">{profile.providerKind||t('AI数字分身','AI avatar')}</span><h1>{profile.name}</h1>{profile.providerName&&<span className="visitor-profile-provider">{profile.providerName}</span>}<p>{profile.intro||t('暂无分身简介','No avatar description yet')}</p><div className="avatar-profile-actions">{onChat&&<button className="primary" onClick={onChat}>{t('开始对话','Start conversation')}</button>}{onShare&&<button onClick={onShare}>{t('分享主页','Share profile')}</button>}{profile.consultation&&(onConsult?<button className="primary" onClick={onConsult}>{t('服务咨询','Service inquiry')}</button>:preview?<button disabled>{t('服务咨询（预览）','Service inquiry (preview)')}</button>:null)}</div></div>{accessText&&<section className="visitor-section"><p className="muted">{accessText}</p></section>}</>
}
export function PublicAvatarPage({store,route,setStore,visitorId,embedded=false,onChat,onShare,onPlatform,platformHref=loginHref('学生端'),platformLabel='进入平台'}:{store:Store;route:PublicRoute;setStore:SetStore;visitorId?:string;embedded?:boolean;onChat?:()=>void;onShare?:()=>void;onPlatform?:()=>void;platformHref?:string;platformLabel?:string}){
 const [,refreshExpiry]=useState(0);useEffect(()=>{if(!route.ticket)return;const timer=window.setInterval(()=>refreshExpiry(n=>n+1),1000);return()=>window.clearInterval(timer)},[route.ticket]);
 const profile=publicProfile(store,route,visitorId);
 const visitId=useRef(crypto.randomUUID());
 const [open,setOpen]=useState(false),[input,setInput]=useState<ConsultationInput>(makeInput),[error,setError]=useState(''),[receipt,setReceipt]=useState('');
 const submitted=useRef(false);
 const [pending,setPending]=useState('');
 useEffect(()=>{
  if(!pending)return;
  let active=true;
  const timer=window.setTimeout(()=>{
   void receiptFor(route.ownerId,undefined,pending,route.avatarId).then(id=>{
    if(!active)return;
    if(!id)throw Error();
    setReceipt(id);setPending('');
   }).catch(()=>{
    if(active){submitted.current=false;setPending('');setError(getLanguage()==='en'?'Could not read project data from this browser.':'浏览器中的项目数据无法读取。')}
   });
  },0);
  return()=>{active=false;window.clearTimeout(timer)};
 },[pending,route.ownerId,route.avatarId]);
 const closeConsult=()=>{if(!receipt&&(input.name.trim()||input.contact.trim()||input.need.trim()||input.consent)&&!window.confirm('放弃尚未提交的咨询内容？'))return;setOpen(false)};
 const consultDialog=useDialogKeyboard(open,closeConsult);
 useEffect(()=>{if(profile){if(route.ticket&&visitorId)setStore(s=>claimAvatarShare(s,route.ownerId,route.avatarId,route.ticket!,visitorId));else if(!route.ticket&&visitorId!==route.ownerId)setStore(s=>recordVisit(s,route,visitId.current))}},[route.ownerId,route.avatarId,route.ticket,visitorId,!!profile,setStore]);
 useEffect(()=>{if(!profile?.consultation){setOpen(false);setReceipt('');setError('')}},[profile?.consultation]);
 const begin=()=>{submitted.current=false;setPending('');setReceipt('');setError('');setInput(makeInput());setOpen(true)};
 function submit(e:React.FormEvent){e.preventDefault();if(submitted.current)return;const message=validateConsultation(input);if(message){setError(message);return}
 let current:Store;
 try{current=currentProject()}catch{setError(getLanguage()==='en'?'Could not read project data from this browser.':'浏览器中的项目数据无法读取。');return}
 const result=createLead(current,route,input);if(result.error){setError(result.error);return}
 if(!result.id)return;submitted.current=true;setPending(input.requestId);setStore(result.store);setError('');}
 if(!profile)return <div className="visitor-shell"><div className="visitor-unavailable"><h1>页面不可访问</h1><p>该页面当前无法访问。若持有有效授权，可登录后重试。</p><a href={platformHref} onClick={onPlatform}>{route.ticket&&!visitorId?'登录后重试':'返回平台'}</a></div></div>;
 return <div className={embedded?"embedded-avatar-profile":"visitor-shell"}>{!embedded&&<div className="visitor-brand"><PlatformBrandMark brand={getPlatformBrand(store)}/><strong>{brandName(getPlatformBrand(store))}</strong><a href={platformHref}>{platformLabel}</a></div>}<main className={embedded?"embedded-avatar-main":"visitor-main"}><AvatarProfileView profile={profile} onChat={onChat} onShare={onShare} onConsult={profile.consultation?begin:undefined} accessText={route.ticket?(shareAccess(store,route.ownerId,route.avatarId,route.ticket,visitorId,'对话')?'此链接允许浏览与对话，使用已发布服务并按 Token 计费。':'此链接仅授权浏览。'):'公开主页可免登录浏览，开始对话需要登录。'}/></main>
 {open&&profile.consultation&&<div className="overlay" onClick={closeConsult}><div ref={consultDialog} className="modal consultation-modal" role="dialog" aria-modal="true" aria-label="服务咨询" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{receipt?'咨询已登记':'服务咨询'}</h2><button onClick={closeConsult} aria-label="关闭咨询">×</button></div>{receipt?<><div className="consult-success"><strong>✓ 已登记</strong><p>咨询编号：{receipt}</p><p>记录已保存到当前浏览器，可在对应分身的线索管理查看。</p></div><div className="modal-actions"><button className="primary" onClick={closeConsult}>完成</button></div></>:<form onSubmit={submit}><p className="muted">用于运营实训。本地记录不会跨设备发送，请使用虚构姓名、测试联系方式及需求。</p><label className="field">您的称呼<input maxLength={40} value={input.name} onChange={e=>setInput(v=>({...v,name:e.target.value}))} placeholder="请输入称呼"/></label><label className="field">联系方式类型<select value={input.contactType} onChange={e=>setInput(v=>({...v,contactType:e.target.value as Lead['contactType'],contact:''}))}><option>手机号</option><option>微信</option><option>电子邮箱</option></select></label><label className="field">联系方式<input required maxLength={100} value={input.contact} onChange={e=>setInput(v=>({...v,contact:e.target.value}))} placeholder={input.contactType==='手机号'?'1990000xxxx':input.contactType==='微信'?'test_wechat':'name@example.com'}/></label><label className="field">咨询需求<textarea required maxLength={1000} value={input.need} onChange={e=>setInput(v=>({...v,need:e.target.value}))} placeholder="请描述您需要的服务"/></label><label className="source consultation-consent"><input type="checkbox" checked={input.consent} onChange={e=>setInput(v=>({...v,consent:e.target.checked}))}/>我同意将上述信息提供给该分身所有者，用于本次咨询及联系。</label><div className="modal-actions"><button type="button" onClick={closeConsult}>取消</button><button type="submit" className="primary">提交咨询</button></div></form>}</div></div>}
 </div>
}
export function LeadWorkspace({store,user,setStore,page,navigate,navigateBusiness,initialDetail,initialStatus}:{store:Store;user:User;setStore:SetStore;page:string;navigate:(page:string)=>void;navigateBusiness:(page:string,target?:BusinessTarget)=>void;initialDetail?:string;initialStatus?:string}){
 const [status,setStatus]=useState<'全部'|LeadStatus>(statuses.includes(initialStatus as LeadStatus)?initialStatus as LeadStatus:'全部'),[avatar,setAvatar]=useState('全部'),[query,setQuery]=useState(''),[detail,setDetail]=useState<string|null>(initialDetail||null),[note,setNote]=useState(''),[next,setNext]=useState<LeadStatus>('跟进中'),[error,setError]=useState('');
 const draftTag=useRef<string|undefined>(undefined);
 const [index,selectPage]=useState(1),[saving,setSaving]=useState(false),[revision,reload]=useState(0);
 const listRequest=useMemo(()=>page!=='线索管理'?undefined:(signal:AbortSignal)=>leadPage(store,user,{source:avatar,status,term:query.trim(),page:index},signal),[page,avatar,status,query,index,store,user,revision]);
 const detailRequest=useMemo(()=>page!=='线索管理'||!detail?undefined:(signal:AbortSignal)=>leadDetail(store,user,detail,signal),[page,detail,store,user,revision]);
 const list=useHistoryRead(listRequest),record=useHistoryRead(detailRequest);
 const rows=list.data?.list.rows??[],all=list.data?.counts??{total:0,pending:0,following:0,waiting:0,won:0,completed:0,closed:0};
 const selected=record.data?.row,pages=list.data?.list.pages??1,current=list.data?.list.current??1;
 const closeDetail=()=>{if(saving)return;if(note.trim()&&!window.confirm('放弃尚未保存的内容？'))return;setDetail(null);setNote('');setError('')};
 const dialogRef=useDialogKeyboard(!!selected,closeDetail);
 const avatars=list.data?.sources??[];
 function show(l:Lead){draftTag.current=undefined;setDetail(l.id);setNote('');setNext(leadNextStates(l)[0]||l.status);setError('')}
 async function save(){
  if(!selected||!record.data||saving)return;
  if(!note.trim()){setError('请填写跟进内容或关闭原因。');return}
  if(draftTag.current!==record.data.cell.tag){setError('当前状态不允许此操作，请刷新后重试。');return}
  const target=leadNextStates(selected).includes(next)?next:leadNextStates(selected)[0];
  if(!target)return;
  setSaving(true);
  try{await updateLead(store,user,record.data.cell,target,note);draftTag.current=undefined;setNote('');setError('')}
  catch{setError('当前状态不允许此操作，请刷新后重试。')}
  finally{setSaving(false);if(store.school)reload(n=>n+1)}
 }
 const mask=(s:string)=>s.length<5?'•••':s.slice(0,3)+'••••'+s.slice(-2);
 const icons={'全部':Inbox,'待跟进':Clock3,'跟进中':MessagesSquare,'待成交':Clock3,'已成交':CheckCircle2,'已完成':CheckCircle2,'已关闭':Archive};
 const metric=(title:typeof status,value:number,sub:string)=>{
  const Icon=icons[title];
  return <button type="button" className={'lead-stat'+(status===title?' is-active':'')} aria-pressed={status===title} onClick={()=>{setStatus(title);selectPage(1)}}>
   <span className="lead-stat-top"><span>{title}</span><Icon size={17} strokeWidth={1.8} aria-hidden="true"/></span>
   <strong>{value}</strong><small>{sub}</small>
  </button>;
 };
 if(page!=='线索管理')return <BusinessOverviewPanel store={store} user={user} navigate={navigateBusiness}/>;
 return <div className="lead-workspace">
  <div className="lead-page-heading page-heading-card"><div><div className="lead-eyebrow"><MessageSquareText size={15}/> 服务运营</div><h1>线索管理</h1><p>查看并跟进用户主动提交的服务咨询。</p></div>
   <button type="button" className="lead-manage-link" onClick={()=>navigate('我的分身')}>管理我的分身 <ArrowUpRight size={15}/></button>
  </div>
  <div className="lead-stats" aria-label="按状态筛选线索">{metric('全部',all.total,'全部咨询')}{metric('待跟进',all.pending,'等待处理')}{metric('跟进中',all.following,'沟通中')}{all.waiting>0&&metric('待成交',all.waiting,'历史线索')}{all.won>0&&metric('已成交',all.won,'历史线索')}{metric('已完成',all.completed,'咨询完成')}{metric('已关闭',all.closed,'已结束')}</div>
  <section className="lead-list-panel">
   <div className="lead-list-heading"><div><h2>咨询记录</h2><p>按来源服务或关键词筛选记录</p></div><span className="lead-count">{list.data?.list.total??0} 条记录</span></div>
   <div className="lead-filters">
    <label className="lead-filter-select"><SlidersHorizontal size={16} aria-hidden="true"/><span className="sr-only">来源服务</span><select value={avatar} onChange={e=>{setAvatar(e.target.value);selectPage(1)}}><option value="全部">全部服务</option>{avatars.map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>
    <label className="lead-search"><Search size={17} aria-hidden="true"/><input aria-label="搜索线索" placeholder="搜索称呼、联系方式、服务或咨询内容" value={query} onChange={e=>{setQuery(e.target.value);selectPage(1)}}/>{query&&<button type="button" aria-label="清空搜索" onClick={()=>setQuery('')}>×</button>}</label>
   </div>
   {list.failed||list.loading?<HistoryReadStatus {...list}/>:rows.length?<div className="lead-table-wrap"><table className="lead-table"><thead><tr><th>客户</th><th>联系方式</th><th>来源服务</th><th>咨询时间</th><th>状态</th><th>操作</th></tr></thead>
    <tbody>{rows.map(l=><tr key={l.id}><td><span className="lead-person"><span className="lead-person-icon">{l.name.slice(0,1)||'客'}</span><b>{l.name}</b></span></td><td>{mask(l.contact)}</td><td>{l.productName||l.avatarName}</td><td>{time(l.createdAt)}</td><td><span className={'lead-status '+(l.status==='待跟进'?'pending':l.status==='跟进中'?'following':l.status==='已完成'?'completed':'closed')}>{l.status}</span></td><td><button type="button" className="lead-detail-link" onClick={()=>show(l)}>查看详情 <ArrowUpRight size={14}/></button></td></tr>)}</tbody>
   </table></div>:<div className="lead-empty"><span className="lead-empty-icon"><Layers3 size={24} strokeWidth={1.6}/></span><strong>{query||status!=='全部'||avatar!=='全部'?'没有匹配的咨询':'暂无咨询记录'}</strong>
    <p>{query||status!=='全部'||avatar!=='全部'?'尝试调整筛选条件。':'用户通过服务咨询提交信息后，记录会显示在这里。单纯浏览或开始对话不会生成线索。'}</p>
    {(query||status!=='全部'||avatar!=='全部')?<button type="button" onClick={()=>{setQuery('');setStatus('全部');setAvatar('全部')}}>清除筛选</button>:<button type="button" onClick={()=>navigate('我的分身')}>管理我的分身</button>}
   </div>}
   {pages>1&&<div className="sw-pages"><button disabled={current===1} onClick={()=>selectPage(current-1)}>上一页</button><span>{current}/{pages}</span><button disabled={current===pages} onClick={()=>selectPage(current+1)}>下一页</button></div>}
  </section>
  <HistoryReadStatus {...record}/>
 {!store.school&&<SharedLeadInbox ownerId={user.id}/>}
 {selected&&<div className="overlay" onClick={closeDetail}><div ref={dialogRef} className="modal consultation-modal" role="dialog" aria-modal="true" aria-label="线索详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>线索详情</h2><button disabled={saving} onClick={closeDetail} aria-label="关闭详情">×</button></div><div className="lead-detail-grid"><div><small>咨询编号</small><b>{selected.id}</b></div><div><small>状态</small><b>{selected.status}</b></div><div><small>客户称呼</small><b>{selected.name}</b></div><div><small>{selected.contactType}</small><b>{selected.contact}</b></div><div><small>来源服务</small><b>{selected.productName||selected.avatarName}</b></div><div><small>咨询来源</small><b>{selected.source}</b></div><div><small>授权时间</small><b>{time(selected.consentAt)}</b></div></div><h3>咨询需求</h3><p className="lead-note">{selected.need}</p><h3>跟进记录</h3>{!selected.followups.length?<p className="muted">暂无跟进记录</p>:selected.followups.map(f=><div className="lead-history" key={f.id}><small>{time(f.time)} · {f.status}</small><p>{f.note}</p></div>)}{error&&<p role="alert" className="consult-error">{error}</p>}{leadNextStates(selected).length>0&&<><label className="field">更新状态<select disabled={saving} value={leadNextStates(selected).includes(next)?next:leadNextStates(selected)[0]} onChange={e=>setNext(e.target.value as LeadStatus)}>{leadNextStates(selected).map(s=><option key={s}>{s}</option>)}</select></label><label className="field">跟进内容<textarea disabled={saving} maxLength={1000} value={note} onChange={e=>{if(!note)draftTag.current=record.data?.cell.tag;setNote(e.target.value)}} placeholder="记录沟通结果；关闭时填写原因"/></label><div className="modal-actions"><button className="primary" disabled={saving} onClick={save}>保存跟进</button></div></>}</div></div>}
 </div>;
}
export function PublicProfileActions({user,avatar}:{user:User;avatar:{id:number;visibility:string;consultation?:boolean}}){const href=avatarHref(user.id,avatar.id);const [message,setMessage]=useState('');if(avatar.visibility!=='公开')return null;return <><a className="visitor-link" href={href} target="_blank" rel="noopener">访问主页</a><button onClick={async()=>{try{const url=new URL(href,location.href);await navigator.clipboard.writeText(url.href);setMessage('链接已复制')}catch{setMessage('请打开主页并复制地址栏链接')}}}>复制主页链接</button>{message&&<small role="status">{message}</small>}</>}
