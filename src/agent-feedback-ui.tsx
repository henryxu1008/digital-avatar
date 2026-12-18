import {useState} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {ownAgentFeedback,allAgentFeedback,saveAgentFeedback,resolveAgentFeedback} from './agent-feedback';
export function AgentFeedbackForm({store,user,platform,agent,setStore,notify}:{store:Store;user:User;platform:DiscoverAgent[];agent:DiscoverAgent;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const old=ownAgentFeedback(store,user).find(f=>f.agentId===agent.id);
 const [rating,setRating]=useState(old?.rating||5),[comment,setComment]=useState(old?.comment||'');
 return <section className="table-wrap"><h2>使用评价与反馈</h2><form onSubmit={e=>{e.preventDefault();const next=saveAgentFeedback(store,user,platform,agent.id,rating,comment);if(next===store){notify('评价未保存，请检查访问权限');return}setStore(next);notify('评价已保存')}}><label className="field">评分<select value={rating} onChange={e=>setRating(+e.target.value)}>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} 分</option>)}</select></label><label className="field">意见（可选）<textarea maxLength={1000} value={comment} onChange={e=>setComment(e.target.value)}/></label><button className="primary">{old?'更新评价':'提交评价'}</button></form>{old&&<p className="muted">处理状态：{old.status}{old.resolution?' · '+old.resolution:''}</p>}</section>
}
export function AgentFeedbackAdmin({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const rows=allAgentFeedback(store,user),[filter,setFilter]=useState('全部'),[selected,setSelected]=useState(''),[reply,setReply]=useState('');
 const current=rows.find(f=>f.id===selected);
 return <section className="table-wrap"><div className="course-list-toolbar"><h2>智能体评价记录</h2><select aria-label="评价状态" value={filter} onChange={e=>setFilter(e.target.value)}>{['全部','待处理','已处理'].map(x=><option key={x}>{x}</option>)}</select></div>
 {rows.filter(f=>filter==='全部'||f.status===filter).map(f=><article className="studio-task-row" key={f.id}><div><b>{f.agentName} · {f.rating} 分</b><small>{f.ownerId} · {f.status} · {new Date(f.updatedAt).toLocaleString('zh-CN')}</small></div><button onClick={()=>{setSelected(f.id);setReply('')}}>查看</button></article>)}
 {!rows.some(f=>filter==='全部'||f.status===filter)&&<p className="muted">暂无匹配评价</p>}
 {current&&<div className="overlay" onClick={()=>setSelected('')}><div className="modal" role="dialog" aria-label="评价详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{current.agentName}</h2><button onClick={()=>setSelected('')}>关闭</button></div><p>{current.rating} 分 · {current.status}</p><p>{current.comment||'无意见'}</p>{current.resolution&&<p>处理结果：{current.resolution}</p>}{current.status==='待处理'&&<><label className="field">处理结果<textarea maxLength={1000} value={reply} onChange={e=>setReply(e.target.value)}/></label><button className="primary" disabled={!reply.trim()} onClick={()=>{const next=resolveAgentFeedback(store,user,current.id,reply);if(next!==store){setStore(next);setSelected('');notify('已处理评价')}else notify('处理失败')}}>确认处理</button></>}</div></div>}
 </section>
}
