import {countMarketVisit} from './school-cases';
import {marketEnabled} from './service-market-route.ts';
import {useMarketCatalog} from './market-catalog.ts';
import {marketWorkspace} from './market-workspace-data.ts';
import {visitorHref} from './app-routes';
import {navigateTo} from './browser-navigation';
import {serviceConsultationOpen} from './service-consultation-default.ts';
import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {marketEntries,visitorKey} from './market-conversations';
import {recordSharedServiceVisit} from './product-attribution';
import {ServiceConsultationDialog} from './service-consultation-dialog';
import {serviceCategoryPath} from './service-policy';
import {organizationPath} from './organization-tree';
import {MarketConversation} from './market-workspace';
import {sharedPublic,sharedPublicAction,sharingStatus} from './service-sharing-client';
import type {SharedSnapshot} from './service-sharing-client';

// Reuse the visit ID on refresh in the same tab session.
function sharedVisitId(key:string){
 const storageKey='shared-service-visit:'+key;
 try{let id=sessionStorage.getItem(storageKey);if(!id){id=crypto.randomUUID();sessionStorage.setItem(storageKey,id)}return id}
 catch{return crypto.randomUUID()}
}

// Preview is read-only until the visitor explicitly signs in or registers.
function enterSharedConversation(key:string,canPreview:boolean){
 sessionStorage.setItem('visitor-market-return',key);
 sessionStorage.setItem('visitor-market-return-source','分享链接');
 sessionStorage.setItem('visitor-market-auth-mode',canPreview?'preview':'login');
 navigateTo(visitorHref());
}

function LandingCard({name,image,category,provider,organization,title,providerKind,intro,onChat,onConsult,chatAvailable=true}:{name:string;image?:string;category?:string;provider?:string;organization?:string;title?:string;providerKind?:string;intro:string;onChat:()=>void;onConsult?:()=>void;chatAvailable?:boolean}){
 return <article className="shared-landing-card">
  <header className="shared-card-header">
   <div className="shared-landing-avatar">{image?<img src={image} alt={name+'头像'}/>:<span aria-hidden="true">AI</span>}</div>
   <div className="shared-card-identity"><span className="shared-landing-kicker">{providerKind||'AI 数字分身'}</span><h1>{name}</h1>{category&&<p className="shared-landing-category">{category}</p>}</div>
  </header>
  <section className="shared-card-description"><h2>服务介绍</h2><p>{intro||'暂无服务介绍'}</p></section>
  {(provider||organization||title)&&<section className="shared-card-provider"><h2>服务提供者</h2><dl>
   {provider&&<div><dt>姓名</dt><dd>{provider}</dd></div>}
   {title&&<div><dt>职称</dt><dd>{title}</dd></div>}
   {organization&&<div><dt>所属组织</dt><dd>{organization}</dd></div>}
  </dl></section>}
  <footer className="shared-landing-actions"><button type="button" className="primary" onClick={onChat} disabled={!chatAvailable}>开始对话</button>
   {onConsult&&<button type="button" onClick={onConsult}>咨询服务</button>}</footer>
  {!chatAvailable&&<p className="shared-card-note">此分享服务尚未接入跨设备对话。</p>}
 </article>;
}

function LocalSharedServicePage({store,setStore,platform,serviceKey,user,initialChat=false}:{store:Store;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];serviceKey:string;user?:User;initialChat?:boolean}){
 const entry=marketEntries(store,platform).find(e=>e.key===serviceKey);
 const personal=user&&['教师端','学生端'].includes(user.role)?user:undefined;
 const visitorId=marketEnabled?(marketWorkspace(store)?.visitor?marketWorkspace(store)?.state.actor?.sub:undefined):sessionStorage.getItem('digital-avatar-visitor');
 const visitor=marketEnabled?(visitorId?{id:visitorId}:undefined):store.visitorAccounts?.find(v=>v.id===visitorId&&v.status!=='停用');
 const viewer=personal?.id||(visitor?visitorKey(visitor.id):undefined);
 const visit=useRef({key:serviceKey,id:sharedVisitId(serviceKey),recorded:false});
 const [chat,setChat]=useState(initialChat),[consult,setConsult]=useState(false);
 useEffect(()=>{
  if(visit.current.key!==serviceKey)visit.current={key:serviceKey,id:sharedVisitId(serviceKey),recorded:false};
  if(!entry||visit.current.recorded)return;
  if(marketEnabled){
   if(!marketWorkspace(store)?.state.actor||!entry.products[0])return;
   visit.current.recorded=true;
   countMarketVisit(marketWorkspace(store),entry.products[0].id,entry.products[0].updatedAt,'分享链接');return;
  }
  visit.current.recorded=true;
  const id=visit.current.id;
  setStore(s=>recordSharedServiceVisit(s,entry,id,viewer));
 },[serviceKey,entry?.key,viewer,setStore]);
 function open(){
  if(personal||visitor){setChat(true);return}
  enterSharedConversation(serviceKey,!!entry);
 }
 const product=entry?.products[0];
 const owner=store.users.find(u=>u.id===entry?.ownerId);
 return <main className="shared-service-page shared-landing">
  <a className="shared-back" href={visitorHref()}>← 返回资源广场</a>
  {!entry?<div className="shared-landing-empty" role="status">该服务已下架或链接无效。</div>:chat&&(personal||visitor)?
   <><button type="button" onClick={()=>setChat(false)}>返回服务介绍</button><MarketConversation store={store} setStore={setStore} platform={platform} principal={personal?{userId:personal.id}:{visitorId:visitor!.id}} entryKey={serviceKey}/></>:
   <LandingCard name={entry.name} image={entry.image} intro={entry.intro} providerKind={entry.kind==='教师分身'?'教师分身':entry.kind==='学生分身'?'学生分身':'官方智能体'} provider={owner?.name||entry.providerName||'平台'} organization={owner?organizationPath(store,owner.orgId)||undefined:undefined} title={owner?.professionalTitle}
    category={product?.policy?.category?serviceCategoryPath(store,product.policy.category).join(' / '):undefined}
    onChat={open} onConsult={entry.ownerId&&product&&viewer!==entry.ownerId&&(marketEnabled?
     !!marketWorkspace(store)?.state.actor&&(!marketWorkspace(store)?.visitor||marketWorkspace(store)?.state.actor?.permissions.includes('lead')):serviceConsultationOpen(product))?()=>setConsult(true):undefined}/>}
  {consult&&entry?.ownerId&&product&&<ServiceConsultationDialog store={store} setStore={setStore} actorId={viewer} selection={{ownerId:entry.ownerId,productId:product.id,version:product.updatedAt,name:entry.name,ownerName:entry.providerName||'服务作者',source:'分享链接'}} onClose={()=>setConsult(false)}/>}
 </main>;
}

