import {useProductPage} from './product-pages';
import {productReference} from './directory-state';
import {getPlatformBrand} from './platform-brand';
import {brandName} from './platform-brand-mark';
import {organizationPath} from './organization-tree';
import {effectivePointRates,modelPointRates} from './model-point-pricing';
import {usesModelRates} from './service-policy';
import {retailPointRates} from './creator-pricing';
import {configuredModel} from './model-connection';
import {supportsText} from './model-capabilities';
import {translate,useLanguage} from './i18n';
import {brandText} from './platform-brand-text';
import {useEffect,useState} from 'react';
import {runtimeValues} from './runtime-settings';
import {publicProfile} from './consultation';
import {ArrowUpRight,MessageCircle,Share2} from 'lucide-react';
import {countMarketVisit} from './school-cases';
import {marketWorkspace} from './market-workspace-data';
import {marketEnabled} from './service-market-route.ts';
import {workspaceHref} from './market-workspace-data.ts';
import {avatarHref,serviceHref} from './app-routes';
import {LearningHeroArt} from './learning-hero-art';
import type {MarketEntry} from './market-conversations';
import type {Store} from './identity';
import {ServiceConsultationDialog} from './service-consultation-dialog';
import type {ConsultationSelection} from './service-consultation-dialog';
import {publicServiceConsultation,recordServiceVisit} from './service-consultation';
import type {Dispatch,SetStateAction} from 'react';

import {enabledServiceCategories,serviceCategoryPath,serviceCategorySettings} from './service-policy';

