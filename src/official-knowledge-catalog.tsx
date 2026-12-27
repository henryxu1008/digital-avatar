import {KnowledgeGraphButton} from './knowledge-graph-button';
import {useEffect,useMemo,useState} from 'react';
import type {ReactNode} from 'react';
import type {Store} from './identity';
import {useKnowledgeBody} from './use-knowledge';
import {useRead} from './artifact-reader';
import {searchResourceIds} from './resource-reader';
import {publicOfficialKnowledge} from './official-knowledge-browse';
import {KnowledgeIllustration,KnowledgeIcon} from './knowledge-visuals';
import './official-knowledge-catalog.css';

function CatalogPager({page,total,size,onChange}:{page:number;total:number;size:number;onChange:(n:number)=>void}){
 const pages=Math.ceil(total/size);
 if(pages<=1)return null;
 return <div className="knowledge-pagination"><small>共 {total} 条 · 第 {page}/{pages} 页</small>
  <div className="actions"><button disabled={page<=1} onClick={()=>onChange(page-1)}>上一页</button>
   <button disabled={page>=pages} onClick={()=>onChange(page+1)}>下一页</button></div></div>;
}
export function OfficialKnowledgeCatalog({store,nav,onAvatars}:{store:Store;nav:ReactNode;onAvatars:()=>void}){
 const [selected,setSelected]=useState(''),[query,setQuery]=useState(''),[entryQuery,setEntryQuery]=useState(''),[entryId,setEntryId]=useState('');
 const [page,setPage]=useState(1),[entryPage,setEntryPage]=useState(1),[notice,setNotice]=useState('');
 const bases=useMemo(()=>publicOfficialKnowledge(store),[store]),base=bases.find(k=>k.id===selected);
 const term=query.trim().toLowerCase(),entryTerm=entryQuery.trim().toLowerCase();
 const filtered=bases.filter(k=>(k.name+' '+k.intro).toLowerCase().includes(term));
 const headers=useMemo(()=>{
  const ids=new Set(base?.entries.map(e=>e.id));
  return store.officialKnowledge?.find(b=>b.id===base?.id)?.entries.filter(e=>ids.has(e.id))??[];
 },[store,base]);
 const search=useRead(useMemo(()=>entryTerm&&base?(signal:AbortSignal)=>searchResourceIds(store,headers,entryTerm,signal):undefined,
  [entryTerm,base,store,headers]));
 const entries=(base?.entries||[]).filter(e=>!entryTerm||search.data?.has(e.id));
 const detail=useKnowledgeBody(store,headers.find(e=>e.id===entryId));
 const entry=base?.entries.find(e=>e.id===entryId);
 const current=Math.min(page,Math.max(1,Math.ceil(filtered.length/12)));
 const currentEntry=Math.min(entryPage,Math.max(1,Math.ceil(entries.length/20)));
 useEffect(()=>{
  if(selected&&!base){setSelected('');setEntryId('');setNotice('该知识库的开放状态已变更，请重新选择。')}
  else if(entryId&&!entry){setEntryId('');setNotice('该资料已停止开放，请重新选择。')}
 },[selected,base,entryId,entry]);
 const back=()=>{setSelected('');setEntryId('');setEntryQuery('');setEntryPage(1);setNotice('')};
 return <div className="knowledge-workspace official-knowledge-catalog">
  <section className="knowledge-hero"><div className="knowledge-hero-copy"><h1>知识库</h1><p>浏览平台开放的知识资料，或管理个人知识库。</p></div><KnowledgeIllustration/></section>
  {nav}
  {notice&&<p role="status" className="official-catalog-hint">{notice}</p>}
  {!base?<><div className="knowledge-list-heading"><h2>官方知识库 <span>{bases.length}</span></h2>
   <input type="search" aria-label="搜索官方知识库" placeholder="搜索官方知识库" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></div>
   <div className="knowledge-grid">{filtered.slice((current-1)*12,current*12).map(k=><article className="knowledge-card" key={k.id}>
    <div className="knowledge-card-head"><KnowledgeIcon/><div><h3>{k.name}</h3><small>官方知识库 · 只读</small></div></div>
    <p>{k.intro||'暂无简介'}</p>
    <div className="knowledge-card-metrics"><div><small>开放资料</small><strong>{k.entries.length}</strong></div><div><small>最近更新</small><span>{new Date(k.updatedAt).toLocaleDateString('zh-CN')}</span></div></div>
    <button className="primary" onClick={()=>{setSelected(k.id);setEntryQuery('');setEntryPage(1);setNotice('')}}>查看资料</button>
   </article>)}</div>
   {!filtered.length&&<section className="knowledge-empty"><KnowledgeIcon large/><h3>{bases.length?'没有匹配结果':'暂无开放的官方知识库'}</h3>
    <p>{bases.length?'请调整搜索内容。':'管理员启用并公开知识库后，将在这里显示。'}</p>
    {bases.length>0&&<button onClick={()=>{setQuery('');setPage(1)}}>清除搜索</button>}</section>}
   <CatalogPager page={current} total={filtered.length} size={12} onChange={setPage}/>
   <p className="official-catalog-hint">如需在分身中使用，请前往「我的分身 → 能力配置 → 选择知识库」。</p>
   {bases.length>0&&<div><button onClick={onAvatars}>前往我的分身</button></div>}
  </>:<>
   <button className="back-link" onClick={back}>← 返回官方知识库</button>
   <div className="knowledge-detail-head"><h2>{base.name}</h2><p>{base.intro||'暂无简介'}</p><small>官方知识库 · 只读</small></div>
   {entry?<section className="official-catalog-document"><button onClick={()=>setEntryId('')}>← 返回资料列表</button>
    <h3>{entry.title}</h3>{detail.error?<p role="alert">{detail.error}<button onClick={detail.retry}>重试</button></p>:<p>{detail.data?.content??'加载中…'}</p>}</section>:<>
    <div className="knowledge-list-heading"><h2>开放资料 <span>{base.entries.length}</span></h2><KnowledgeGraphButton scope="public" store={store} baseId={base.id} onSource={setEntryId}/>
     <input type="search" aria-label="搜索官方资料" placeholder="搜索资料名称或正文" value={entryQuery} onChange={e=>{setEntryQuery(e.target.value);setEntryPage(1)}}/></div>
    <div className="official-catalog-entries">{entries.slice((currentEntry-1)*20,currentEntry*20).map(e=><button key={e.id} onClick={()=>{setEntryId(e.id);setNotice('')}}><span>{e.title}</span><small>查看正文 →</small></button>)}</div>
    {search.error?<p role="alert">{search.error}<button onClick={search.retry}>重试</button></p>:search.loading?<p role="status">加载中…</p>:!entries.length&&<p className="official-catalog-hint">{base.entries.length?'没有匹配的资料。':'此知识库暂无开放资料。'}</p>}
    {!search.loading&&!entries.length&&!!entryQuery&&<button onClick={()=>{setEntryQuery('');setEntryPage(1)}}>清除搜索</button>}
    <CatalogPager page={currentEntry} total={entries.length} size={20} onChange={setEntryPage}/>
   </>}
  </>}
 </div>;
}