type SharedPageProps=Parameters<typeof LocalSharedServicePage>[0];
export function SharedServicePage(props:SharedPageProps&{expired?:boolean}){
 const store=useMarketCatalog(props.store,props.user?.id);
 const [mode,setMode]=useState<'loading'|'local'|'remote'>('loading'),[item,setItem]=useState<SharedSnapshot|null>(null),[error,setError]=useState('');
 const [form,setForm]=useState(false),[receipt,setReceipt]=useState(''),[busy,setBusy]=useState(false),[localChat,setLocalChat]=useState(false);
 const [input,setInput]=useState({requestId:crypto.randomUUID(),name:'',contactType:'电子邮箱',contact:'',need:'',consent:false});
 useEffect(()=>{
  let active=true;
  async function load(){
   if(props.expired){setMode('remote');setItem(null);return}
   if(marketEnabled){setMode('local');return}
   let configured=false;try{configured=(await sharingStatus()).configured}catch{}
   if(!active)return;
   if(!configured){setMode('local');return}
   setMode('remote');
   try{
    const result=await sharedPublic(props.serviceKey);if(!active)return;
    setItem(result.item);
    await sharedPublicAction({action:'visit',key:props.serviceKey,event:sharedVisitId(props.serviceKey)});
   }catch(e){if(active)setError(e instanceof Error?e.message:'服务暂不可用。')}
  }
  void load();return()=>{active=false};
 },[props.serviceKey,props.expired]);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy)return;setBusy(true);setError('');
  try{const r=await sharedPublicAction({action:'lead',key:props.serviceKey,...input});setReceipt(r.id)}
  catch(e){setError(e instanceof Error?e.message:'提交失败。')}finally{setBusy(false)}
 }
 if(mode==='local')return <LocalSharedServicePage {...props} store={store}/>;
 if(mode==='loading')return <main className="shared-service-page" role="status">正在加载服务…</main>;
 const localEntry=marketEntries(props.store,props.platform).find(e=>e.key===props.serviceKey);
 function openChat(){
  const personal=props.user&&['教师端','学生端'].includes(props.user.role);
  const visitor=props.store.visitorAccounts?.find(v=>v.id===sessionStorage.getItem('digital-avatar-visitor')&&v.status!=='停用');
  if(personal||visitor){if(localEntry)setLocalChat(true);else setError('此服务的对话配置尚未同步到当前环境，请联系管理员。');return}
  enterSharedConversation(props.serviceKey,!!localEntry);
 }
 if(localChat&&localEntry)return <LocalSharedServicePage {...props} initialChat/>;
 return <main className="shared-service-page shared-landing"><a className="shared-back" href={visitorHref()}>← 返回资源广场</a>
  {!item?<p className="shared-landing-empty" role="alert">{error||'服务已下架或链接无效。'}</p>:<>
   <LandingCard name={item.name} image={item.image} category={item.category} intro={item.intro}
    providerKind={item.providerKind||(props.serviceKey.startsWith('service:platform:')?'官方智能体':localEntry?.kind==='教师分身'?'教师分身':localEntry?.kind==='学生分身'?'学生分身':'个人分身')} provider={item.providerName} organization={item.organization} title={item.title}
    onChat={openChat} onConsult={item.consultationEnabled?()=>{setForm(true);requestAnimationFrame(()=>document.getElementById("shared-inquiry-form")?.scrollIntoView({behavior:"smooth",block:"nearest"}))}:undefined}/>
   {form&&<section id="shared-inquiry-form" className="shared-inquiry-form"><h2>咨询服务</h2>{receipt?<p role="status">咨询已登记，编号 {receipt}</p>:<form onSubmit={submit}>
    <label className="field">称呼<input required maxLength={40} value={input.name} onChange={e=>setInput({...input,name:e.target.value})}/></label>
    <label className="field">联系方式类型<select value={input.contactType} onChange={e=>setInput({...input,contactType:e.target.value,contact:''})}><option>电子邮箱</option><option>手机号</option><option>微信</option></select></label>
    <label className="field">联系方式<input required maxLength={100} value={input.contact} onChange={e=>setInput({...input,contact:e.target.value})}/></label>
    <label className="field">咨询需求<textarea required maxLength={1000} value={input.need} onChange={e=>setInput({...input,need:e.target.value})}/></label>
    <label className="source"><input type="checkbox" required checked={input.consent} onChange={e=>setInput({...input,consent:e.target.checked})}/>我同意将上述信息提供给服务作者用于本次咨询。</label>
    <div className="actions"><button type="button" onClick={()=>setForm(false)}>取消</button><button className="primary" disabled={busy}>提交咨询</button></div>
   </form>}</section>}
   {error&&<p role="alert">{error}</p>}
  </>}
 </main>;
}
