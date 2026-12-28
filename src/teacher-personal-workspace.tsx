import {ModelTestResponse} from './model-test-response';
import {useMemo,useState} from 'react';
import type {Store,User} from './identity';
import {knowledgeFor,knowledgeSourceIssue,recordKnowledgeIds} from './personal-knowledge';
import {searchEntries} from './knowledge-reader';
import {useRead} from './artifact-reader';
import {readResource} from './resource-reader';
import {persistPrivateTurn} from './local-persistence';
import {saveLearningNote} from './learning-notes';

export function TeacherPersonalWorkspace({store,user,setStore,notify,onKnowledge,onNotes}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onKnowledge:()=>void;onNotes:()=>void}){
 const bases=knowledgeFor(store,user),[base,setBase]=useState(''),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[saved,setSaved]=useState(false);
 const selected=bases.find(b=>b.id===base)||bases[0];
 const [hits,setHits]=useState(new Map<string,string>()),[page,setPage]=useState(0),[busy,setBusy]=useState(false);
 const results=useMemo(()=>selected?.entries.filter(e=>e.enabled&&hits.get(e.id)===e.updatedAt&&!knowledgeSourceIssue(store,user,e))??[],[store,user,selected,hits]);
 const preview=useRead(useMemo(()=>search?()=>Promise.all(results.slice(page*10,page*10+10).map(e=>readResource(store,e))):undefined,[store,search,page,results]));
 async function run(){
  if(!selected||!query.trim()||busy)return;
  const q=query.trim();setBusy(true);
  try{
   const ids=await searchEntries(store,user,selected.id,q);
   const next=recordKnowledgeIds(store,user,selected.id,ids);
   if(next!==store)setStore(await persistPrivateTurn(next,store));
   setHits(new Map(selected.entries.filter(e=>ids.has(e.id)).map(e=>[e.id,e.updatedAt])));
   setSearch(q);setSaved(false);setPage(0);
  }catch(e){notify(e instanceof Error?e.message:'保存失败，请检查内容')}finally{setBusy(false)}
 }
 async function save(){
  if(!results.length||busy)return;
  setBusy(true);
  try{
   let content='';
   for(const e of results){
    content+=(content?'\n\n':'')+e.title+'\n'+(await readResource(store,e)).content;
    if(content.length>=20000)break;
   }
   const next=saveLearningNote(store,user,{title:('备课检索：'+search).slice(0,120),content:content.slice(0,20000)});
   if(next===store){notify('保存失败，请检查内容');return}
   setStore(await persistPrivateTurn(next,store));setSaved(true);notify('已保存至备课笔记');
  }catch(e){notify(e instanceof Error?e.message:'保存失败，请检查内容')}finally{setBusy(false)}
 }
 return <section className="table-wrap" style={{marginBottom:18}}><div className="course-list-toolbar"><div><h2>个人备课检索</h2><p className="muted">检索本人知识库原文，整理备课笔记。课程对话可在下方选择授权课程。</p></div><div className="actions"><button onClick={onKnowledge}>管理知识库</button><button onClick={onNotes}>备课笔记</button></div></div>
 {selected?<><form className="course-filters" onSubmit={e=>{e.preventDefault();run()}}><select aria-label="个人知识库" value={selected.id} onChange={e=>{setBase(e.target.value);setSearch('');setSaved(false)}}>{bases.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select><input aria-label="检索备课资料" placeholder="输入资料关键词" maxLength={500} value={query} onChange={e=>setQuery(e.target.value)}/><button className="primary" disabled={busy||!query.trim()}>检索</button></form>
 {search&&<div aria-live="polite">{preview.error?<p role="alert">{preview.error}<button onClick={preview.retry}>重试</button></p>:preview.loading?<p role="status">加载中…</p>:results.length?preview.data?.map(r=><article key={r.id} style={{marginTop:12}}><b>{r.title}</b><p style={{whiteSpace:'pre-wrap'}}>{r.content.slice(0,800)}</p></article>):<p>未找到匹配原文，请调整关键词。</p>}{results.length>10&&<><button disabled={!page} onClick={()=>setPage(page-1)}>上一页</button><button disabled={(page+1)*10>=results.length} onClick={()=>setPage(page+1)}>下一页</button></>}{!!results.length&&<button disabled={busy||saved} onClick={save}>{saved?'已保存':'保存至备课笔记'}</button>}</div>}</>:<p className="muted">尚无个人知识库，请先创建并添加资料。</p>}</section>
}

export function PersonalConversation({name,messages,onSend,onClose}:{name:string;messages:{q:string;a:string}[];onSend:(q:string)=>boolean;onClose:()=>void}){
 const [q,setQ]=useState('');
 return <div className="overlay" onClick={onClose}><div className="modal" role="dialog" aria-modal="true" aria-label={'与 '+name+' 对话'} onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>与 {name} 对话</h2><button onClick={onClose}>关闭</button></div><div className="messages" role="log">{messages.length?messages.map((m,i)=><div key={i}><div className="question">{m.q}</div><div className="answer"><ModelTestResponse text={m.a}/></div></div>):<p className="muted">输入问题开始本地配置测试。</p>}</div><form onSubmit={e=>{e.preventDefault();if(onSend(q)){setQ('')}}}><textarea aria-label="对话问题" maxLength={2000} value={q} onChange={e=>setQ(e.target.value)}/><div className="modal-actions"><button className="primary" disabled={!q.trim()}>发送</button></div></form><small className="muted">本地配置测试不调用正式模型。</small></div></div>
}
