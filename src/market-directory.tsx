import {getPlatformBrand} from './platform-brand';
import {brandName} from './platform-brand-mark';

import {translate,useLanguage} from './i18n';
import {brandText} from './platform-brand-text';
import {useEffect,useId} from 'react';
function HeroArtwork(){
 const id=useId().replace(/:/g,'');
 return <svg className="directory-art" viewBox="0 0 440 250" fill="none" aria-hidden="true">
  <defs>
   <linearGradient id={id+'top'} x1="140" y1="60" x2="278" y2="134" gradientUnits="userSpaceOnUse"><stop stopColor="#e0d5ff"/><stop offset="1" stopColor="#8b72ff"/></linearGradient>
   <linearGradient id={id+'left'} x1="150" y1="105" x2="220" y2="205" gradientUnits="userSpaceOnUse"><stop stopColor="#a892ff"/><stop offset="1" stopColor="#5033c7"/></linearGradient>
   <linearGradient id={id+'right'} x1="280" y1="95" x2="220" y2="205" gradientUnits="userSpaceOnUse"><stop stopColor="#8775ff"/><stop offset="1" stopColor="#4026aa"/></linearGradient>
   <radialGradient id={id+'glow'}><stop stopColor="#a897ff" stopOpacity=".48"/><stop offset="1" stopColor="#8c73ff" stopOpacity="0"/></radialGradient>
  </defs>
  <ellipse cx="222" cy="128" rx="204" ry="122" fill={'url(#'+id+'glow)'}/>
  <g stroke="#c7bcff" strokeOpacity=".28"><ellipse cx="220" cy="133" rx="186" ry="66" transform="rotate(-12 220 133)"/><ellipse cx="220" cy="133" rx="165" ry="49" transform="rotate(15 220 133)"/><ellipse cx="220" cy="133" rx="128" ry="92" transform="rotate(-25 220 133)"/><path d="m45 186 351-106M72 68l307 131" strokeDasharray="3 7"/></g>
  <path d="m151 104 69-39 69 39-69 40-69-40Z" fill={'url(#'+id+'top)'} stroke="#e1d8ff" strokeWidth="1.5"/>
  <path d="M151 104v70l69 40v-70l-69-40Z" fill={'url(#'+id+'left)'} stroke="#c1b0ff" strokeWidth="1.5"/>
  <path d="M289 104v70l-69 40v-70l69-40Z" fill={'url(#'+id+'right)'} stroke="#ad9cff" strokeWidth="1.5"/>
  <g stroke="#e4dcff" strokeOpacity=".65"><path d="m165 104 55-31 55 31-55 32-55-32Z"/><path d="m163 124 45 26v46l-45-26v-46Zm69 26 45-26v46l-45 26v-46Z"/><path d="m174 140 23 13m-23-3 16 9m53-6 23-13m-23 24 16-9"/></g>
  <g fill="#ded6ff"><circle cx="61" cy="112" r="4"/><circle cx="353" cy="74" r="5"/><circle cx="326" cy="199" r="3"/><circle cx="108" cy="185" r="3"/></g>
  <g stroke="#d1c6ff" strokeOpacity=".8"><path d="M91 48v12m-6-6h12M378 137v10m-5-5h10M122 26v8m-4-4h8"/></g>
 </svg>
}

import type {MarketEntry} from './market-conversations';
import type {Store} from './identity';
import {publicHash} from './consultation';

import {enabledServiceCategories} from './service-policy';

