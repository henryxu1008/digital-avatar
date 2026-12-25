import {ModelTestResponse} from './model-test-response';
import {useState} from 'react';
import type {Store,User} from './identity';
import {knowledgeFor,searchKnowledge,recordKnowledgeHits} from './personal-knowledge';
import {saveLearningNote} from './learning-notes';

export function TeacherPersonalWorkspace({store,user,setStore,notify,onKnowledge,onNotes}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onKnowledge:()=>void;onNotes:()=>void}){
 const bases=knowledgeFor(store,user),[base,setBase]=useState(''),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[saved,setSaved]=useState(false);
 const selected=bases.find(b=>b.id===base)||bases[0];
 const results=selected&&search?searchKnowledge(store,user,selected.id,search):[];
 function run(){if(!selected||!query.trim())return;const q=query.trim();setSearch(q);setSaved(false);setStore(recordKnowledgeHits(store,user,selected.id,q))}
 function save(){if(!results.length)return;const next=saveLearningNote(store,user,{title:('备课检索：'+search).slice(0,120),content:results.map(r=>r.title+'\n'+r.content).join('\n\n').slice(0,20000)});if(next===store){notify('保存失败，请检查内容');return}setStore(next);setSaved(true);notify('已保存至备课笔记')}
 return <section className="table-wrap" style={{marginBottom:18}}><div className="course-list-toolbar"><div><h2>个人备课检索</h2><p className="muted">检索本人知识库原文，整理备课笔记。课程对话可在下方选择授权课程。</p></div><div className="actions"><button onClick={onKnowledge}>管理知识库</button><button onClick={onNotes}>备课笔记</button></div></div>
 {selected?<><form className="course-filters" onSubmit={e=>{e.preventDefault();run()}}><select aria-label="个人知识库" value={selected.id} onChange={e=>{setBase(e.target.value);setSearch('');setSaved(false)}}>{bases.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select><input aria-label="检索备课资料" placeholder="输入资料关键词" maxLength={500} value={query} onChange={e=>setQuery(e.target.value)}/><button className="primary" disabled={!query.trim()}>检索</button></form>
 {search&&<div aria-live="polite">{results.length?results.map(r=><article key={r.id} style={{marginTop:12}}><b>{r.title}</b><p style={{whiteSpace:'pre-wrap'}}>{r.content.slice(0,800)}</p></article>):<p>未找到匹配原文，请调整关键词。</p>}{!!results.length&&<button disabled={saved} onClick={save}>{saved?'已保存':'保存至备课笔记'}</button>}</div>}</>:<p className="muted">尚无个人知识库，请先创建并添加资料。</p>}</section>
}

export function PersonalConversation({name,messages,onSend,onClose}:{name:string;messages:{q:string;a:string}[];onSend:(q:string)=>boolean;onClose:()=>void}){
 const [q,setQ]=useState('');
 return <div className="overlay" onClick={onClose}><div className="modal" role="dialog" aria-modal="true" aria-label={'与 '+name+' 对话'} onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>与 {name} 对话</h2><button onClick={onClose}>关闭</button></div><div className="messages" role="log">{messages.length?messages.map((m,i)=><div key={i}><div className="question">{m.q}</div><div className="answer"><ModelTestResponse text={m.a}/></div></div>):<p className="muted">输入问题开始本地配置测试。</p>}</div><form onSubmit={e=>{e.preventDefault();if(onSend(q)){setQ('')}}}><textarea aria-label="对话问题" maxLength={2000} value={q} onChange={e=>setQ(e.target.value)}/><div className="modal-actions"><button className="primary" disabled={!q.trim()}>发送</button></div></form><small className="muted">本地配置测试不调用正式模型。</small></div></div>
}
