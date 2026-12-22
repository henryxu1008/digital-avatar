import {useState,useEffect} from 'react';
import {publicationServerMode,loadPublications} from './community-publication-client';
import type {CommunityWork} from './community';
import {guestPublicWorks} from './community';
import type {Store} from './identity';
import './visitor-public-works.css';

function WorkIcon(){
 return <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5h11l6 6v16H9a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z"/><path d="M20 5v7h6M11 17h10m-10 5h7"/></svg>;
}

export function VisitorPublicWorks({store,selected,onSelect,onBack,onBrowse}:{store:Store;selected:string;onSelect:(id:string)=>void;onBack:()=>void;onBrowse:()=>void}){
 const [query,setQuery]=useState('');
 const [published,setPublished]=useState<CommunityWork[]>([]),[state,setState]=useState<'loading'|'ready'|'error'>('loading'),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(!publicationServerMode)return;
  let active=true;setState('loading');
  loadPublications('public').then(rows=>{if(active){setPublished(rows);setState('ready')}}).catch(()=>{if(active){setPublished([]);setState('error')}});
  return ()=>{active=false};
 },[retry,selected]);
 const works=guestPublicWorks(publicationServerMode?{...store,communityWorks:published}:store);
 if(publicationServerMode&&state!=='ready')return <section className="public-work-empty" role="status"><h2>{state==='loading'?'正在加载公开作品':'公开作品暂不可用'}</h2>{state==='error'&&<button onClick={()=>setRetry(n=>n+1)}>重试</button>}</section>;
 const work=works.find(w=>w.id===selected);
 if(selected)return <section className="public-work-reader">
  <button className="public-work-back" onClick={onBack}>← 返回公开作品</button>
  {work?<><div className="public-work-reader-heading"><span className="public-work-kind">{work.kind||'学习作品'}</span><h1>{work.title}</h1><p>{work.description}</p></div>
   <div className="visitor-work-content">{work.content}</div><p className="visitor-section-hint">公开作品可免登录浏览。收藏和评论需使用获得授权的学生账号。</p><a href="#/login/学生端">进入学生端</a></>:
   <div className="public-work-empty"><span className="public-work-icon"><WorkIcon/></span><h2>作品暂不可访问</h2><p>作品可能已撤回公开。</p><button onClick={onBack}>返回作品列表</button></div>}
 </section>;
 const rows=works.filter(w=>(w.title+' '+w.description).toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="public-works-page">
  <div className="public-works-heading"><div><h1>公开作品</h1><p>浏览经作者授权并审核公开的学习作品。</p></div><span className="public-works-count">共 {rows.length} 项</span></div>
  <section className="public-works-panel">
   <div className="public-works-toolbar"><h2>作品列表</h2><label className="public-work-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg><input aria-label="搜索作品" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索标题或简介"/></label></div>
   {rows.length?<div className="public-work-grid">{rows.map(w=><article className="public-work-card" key={w.id}>
    <div className="public-work-card-top"><span className="public-work-icon"><WorkIcon/></span><span className="public-work-kind">{w.kind||'学习作品'}</span></div>
    <h3>{w.title}</h3><p>{w.description}</p><button onClick={()=>onSelect(w.id)}>查看作品 <span aria-hidden="true">↗</span></button>
   </article>)}</div>:<div className="public-work-empty"><span className="public-work-icon"><WorkIcon/></span><h3>{query.trim()?'没有匹配的作品':'暂无公开作品'}</h3><p>{query.trim()?'试试其他关键词，或清除搜索。':'作者授权并审核通过的作品将在这里展示。'}</p>
    {query.trim()?<button onClick={()=>setQuery('')}>清除搜索</button>:<button onClick={onBrowse}>浏览资源广场</button>}</div>}
  </section>
 </div>;
}
