import {useState} from 'react';
import type {Store,User} from './identity';
import {courseGrantUsage,saveCourseGrantBudget} from './course-grant-budget';
export function CourseBudgetPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [id,setId]=useState(''),[limit,setLimit]=useState('');const current=store.courses.find(c=>c.id===+id);
 function save(value:number|undefined){if(!current)return;const next=saveCourseGrantBudget(store,user,current.id,value);if(next===store){notify('额度无效或低于本月已发放量');return}setStore(next);setId('');setLimit('');notify('课程额度已更新')}
 return <section className="table-wrap"><h2>课程月度发放额度</h2><p className="muted">按 UTC 自然月统计课程发放总额。未设置额度的课程沿用现有发放规则。</p>
 <table><thead><tr><th>课程</th><th>本月已发放</th><th>月度上限</th><th>剩余</th><th>操作</th></tr></thead><tbody>{store.courses.map(c=>{const r=courseGrantUsage(store,c.id);return <tr key={c.id}><td>{c.name}</td><td>{r.used}</td><td>{r.limit??'未设置'}</td><td>{r.remaining??'—'}</td><td><button onClick={()=>{setId(String(c.id));setLimit(r.limit===undefined?'':String(r.limit))}}>设置</button></td></tr>})}</tbody></table>
 {current&&<div className="overlay" onClick={()=>setId('')}><div className="modal" role="dialog" aria-label="课程发放额度" onClick={e=>e.stopPropagation()}><h2>{current.name}</h2><label className="field">月度上限<input type="number" min="0" step="0.0001" value={limit} onChange={e=>setLimit(e.target.value)}/></label><div className="modal-actions"><button onClick={()=>setId('')}>关闭</button><button onClick={()=>save(undefined)}>移除上限</button><button className="primary" disabled={!limit.trim()} onClick={()=>save(+limit)}>保存额度</button></div></div></div>}</section>
}
