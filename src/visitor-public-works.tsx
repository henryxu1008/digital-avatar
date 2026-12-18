import {useState} from 'react';
import {guestPublicWorks} from './community';
import type {Store} from './identity';

export function VisitorPublicWorks({store,selected,onSelect,onBack}:{store:Store;selected:string;onSelect:(id:string)=>void;onBack:()=>void}){
 const [query,setQuery]=useState('');
 const works=guestPublicWorks(store);
 const work=works.find(w=>w.id===selected);
 if(selected)return <section className="visitor-detail-page">
  <button onClick={onBack}>← 返回公开作品</button>
  {work?<><div className="visitor-page-heading"><div><span className="visitor-kicker">已审核公开 · {work.kind||'学习作品'}</span><h1>{work.title}</h1><p>{work.description}</p></div></div><div className="visitor-work-content">{work.content}</div>
   <p className="visitor-section-hint">公开作品可免登录浏览。收藏和评论需使用获得授权的学生账号。</p><a href="#/login/学生端">进入学生端</a></>:
   <div className="visitor-empty"><h2>页面不可访问</h2><p>该作品当前无法查看。</p></div>}
 </section>;
 const rows=works.filter(w=>(w.title+' '+w.description).toLowerCase().includes(query.trim().toLowerCase()));
 return <section className="visitor-detail-page">
  <div className="visitor-page-heading"><div><span className="visitor-kicker">访客工作空间</span><h1>公开作品</h1><p>浏览经作者授权并审核公开的学习作品。</p></div><span className="visitor-count">共 {rows.length} 项</span></div>
  <label className="visitor-work-search">搜索作品 <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索标题或简介"/></label>
  <div className="visitor-order-list">{rows.map(w=><article className="visitor-order-row" key={w.id}><div><span className="visitor-status">{w.kind||'学习作品'}</span><h2>{w.title}</h2><p>{w.description}</p></div><div className="visitor-order-actions"><button onClick={()=>onSelect(w.id)}>查看作品 ↗</button></div></article>)}</div>
  {!rows.length&&<div className="visitor-empty"><p>{query?'暂无匹配的作品。':'暂无可公开浏览的作品。'}</p>{query&&<button onClick={()=>setQuery('')}>清除搜索</button>}</div>}
 </section>;
}
