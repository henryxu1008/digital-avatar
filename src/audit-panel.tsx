import {useState} from 'react';
import type {Store,User} from './identity';
import {auditRecords,filterAudit} from './audit-records';
export function AuditPanel({store,user}:{store:Store;user:User}){
 const [query,setQuery]=useState(''),[actor,setActor]=useState(''),[day,setDay]=useState(''),[page,setPage]=useState(1),[detail,setDetail]=useState('');
 const all=auditRecords(store,user),rows=filterAudit(store,user,query,actor,day),pages=Math.max(1,Math.ceil(rows.length/15)),current=Math.min(page,pages),selected=rows.find(r=>r.id===detail);
 const name=(id:string)=>store.users.find(u=>u.id===id)?.name||id;
 return <section className="table-wrap"><h2>操作审计</h2><p className="muted">仅展示已记录的本地业务操作。登录与 API 服务日志需接入正式服务。</p><div className="course-filters"><input aria-label="搜索审计" placeholder="搜索操作或记录编号" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/><select aria-label="操作人" value={actor} onChange={e=>{setActor(e.target.value);setPage(1)}}><option value="">全部操作人</option>{[...new Set(all.map(a=>a.actorId))].map(id=><option key={id} value={id}>{name(id)} · {id}</option>)}</select><input aria-label="记录日期（UTC）" type="date" value={day} onChange={e=>{setDay(e.target.value);setPage(1)}}/>{(query||actor||day)&&<button onClick={()=>{setQuery('');setActor('');setDay('');setPage(1)}}>清除筛选</button>}</div>
 <table><thead><tr><th>时间</th><th>操作人</th><th>操作</th><th>详情</th></tr></thead><tbody>{rows.slice((current-1)*15,current*15).map(a=><tr key={a.id}><td>{new Date(a.time).toLocaleString('zh-CN')}</td><td>{name(a.actorId)}</td><td>{a.action}</td><td><button onClick={()=>setDetail(a.id)}>查看</button></td></tr>)}</tbody></table>
 {!rows.length&&<p className="empty">暂无匹配审计记录</p>}<div className="points-pagination"><span>共 {rows.length} 条 · 第 {current}/{pages} 页</span><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>
 {selected&&<div className="overlay" onClick={()=>setDetail('')}><div className="modal" role="dialog" aria-label="审计详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>审计详情</h2><button onClick={()=>setDetail('')}>关闭</button></div><p>记录编号：{selected.id}</p><p>操作人：{name(selected.actorId)} · {selected.actorId}</p><p>时间：{new Date(selected.time).toLocaleString('zh-CN')}</p><p>操作：{selected.action}</p></div></div>}</section>
}
