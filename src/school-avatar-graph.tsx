import {useEffect,useState} from 'react';
import {fragmentsSchema,mountsSchema,resourcePath,type Fragments} from '../shared/resource-api.ts';
import type {Avatar,Store} from './identity';
import {request} from './remote-teaching/client';
import {mountsPath} from './remote-teaching/resource-journal';
import {GraphWorkspace,useCompactGraph} from './knowledge-graph-view';
import type {KnowledgeGraph} from './knowledge-graph-data';

const empty:KnowledgeGraph={nodes:[],edges:[]};
type Selection={id:string;revision:number;page:number};
// This view is a graph of verified attachments, not a model-generated concept
// hierarchy. Neither source text nor embeddings are accepted from the browser.
export function SchoolAvatarGraph({store,avatar,onKnowledge}:{store:Store;avatar:Avatar;onKnowledge:()=>void}){
 const me=store.school,info=avatar.school,assets=store.schoolAssets;
 const [open,setOpen]=useState(false),[paths,setPaths]=useState(false),compact=useCompactGraph();
 const [generation,reload]=useState(0),[graph,setGraph]=useState<KnowledgeGraph>(),[error,setError]=useState('');
 const [selected,setSelected]=useState<Selection>(),[quote,setQuote]=useState<Fragments>();
 useEffect(()=>{
  setGraph(undefined);setQuote(undefined);setError('');
  if(!open||!me||!info||!assets)return;
  const control=new AbortController(),signal=control.signal;
  const load=async()=>{
   const checked=async()=>{const live=await request(mountsPath(info.avatarId),mountsSchema,me,signal);
    if(live.avatarId!==info.avatarId||live.avatarRevision!==info.revision||live.revision!==info.mountRevision)throw Error('分身的挂载已变化，请重新打开分身配置。');
    return live};
   const mounts=await checked(),allowed=new Map(mounts.links.map(p=>[p.resourceId,p.revision]));
   const resources=assets.resources.filter(r=>r.kind==='knowledge'&&r.available&&r.indexed&&allowed.get(r.resourceId)===r.revision);
   const result:KnowledgeGraph={nodes:[{id:'avatar',kind:'知识库',label:avatar.name,description:'当前分身的已授权资料。'}],edges:[]};
   for(const r of resources){result.nodes.push({id:r.resourceId,sourceId:r.resourceId,kind:'资料',label:r.title,description:'已挂载资料 · 版本 '+r.revision});result.edges.push({source:'avatar',target:r.resourceId,relation:'包含'})}
   if(selected){
    const valid=resources.some(r=>r.resourceId===selected.id&&r.revision===selected.revision);
    if(!valid)throw Error('资料已撤回或更新，请重新打开。');
    const pin=encodeURIComponent(selected.id),part=await request(resourcePath+'/'+pin+'/fragments?revision='+selected.revision+'&page='+selected.page+'&pageSize=5',fragmentsSchema,me,signal);
    const current=await checked();
    if(part.page!==selected.page||!current.links.some(p=>p.resourceId===selected.id&&p.revision===selected.revision))throw Error('来源已变化，请重新打开。');
    if(!signal.aborted)setQuote(part);
   }
   if(!signal.aborted)setGraph(result);
  };
  void load().catch(e=>{if(!signal.aborted)setError(e instanceof Error?e.message:'无法核对来源，请重新读取。')});
  return()=>control.abort();
 },[me,info,assets,avatar.name,open,selected,generation]);
 useEffect(()=>{if(!open)return;const change=()=>{setGraph(undefined);setQuote(undefined);reload(x=>x+1)};
  window.addEventListener('focus',change);document.addEventListener('visibilitychange',change);
  return()=>{window.removeEventListener('focus',change);document.removeEventListener('visibilitychange',change)}},[open]);
 const show=(id:string)=>{const row=assets?.resources.find(r=>r.resourceId===id);if(row){setQuote(undefined);setSelected({id,revision:row.revision,page:1})}};
 const close=()=>{setOpen(false);setQuote(undefined);setSelected(undefined);setError('')};
 return <section className="avatar-feature" aria-label="分身知识图谱"><h2>知识图谱</h2><p>查看此分身已挂载的资料及原文片段。这里只展示已核实的挂载关系，不会调用模型推断知识点。</p><div className="actions"><button type="button" disabled={!assets||!info} onClick={()=>setOpen(true)}>查看来源图谱</button><button type="button" onClick={onKnowledge}>管理知识库</button></div>
 {open&&<GraphWorkspace graph={graph??empty} compact={compact} course={false} remote title={avatar.name} paths={paths} setPaths={setPaths} heading="分身来源图谱" onClose={close} onSource={show}>
 {error?<div role="alert">{error} <button onClick={()=>{setSelected(undefined);reload(x=>x+1)}}>重新读取</button></div>:!graph?<p role="status">正在核对当前挂载及原件版本…</p>:selected&&quote?<section className="table-wrap" aria-label="资料来源"><button onClick={()=>{setQuote(undefined);setSelected(undefined)}}>返回来源图谱</button><h3>{graph.nodes.find(n=>n.sourceId===selected.id)?.label}</h3>{quote.items.map((r,i)=><p key={i}><b>{r.location}</b> · {r.text}</p>)}{!quote.items.length&&<p>当前没有可展示的原文片段。</p>}{quote.total>quote.pageSize&&<div className="actions"><button disabled={quote.page===1} onClick={()=>{setQuote(undefined);setSelected({...selected,page:selected.page-1})}}>上一页</button><small>第 {quote.page} 页</small><button disabled={quote.page*quote.pageSize>=quote.total} onClick={()=>{setQuote(undefined);setSelected({...selected,page:selected.page+1})}}>下一页</button></div>}</section>:undefined}
 </GraphWorkspace>}</section>;
}