function SearchIcon(){return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>}
function ResourceIcon({kind,name}:{kind:string;name:string}){
 if(kind==='智能体'){
  if(/金融|财务/.test(name))return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M5 26h23M8 23v-7h4v7m4 0V12h4v11m4 0V7h4v16M5 12l9-5 5 2 8-6"/></svg>;
  if(/Python|编程|代码/i.test(name))return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="3" y="5" width="26" height="21" rx="4"/><path d="m12 12-4 4 4 4m8-8 4 4-4 4m-3-9-3 11"/></svg>;
  if(/写作|论文/.test(name))return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M19 5H7a3 3 0 0 0-3 3v18h17V16M9 11h7m-7 5h5m-5 5h7m3-10 7-7 3 3-7 7-5 2 2-5Z"/></svg>;
  if(/规划|计划/.test(name))return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="4" y="7" width="24" height="21" rx="4"/><path d="M10 4v6m12-6v6M4 13h24m-18 7 3 3 7-7"/></svg>;
 }
 return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">{kind==='教师分身'?<><path d="m3 11 13-6 13 6-13 6L3 11Z"/><path d="M8 14v8c5 4 11 4 16 0v-8M28 12v9"/></>:kind==='学生分身'?<><circle cx="16" cy="10" r="5"/><path d="M5 27c0-6 5-10 11-10s11 4 11 10H5Z"/></>:<><rect x="5" y="9" width="22" height="17" rx="5"/><path d="M16 9V5m-3 16h6M3 15v5m26-5v5"/><circle cx="16" cy="4" r="1.5"/><path d="M11 15h1m8 0h1" strokeWidth="3"/></>}</svg>
}
function DirectoryAvatar({image,kind,name}:{image?:string;kind:string;name:string}){
 const [failed,setFailed]=useState(false);
 return image&&!failed?<img src={image} alt="" onError={()=>setFailed(true)}/>:<ResourceIcon kind={kind} name={name}/>;
}
function ResourceIntro({text,more,less}:{text:string;more:string;less:string}){
 const [expanded,setExpanded]=useState(false);
 return <div className="directory-intro-wrap"><p className={'directory-card-intro'+(expanded?' expanded':'')}>{text}</p>
  {text.length>70&&<button type="button" className="directory-intro-toggle" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?less:more}</button>}
 </div>
}
export function MarketDirectory({store,setStore,actorId,entries,kind,query,setKind,setQuery,onOpen,onManage,onManageLabel='前往智能服务',workspace=false,countConsultVisit=true,consultSource='智能服务卡片'}:{store:Store;setStore:Dispatch<SetStateAction<Store>>;actorId?:string;entries:MarketEntry[];kind:string;query:string;setKind:(v:string)=>void;setQuery:(v:string)=>void;onOpen:(e:MarketEntry)=>void;onManage?:()=>void;onManageLabel?:string;workspace?:boolean;countConsultVisit?:boolean;consultSource?:'智能服务卡片'|'分享链接'}){
 const [shareKey,setShareKey]=useState<string|null>(null);
 const [copyStatus,setCopyStatus]=useState('');
 const [consult,setConsult]=useState<ConsultationSelection|null>(null);
 const language=useLanguage(),t=(zh:string,en:string)=>brandText(language,zh,en);
 const [subcategoryPath,setSubcategoryPath]=useState<string[]>([]);
 const [source,setSource]=useState('全部来源');
 const publishedKinds=entries.flatMap(e=>e.products[0]?.policy?.category?[e.products[0].policy.category]:[]);
 const indexed=serviceCategorySettings(store).filter(c=>productReference(store,'public-category',c.name)).map(c=>c.name);
 const available=[...new Set([...(workspace?[]:enabledServiceCategories(store)),...indexed,...publishedKinds])];
 const paths=available.map(c=>serviceCategoryPath(store,c));
 const kinds=[...new Set(['全部',...paths.map(p=>p[0])])];
 const levels:{parent:string;selected:string;options:string[]}[]=[];
 let parent=kind==='全部'?'':kind;
 if(parent&&kinds.includes(parent)){
  while(true){
   const depth=levels.length+1;
   const options=[...new Set(paths.filter(p=>p[depth-1]===parent&&p[depth]).map(p=>p[depth]))];
   if(!options.length)break;
   const chosen=subcategoryPath[levels.length]||'',selected=options.includes(chosen)?chosen:'';
   levels.push({parent,selected,options});if(!selected)break;parent=selected;
  }
 }
 const selectedPath=kind==='全部'?[]:[kind,...levels.map(l=>l.selected).filter(Boolean)];
 useEffect(()=>{if(!kinds.includes(kind))setKind('全部')},[kind,kinds.join('|'),setKind]);
 const sources=['全部来源','教师','学生','官方'];
 const sourceOf=(e:MarketEntry)=>e.kind==='教师分身'?'教师':e.kind==='学生分身'?'学生':'官方';
 const visible=entries.filter(e=>{
  const category=e.products[0]?.policy?.category||'',path=serviceCategoryPath(store,category);
  return (source==='全部来源'||sourceOf(e)===source)&&selectedPath.every((c,i)=>path[i]===c)&&
   [e.name,e.intro,e.providerName,...e.products.flatMap(p=>[p.name,...serviceCategoryPath(store,p.policy?.category||'')])].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 });
 const size=runtimeValues(store.runtimeConfig).directoryPageSize;
 const [page,setPage]=useState(1);
 const request=useProductPage(store,marketEnabled?undefined:{kind:'market',page,size,query,path:selectedPath,source});
 const official=visible.filter(e=>!e.ownerId),meta=request.page;
 const total=meta?meta.total+official.length:visible.length;
 const pages=Math.max(1,Math.ceil(total/size)),currentPage=Math.min(page,pages);
 useEffect(()=>{if(meta&&page>pages)setPage(pages)},[meta,page,pages]);
 useEffect(()=>setPage(1),[query,kind,subcategoryPath.join("|"),source,size]);
 const offset=(currentPage-1)*size;
 const byKey=new Map(visible.map(e=>[e.key,e]));
 const shown=meta?[...meta.keys.flatMap(k=>byKey.get(k)??[]),...official.slice(Math.max(0,offset-meta.total),Math.max(0,offset+size-meta.total))]:
  request.pending?[]:visible.slice(offset,offset+size);
 return <div className={'resource-directory'+(workspace?' resource-directory-workspace':'')}>
  {!workspace&&<section className="directory-banner"><div className="directory-banner-copy"><span className="directory-eyebrow"><i/> {brandName(getPlatformBrand(store))}</span><h1>{t('让 AI 成为你的学习伙伴','Your AI learning companion')}</h1><p>{t('探索已发布的学习服务，按业务分类查找知识答疑、学习规划与实践指导。','Explore published learning services for questions, planning and practical guidance.')}</p><div className="directory-hero-topics"><span>{t('知识答疑','Questions')}</span><span>{t('学习规划','Planning')}</span><span>{t('实践指导','Practice')}</span></div></div><LearningHeroArt/></section>}
  <section className="directory-content"><div className="directory-heading page-heading-card"><div><h2>{translate('资源广场')}</h2><p>{t('按业务分类筛选，或搜索名称与能力','Filter by category or search names and capabilities')}</p></div><div className="directory-tools"><div className="directory-search" role="search"><SearchIcon/><input aria-label={t('搜索公开资源','Search public resources')} placeholder={translate('搜索名称或能力')} value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label={t('清除搜索','Clear search')} onClick={()=>setQuery('')}>×</button>}</div></div></div>

   <div className="visitor-directory-filters directory-source-filters" aria-label={t('资源来源','Resource source')}>
    <span>{t('来源','Source')}</span>{sources.map(v=><button type="button" key={v} aria-pressed={source===v} className={source===v?'active':''} onClick={()=>setSource(v)}>{t(v,({'全部来源':'All sources','教师':'Teachers','学生':'Students','官方':'Platform'} as Record<string,string>)[v])}</button>)}
   </div>
   <div className="visitor-directory-filters" aria-label={t('业务分类','Categories')}><span>{t('业务分类','Category')}</span>{kinds.map(k=><button type="button" key={k} aria-pressed={kind===k} className={kind===k?'active':''} onClick={()=>{setKind(k);setSubcategoryPath([])}}>{translate(k)}</button>)}<span aria-live="polite">{t('共 '+total+' 项',total+' items')}</span></div>
   {levels.map((level,i)=><div key={level.parent} className="visitor-directory-filters directory-subcategories" aria-label={t('第 '+(i+2)+' 级分类','Category level '+(i+2))}>
    <span>{t('第 '+(i+2)+' 级','Level '+(i+2))}</span>
    <button type="button" aria-pressed={!level.selected} className={!level.selected?'active':''} onClick={()=>setSubcategoryPath(subcategoryPath.slice(0,i))}>{t('全部细分','All subcategories')}</button>
    {level.options.map(c=><button type="button" key={c} aria-pressed={level.selected===c} className={level.selected===c?'active':''} onClick={()=>setSubcategoryPath([...subcategoryPath.slice(0,i),c])}>{translate(c)}</button>)}
   </div>)}
   <div className="directory-grid">{shown.map(e=>{
    const product=e.products[0],category=serviceCategoryPath(store,product?.policy?.category||'').filter(Boolean).join(' / ');
    const profile=e.ownerId&&e.avatarId?publicProfile(store,{ownerId:e.ownerId,avatarId:e.avatarId},actorId):null;
    const provider=store.users.find(u=>u.id===e.ownerId);
    const org=provider?organizationPath(store,provider.orgId):'';
    const profileHref=profile&&e.ownerId&&e.avatarId?avatarHref(e.ownerId,e.avatarId):undefined;
    const policy=product?.policy;
    const rates=policy?(usesModelRates(policy)?store.models.filter(m=>m.enabled&&configuredModel(m)&&supportsText(m)).flatMap(m=>{const r=modelPointRates(store,m.id);return r?[retailPointRates(policy,r)]:[]}):[effectivePointRates(store,policy)].filter((r):r is NonNullable<typeof r>=>!!r)):[];
    const rateRange=(key:"inputRate"|"outputRate")=>{const values=[...new Set(rates.map(r=>Number(r[key])))].sort((a,b)=>a-b);return values.length>1?values[0]+"–"+values[values.length-1]:String(values[0]??"")};
    const reviews=(store.productFeedback||[]).filter(x=>x.ownerId===(e.ownerId||'platform')&&x.productId===product?.id);
    const remote=marketWorkspace(store);
    const service=remote?.state.actor&&product&&e.ownerId&&(!remote.visitor||remote.state.actor.permissions.includes('lead'))?
     {owner:{id:e.ownerId,name:e.providerName??e.ownerId},product}:!marketEnabled&&e.ownerId&&product?publicServiceConsultation(store,e.ownerId,product.id):null;
    return <article className={'directory-card tone-'+(e.kind==='教师分身'?'teacher':e.kind==='学生分身'?'student':'agent')} key={e.key}>
     <div className="directory-card-top">
      <div className="directory-icon"><DirectoryAvatar key={profile?.image||e.image||e.key} image={profile?.image||e.image} kind={e.kind} name={e.name}/></div>
      <span className="directory-kind">{e.kind==='智能体'?t('AI 智能体','AI agent'):t('AI 数字分身','AI avatar')}</span>
     </div>
     <div className="directory-card-body">
      <h3>{e.name}</h3>
      {category&&<small className="directory-category-path">{category}</small>}
      <ResourceIntro key={e.key} text={e.intro||t('公开资源','Public resource')} more={t('展开简介','Show more')} less={t('收起简介','Show less')}/>
      <div className="directory-card-meta">
       <span>{[e.providerName||t('平台','Platform'),org,provider?.role==='教师端'?provider.professionalTitle:undefined].filter(Boolean).join(' · ')}</span>
       {profileHref&&<a href={profileHref} target="_blank" rel="noopener noreferrer">{t('查看分身主页','View avatar profile')} <ArrowUpRight size={14} aria-hidden="true"/></a>}
      </div>
      <div className="directory-card-facts">
       {rates.length>0&&<span>{t('输入 ' ,'Input ')}{rateRange('inputRate')} · {t('输出 ','Output ')}{rateRange('outputRate')} {t('积分 / 1000 Token','credits / 1,000 tokens')}</span>}
       {reviews.length>0&&<span>{t('评分 ','Rating ')}{(reviews.reduce((n,x)=>n+x.rating,0)/reviews.length).toFixed(1)} / 5 · {reviews.length}</span>}
      </div>
     </div>
     <div className="directory-card-footer">
      <button type="button" className="directory-start-button" onClick={()=>{if(remote&&product)countMarketVisit(remote,product.id,product.updatedAt,'资源广场');onOpen(e)}}><MessageCircle size={16} aria-hidden="true"/>{translate('开始对话')}</button>
      <button type="button" className="directory-share-button" onClick={()=>{setCopyStatus('');setShareKey(e.key)}}><Share2 size={16} aria-hidden="true"/>{t('分享链接','Share link')}</button>
      {service&&e.ownerId!==actorId&&product&&<button className="directory-consult-button" type="button" onClick={()=>{
       if(countConsultVisit&&remote)countMarketVisit(remote,product.id,product.updatedAt,'资源广场');
       if(countConsultVisit&&!remote){const eventId=crypto.randomUUID();setStore(s=>recordServiceVisit(s,service.owner.id,product.id,eventId,actorId))}
       setConsult({ownerId:service.owner.id,productId:product.id,version:service.product.updatedAt,name:service.product.name,ownerName:service.owner.name,source:consultSource});
      }}>{t('服务咨询','Service inquiry')}</button>}
     </div>
    </article>
   })}</div>
   {pages>1&&<div className="runtime-pagination"><button disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>{t('上一页','Previous')}</button><span>{t('第 '+currentPage+' / '+pages+' 页','Page '+currentPage+' of '+pages)}</span><button disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>{t('下一页','Next')}</button></div>}
   {request.failed&&<p role="alert">{translate('目录读取失败，请重试。')}</p>}
   {!total&&!request.pending&&<div className="directory-empty"><div className="directory-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M9 13h6"/></svg></div><b>{entries.length?t('暂无匹配的公开资源','No matching public resources'):translate('暂无已发布商品')}</b><p>{entries.length?translate('试试其他关键词或业务分类。'):t('公开发布的服务会显示在这里，供你浏览和对话。','Published public services will appear here for browsing and conversations.')}</p>{(query||kind!=='全部'||source!=='全部来源')&&<button onClick={()=>{setQuery('');setKind('全部');setSubcategoryPath([]);setSource('全部来源')}}>{t('清除筛选','Clear filters')}</button>}{!entries.length&&!query&&kind==='全部'&&onManage&&<button onClick={onManage}>{translate(onManageLabel)}</button>}</div>}
  </section>
  {shareKey&&<div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setShareKey(null)}}><div className="modal" role="dialog" aria-modal="true" aria-label={t('分享链接','Share link')}><div className="modal-head"><h2>{t('分享链接','Share link')}</h2><button type="button" onClick={()=>setShareKey(null)} aria-label={t('关闭','Close')}>×</button></div><p className="muted">{t('分享已发布服务。实际打开链接后计入商品访问，复制操作不计数。','Share this published service. Opening the link counts as a visit; copying does not.')}</p><label className="field">{t('服务链接','Service link')}<input readOnly value={new URL(workspaceHref(shareKey)??serviceHref(shareKey),location.href).href} onFocus={e=>e.currentTarget.select()}/></label>{copyStatus&&<p role="status">{copyStatus}</p>}<div className="modal-actions"><button type="button" onClick={()=>setShareKey(null)}>{t('关闭','Close')}</button><button type="button" className="primary" onClick={async()=>{try{await navigator.clipboard.writeText(new URL(workspaceHref(shareKey)??serviceHref(shareKey),location.href).href);setCopyStatus(t('链接已复制','Link copied'))}catch{setCopyStatus(t('请选中上方链接手动复制','Select and copy the link above'))}}}>{t('复制链接','Copy link')}</button></div></div></div>}
  {consult&&<ServiceConsultationDialog store={store} setStore={setStore} selection={consult} actorId={actorId} onClose={()=>setConsult(null)}/>}
 </div>
}
