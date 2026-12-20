import {useState} from 'react';
import type {Store,User} from './identity';
import {courseGrantUsage,saveCourseGrantBudget} from './course-grant-budget';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {persistEditorStore} from './local-persistence';

export function CourseBudgetPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [id,setId]=useState(''),[limit,setLimit]=useState(''),[removing,setRemoving]=useState(false),[error,setError]=useState('');
 const [baseline,setBaseline]=useState('');
 const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(0);
 const current=store.courses.find(c=>String(c.id)===id);
 const usage=current?courseGrantUsage(store,current.id):undefined;
 const version=(courseId:number)=>JSON.stringify(store.courseGrantBudgets?.find(b=>b.courseId===courseId)??null);
 const conflict=!!current&&baseline!==version(current.id);
 function close(){setId('');setRemoving(false);setError('')}
 const dialog=useDialogKeyboard(!!current,close);
 const courses=store.courses.filter(c=>(!query.trim()||[c.name,String(c.id)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))&&
  (!status||(store.courseGrantBudgets||[]).some(b=>b.courseId===c.id)===(status==='configured')));
 const max=Math.max(0,Math.ceil(courses.length/10)-1),p=Math.min(page,max);
 function save(value:number|undefined){
  if(!current)return;
  if(conflict){setError('额度已被其他页面修改，请载入最新额度。');return}
  if(value!==undefined&&(!Number.isFinite(value)||value<0||value>100000000||!/^\d+(?:\.\d{1,4})?$/.test(limit.trim()))){setError('请输入 0 至 100000000 的数值，最多四位小数。');return}
  if(value!==undefined&&value<(usage?.used||0)){setError('月度上限不能低于本月已发放积分。');return}
  const next=saveCourseGrantBudget(store,user,current.id,value);
  if(next===store){setError('额度未更新，请检查当前配置与权限。');return}
  try{persistEditorStore(next,store);setStore(next);close();notify(value===undefined?'课程上限已移除':'课程额度已更新')}
  catch(e){setError(e instanceof Error?e.message:'保存失败，请重试。')}
 }
 return <section className="table-wrap cw-budget"><h2>课程月度发放额度</h2><p>按北京时间自然月统计教师按课程发放的积分。管理员直接分配的共享积分不计入此额度。</p>
  <div className="cw-filters"><label>搜索课程<input placeholder="课程名称或编号" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
   <label>额度状态<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="">全部状态</option><option value="configured">已设置</option><option value="unset">未设置</option></select></label></div>
  <div className="cw-table-scroll"><table><thead><tr><th>课程</th><th>本月已发放</th><th>月度上限</th><th>剩余</th><th>操作</th></tr></thead>
   <tbody>{courses.slice(p*10,(p+1)*10).map(c=>{const r=courseGrantUsage(store,c.id);return <tr key={c.id}><td>{c.name}</td><td>{r.used}</td><td>{r.limit??'未设置'}</td><td>{r.remaining??'—'}</td>
    <td><button onClick={()=>{setId(String(c.id));setBaseline(version(c.id));setLimit(r.limit===undefined?'':String(r.limit));setError('');setRemoving(false)}}>{r.limit===undefined?'设置上限':'调整上限'}</button></td></tr>})}</tbody></table></div>
  {!courses.length&&<div className="cw-empty">暂无符合条件的课程。</div>}
  <div className="cw-pagination"><span>共 {courses.length} 门</span>{max>0&&<div><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1} / {max+1}</span><button disabled={p===max} onClick={()=>setPage(p+1)}>下一页</button></div>}</div>
  {current&&usage&&<div className="overlay" onClick={close}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="课程发放额度" onClick={e=>e.stopPropagation()}>
   <h2>{current.name}</h2><p className="muted">本月已发放 {usage.used} 积分</p>
   {conflict?<><p className="cw-inline-warning" role="alert">额度已在其他页面更新。请载入最新额度后继续。</p><div className="modal-actions"><button onClick={close}>取消</button>
    <button className="cw-primary" onClick={()=>{setBaseline(version(current.id));setLimit(usage.limit===undefined?'':String(usage.limit));setRemoving(false);setError('')}}>载入最新额度</button></div></>:
   removing?<><p className="cw-inline-warning">移除后本课程将不再受月度上限限制。</p><div className="modal-actions"><button onClick={()=>setRemoving(false)}>返回</button><button className="cw-primary" onClick={()=>save(undefined)}>确认移除</button></div></>:
    <form onSubmit={e=>{e.preventDefault();save(Number(limit))}}>
     <label className="field">月度上限<input type="number" min={usage.used} max="100000000" step="0.0001" required value={limit} onChange={e=>{setLimit(e.target.value);setError('')}}/></label>
     {error&&<p className="cw-error" role="alert">{error}</p>}
     <div className="modal-actions"><button type="button" onClick={close}>取消</button>{usage.limit!==undefined&&<button type="button" onClick={()=>setRemoving(true)}>移除上限</button>}
      <button className="cw-primary" disabled={!limit.trim()||Number(limit)===usage.limit}>保存额度</button></div>
    </form>}
  </div></div>}
 </section>
}