function pointRateLabel(policy:{inputRate:string;outputRate:string},language:'zh'|'en'){
 return language==='en'?'Input '+policy.inputRate+' / output '+policy.outputRate+' credits / 1,000 tokens':'输入 '+policy.inputRate+' / 输出 '+policy.outputRate+' 积分 / 1000 Token';
}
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
export function MarketDirectory({store,entries,kind,query,setKind,setQuery,onOpen,onManage}:{store:Store;entries:MarketEntry[];kind:string;query:string;setKind:(v:string)=>void;setQuery:(v:string)=>void;onOpen:(e:MarketEntry)=>void;onManage?:()=>void}){
 const language=useLanguage(),t=(zh:string,en:string)=>brandText(language,zh,en);
 const kinds=[...new Set(['全部',...enabledServiceCategories(store),...entries.flatMap(e=>e.products[0]?.policy?.category?[e.products[0].policy.category]:[])])];
 useEffect(()=>{if(!kinds.includes(kind))setKind('全部')},[kind,kinds.join('|'),setKind]);
 const visible=entries.filter(e=>(kind==='全部'||e.products[0]?.policy?.category===kind)&&[e.name,e.intro,e.providerName,...e.products.map(p=>p.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="resource-directory">
  <section className="directory-banner"><div className="directory-banner-copy"><span className="directory-eyebrow"><i/> {brandName(getPlatformBrand(store))}</span><h1>{t('让 AI 成为你的学习伙伴','Your AI learning companion')}</h1><p>{t('探索已发布的学习服务，按业务分类查找知识答疑、学习规划与实践指导。','Explore published learning services for questions, planning and practical guidance.')}</p><div className="directory-hero-topics"><span>{t('知识答疑','Questions')}</span><span>{t('学习规划','Planning')}</span><span>{t('实践指导','Practice')}</span></div></div><HeroArtwork/></section>
  <section className="directory-content"><div className="directory-heading"><div><h2>{translate('资源广场')}</h2><p>{t('按业务分类筛选，或搜索名称与能力','Filter by category or search names and capabilities')}</p></div><label className="directory-search"><SearchIcon/><input aria-label={t('搜索公开资源','Search public resources')} placeholder={translate('搜索名称或能力')} value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label={t('清除搜索','Clear search')} onClick={()=>setQuery('')}>×</button>}</label></div>
   <div className="visitor-directory-filters" aria-label={t('业务分类','Categories')}>{kinds.map(k=><button key={k} aria-pressed={kind===k} className={kind===k?'active':''} onClick={()=>setKind(k)}>{translate(k)}</button>)}<span>{t('共 '+visible.length+' 项',visible.length+' items')}</span></div>

   <div className="directory-grid">{visible.map((e,i)=><article className={'directory-card tone-'+(e.kind==='教师分身'?'teacher':e.kind==='学生分身'?'student':'agent')} key={e.key}>
    <div className="directory-card-top"><div className="directory-icon"><ResourceIcon kind={e.kind} name={e.name}/></div><span className="directory-kind">{translate(e.products[0]?.policy?.category||'公开服务')}</span></div>
    <h3>{e.name}</h3><p>{e.intro||t('公开资源','Public resource')}</p><small className="directory-provider">{t('提供者','Provider')} · {e.providerName||t('平台','Platform')}</small>
    {e.products[0]?.policy&&<div className="directory-services"><span>{pointRateLabel(e.products[0].policy,language)}</span></div>}<details className="directory-product-details"><summary>{t('商品详情','Product details')}</summary><p>{e.intro}</p>{(()=>{const rows=(store.productFeedback||[]).filter(x=>x.ownerId===(e.ownerId||'platform')&&x.productId===e.products[0].id);const rating=rows.length?(rows.reduce((n,x)=>n+x.rating,0)/rows.length).toFixed(1):'';return <p>{rows.length?t('评价 '+rating+' / 5 · '+rows.length+' 条','Rating '+rating+' / 5 · '+rows.length+' reviews'):t('暂无评价','No reviews yet')}</p>})()}</details><div className="directory-card-footer"><button onClick={()=>onOpen(e)}>{translate('开始对话')} <span aria-hidden="true">↗</span></button></div>
   </article>)}</div>
   {!visible.length&&<div className="directory-empty"><b>{entries.length?t('暂无匹配的公开资源','No matching public resources'):translate('暂无已发布商品')}</b><p>{entries.length?translate('试试其他关键词或业务分类。'):translate('商品经发布后会显示在资源广场。')}</p>{(query||kind!=='全部')&&<button onClick={()=>{setQuery('');setKind('全部')}}>{t('清除筛选','Clear filters')}</button>}{!entries.length&&onManage&&<button onClick={onManage}>{translate('前往技能商品')}</button>}</div>}
  </section>
 </div>
}
