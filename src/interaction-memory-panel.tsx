import {useMemo,useState} from 'react';
import type {Store,User} from './identity';
import {interactionMemoriesFor,localInteractionEnabled,setLocalInteractionEnabled,removeInteractionMemory} from './interaction-memory';
type Props={store:Store;user:User;setStore:(s:Store|((current:Store)=>Store))=>void;notify:(message:string)=>void};
export function InteractionMemoryPanel({store,user,setStore,notify}:Props){
 const rows=interactionMemoriesFor(store,user),avatars=store.personal[user.id]?.avatars||[];
 const [person,setPerson]=useState('全部'),[kind,setKind]=useState('全部'),[search,setSearch]=useState('');
 const [deleting,setDeleting]=useState<string>();
 const targetKey=(row:typeof rows[number])=>row.groupId&&!row.participantId?'group:'+row.groupId:'person:'+row.participantId;
 const targetLabel=(row:typeof rows[number])=>row.groupId&&!row.participantId?`${row.groupName||'小组'} · 全组`:`${row.participantName}${row.groupName?' · '+row.groupName:''}`;
 const people=[...new Map(rows.map(row=>[targetKey(row),targetLabel(row)])).entries()];
 const filtered=useMemo(()=>rows.filter(row=>{
  const who=targetKey(row);
  return (person==='全部'||person===who)&&(kind==='全部'||kind===row.kind)&&[row.title,row.content,row.participantName,row.groupName,...(row.groupNames||[]),row.courseName,avatars.find(a=>a.id===row.avatarId)?.name].join(' ').toLowerCase().includes(search.trim().toLowerCase());
 }),[rows,person,kind,search,avatars]);
 const commit=(next:Store,message:string)=>{if(next===store){notify('操作未保存，请刷新后重试');return false}setStore(next);notify(message);return true};
 return <section className="table-wrap interaction-memory-panel">
  <div className="course-list-toolbar"><div><h2>分身互动记忆</h2><p className="memory-records-note">本机预览仅显示本人分身普通会话的可核对来源，不收集其他成员的发言。</p></div>
   <div className="course-filters"><select aria-label="按互动对象筛选" value={person} onChange={e=>setPerson(e.target.value)}><option value="全部">所有互动对象</option>{people.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select><select aria-label="按会话类型筛选" value={kind} onChange={e=>setKind(e.target.value)}><option value="全部">所有会话类型</option><option>普通会话</option><option>课程学习</option><option>小组会话</option></select><input aria-label="搜索互动记忆" placeholder="搜索对象、课程或记忆" value={search} onChange={e=>setSearch(e.target.value)}/></div>
  </div>
  <div className="semantic-memory-setting"><button type="button" role="switch" aria-label="保存本人分身互动记忆" aria-checked={localInteractionEnabled(store,user)} onClick={()=>setStore(s=>setLocalInteractionEnabled(s,user,!localInteractionEnabled(s,user)))}>保存本人分身互动记忆</button></div>
  <div className="interaction-memory-list" tabIndex={0} aria-label="互动记忆记录">{filtered.map(row=>{return <article className="interaction-memory-row" key={row.id}>
   <div className="interaction-memory-main"><div className="interaction-memory-heading"><div className="interaction-memory-title"><b>{row.title}</b>{(row.kinds||[row.kind]).map(value=><span key={value}>{value}</span>)}{row.semanticStatus==='ready'&&<span className="interaction-memory-semantic-ready">{row.semanticEmpty?'无稳定信息':'已语义蒸馏'}</span>}</div><div className="interaction-memory-actions"><button type="button" className="memory-danger" onClick={()=>setDeleting(row.id)}>删除</button></div></div>
    <div className="interaction-memory-meta"><span>{row.groupId&&!row.participantId?`全组：${row.groupName||'讨论小组'}`:`${row.participantName}${row.groupNames?.length?` · ${row.groupNames.join('、')}`:''}`}</span><span>分身：{avatars.find(a=>a.id===row.avatarId)?.name||'原分身已删除'}</span>{row.courseNames?.length?<span title={row.courseNames.join('、')}>课程：{row.courseNames.join('、')}</span>:null}<span>{row.turns} 次互动 · 更新于 {new Date(row.updatedAt).toLocaleDateString('zh-CN')}</span></div>
    <div className="interaction-memory-expand"><details className="interaction-memory-detail"><summary>查看互动记忆</summary><p>{row.content}</p></details><details className="interaction-memory-sources"><summary>查看来源会话 · {row.sourceRefs?.length||1}</summary>{row.sourceTurns?.length?<><ol>{[...row.sourceTurns].reverse().map((source,index)=><li key={source.ref+'-'+index}><div><b>{source.kind}</b><time>{new Date(source.time).toLocaleString('zh-CN')}</time>{source.courseId!==undefined&&<span>{store.courses.find(course=>course.id===source.courseId)?.name||'课程'}</span>}</div><p><strong>提问 / 发言：</strong>{source.question}</p>{source.answer&&<p><strong>分身回复：</strong>{source.answer}</p>}</li>)}</ol>{(row.sourceRefs?.length||0)>row.sourceTurns.length&&<p className="interaction-memory-source-empty">为控制记录体积，这里展示最近 {row.sourceTurns.length} 次对话摘录；累计来源 {row.sourceRefs?.length} 条。</p>}</>:<p className="interaction-memory-source-empty">旧记录没有保存来源摘录；后续新互动会显示原始提问和回复片段。</p>}</details></div>
   </div>
  </article>})}{!filtered.length&&<div className="empty">{rows.length?'没有符合筛选条件的互动记忆。':'还没有互动记忆。开启后，仅记录本人分身普通会话的来源。'}</div>}</div>
  <div className="study-pagination"><small>共 {filtered.length} 条互动记忆</small></div>
  {deleting&&<div className="overlay" onClick={()=>setDeleting(undefined)}><div className="modal memory-modal" role="dialog" aria-modal="true" aria-label="删除互动记忆" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>删除互动记忆</h2><button aria-label="关闭" onClick={()=>setDeleting(undefined)}>×</button></div><p>删除此条记忆不会删除原会话。</p><div className="modal-actions"><button onClick={()=>setDeleting(undefined)}>取消</button><button className="primary memory-danger-solid" onClick={()=>{if(commit(removeInteractionMemory(store,user,deleting),'互动记忆已删除'))setDeleting(undefined)}}>确认删除</button></div></div></div>}
 </section>;
}
