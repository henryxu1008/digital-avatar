import {useEffect,useMemo,useRef,useState} from 'react';
import {activeUser,classesFor,courseIds as authorizedCourseIds,grantPoints,roundPoints,type Store,type User} from './identity';
import {campusMonth,courseGrantUsage} from './course-grant-budget';
import {spendablePoints} from './wallet-allocation';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {teacherGrantRecords} from './teacher-course-credit-records';
import './teacher-course-credit.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const time=(n:number,actual?:string)=>{const stamp=actual&&Number.isFinite(Date.parse(actual))?Date.parse(actual):n;return stamp>1000000000000&&Number.isFinite(new Date(stamp).getTime())?new Date(stamp).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'历史时间未知'};
const pageSize=12;

export function TeacherCourseCreditPanel({store,user,setStore,notify}:Props){
 const [tab,setTab]=useState<'发放积分'|'发放记录'>('发放积分');
 const [courseId,setCourseId]=useState(''),[nextCourse,setNextCourse]=useState<string|null>(null);
 const [query,setQuery]=useState(''),[selected,setSelected]=useState<string[]>([]),[selectedOnly,setSelectedOnly]=useState(false);
 const [amount,setAmount]=useState(''),[page,setPage]=useState(0);
 const [pending,setPending]=useState<{id:string;courseId:number;classId:string;ids:string[];amount:number;fingerprint:string}|null>(null);
 const [detail,setDetail]=useState<string|null>(null),[error,setError]=useState('');
 const [recordQuery,setRecordQuery]=useState(''),[recordCourse,setRecordCourse]=useState(''),[recordPage,setRecordPage]=useState(0);
 const [month,setMonth]=useState(()=>campusMonth(new Date()));
 useEffect(()=>{
  const refresh=()=>setMonth(campusMonth(new Date()));
  const timer=window.setInterval(refresh,30000);
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  return ()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)};
 },[]);
 const saving=useRef(false);
 function close(){setPending(null);setDetail(null);setNextCourse(null);setError('')}
 const dialog=useDialogKeyboard(!!pending||!!detail||nextCourse!==null,close);
 const actor=activeUser(store,user.id);
 const classes=useMemo(()=>actor?.role==='教师端'?classesFor(store,actor):[],[store,actor]);
 const classIds=new Set(classes.map(c=>c.id));
 const allowedCourseIds=new Set(authorizedCourseIds(store,user));
 const courses=store.courses.filter(c=>classIds.has(c.classId)&&allowedCourseIds.has(c.id));
 const course=courses.find(c=>String(c.id)===courseId),cls=classes.find(c=>c.id===course?.classId);
 const students=useMemo(()=>{
  const ids=new Set(cls?.studentIds||[]);
  return store.users.filter(u=>ids.has(u.id)&&u.role==='学生端'&&u.status==='启用');
 },[store,cls]);
 const selectedSet=new Set(selected),validIds=new Set(students.map(u=>u.id)),stale=selected.filter(id=>!validIds.has(id));
 const term=query.trim().toLowerCase();
 const filtered=students.filter(u=>(!selectedOnly||selectedSet.has(u.id))&&(!term||[u.name,u.id,u.studentNumber||''].join(' ').toLowerCase().includes(term)));
 const all=!!filtered.length&&filtered.every(u=>selectedSet.has(u.id)),some=filtered.some(u=>selectedSet.has(u.id));
 const valid=/^\d+(?:\.\d{1,4})?$/.test(amount.trim())&&Number(amount)>0&&Number(amount)<=1000000;
 const total=valid?roundPoints(Number(amount)*selected.length):0;
 const wallet=store.personal[user.id],available=Math.min(wallet?.points||0,spendablePoints(wallet?.ledger||[]));
 const budget=useMemo(()=>course?courseGrantUsage(store,course.id):undefined,[store,course,month]);
 const overBudget=budget?.remaining!==undefined&&total>budget.remaining;
 const records=useMemo(()=>teacherGrantRecords(store,user),[store,user]);
 const recordCourses=[...new Map(records.map(r=>[String(r.courseId??r.courseName),r.courseName])).entries()];
 const recordTerm=recordQuery.trim().toLowerCase();
 const filteredRecords=records.filter(r=>(!recordCourse||String(r.courseId??r.courseName)===recordCourse)&&
  (!recordTerm||[r.courseName,r.className,r.id,...r.recipients.flatMap(u=>[u.name,u.number,u.id])].join(' ').toLowerCase().includes(recordTerm)));
 const currentRecord=records.find(r=>r.id===detail);
 const pages=Math.max(1,Math.ceil(filtered.length/pageSize)),p=Math.min(page,pages-1);
 const recordPages=Math.max(1,Math.ceil(filteredRecords.length/pageSize)),rp=Math.min(recordPage,recordPages-1);
 function reviewFingerprint(ids:string[]){
  const byId=new Map(students.map(u=>[u.id,u]));
  return JSON.stringify([actor?.id,course?.id,cls?.id,available,budget?.month,budget?.used,budget?.limit,
   ids.map(id=>{const u=byId.get(id);return u?[id,u.name,u.studentNumber]:[id,null]})]);
 }
 const reviewChanged=!!pending&&pending.fingerprint!==reviewFingerprint(pending.ids);

 function applyCourse(id:string){setCourseId(id);setSelected([]);setQuery('');setSelectedOnly(false);setAmount('');setPage(0);setNextCourse(null)}
 function changeCourse(id:string){if(id===courseId)return;if(selected.length||amount.trim())setNextCourse(id);else applyCourse(id)}
 function toggle(id:string){setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id])}
 function selectFiltered(){
  const ids=new Set(filtered.map(u=>u.id));
  setSelected(old=>all?old.filter(id=>!ids.has(id)):[...new Set([...old,...ids])]);
 }
 function preview(){
  if(!course||!cls||!valid||!selected.length||stale.length||total>available||overBudget)return;
  saving.current=false;setError('');setPending({id:crypto.randomUUID(),courseId:course.id,classId:cls.id,ids:[...selected],amount:Number(amount),fingerprint:reviewFingerprint(selected)});
 }
 function confirm(){
  if(!pending||saving.current||reviewChanged)return;
  const currentMonth=campusMonth(new Date());
  if(currentMonth!==month){setMonth(currentMonth);return}
  saving.current=true;
  try{
   const next=grantPoints(store,user,pending.classId,pending.amount,pending.courseId,pending.id,pending.ids);
   if(next===store)throw new Error('发放未完成，请核对课程授权、共享余额及月度额度。');
   persistEditorStore(next,store);setStore(next);close();setSelected([]);setAmount('');setQuery('');setSelectedOnly(false);setPage(0);
   notify('积分已发放，师生流水已更新');
  }catch(e){saving.current=false;setError(e instanceof DOMException&&e.name==='QuotaExceededError'?'浏览器存储空间不足，发放未保存。请先备份并释放空间。':e instanceof Error?e.message:'保存失败，请重试。')}
 }
 function exportRecords(){
  const cell=(v:unknown)=>{let s=String(v??'');if(/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const rows:unknown[][]=[['批次','时间','课程','班级','学生账号','学生姓名','学号','积分']];
  for(const r of filteredRecords)for(const u of r.recipients)rows.push([r.id,time(r.ledger.id,r.ledger.grantTime),r.courseName,r.className,u.id,u.name,u.number,u.amount]);
  const blob=new Blob(['\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='课程积分发放记录.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <div className="teacher-credit">
  <header><h1>课程积分发放</h1><p>向所授课程的学生发放积分，查看发放记录。</p></header>
  <div className="tc-balance"><div><span>个人共享可用积分</span><strong>{fmt(available)}</strong></div><small>发放时扣除共享余额，学生获得对应课程积分。</small></div>
  <nav className="tc-tabs" aria-label="课程积分功能">{(['发放积分','发放记录'] as const).map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  {tab==='发放积分'?<div className="tc-grid">
   <section className="tc-panel"><h2>选择课程与学生</h2><p>仅显示当前授权的课程和班级。</p>
    <label>授课课程<select value={courseId} onChange={e=>changeCourse(e.target.value)}><option value="">请选择课程</option>{courses.map(c=><option key={c.id} value={c.id}>{c.name} · {classes.find(b=>b.id===c.classId)?.name} · {c.id}</option>)}</select></label>
    {!courses.length&&<p>暂无授权课程，请联系管理员核对授课关系。</p>}
    {courseId&&!course&&<p role="alert">所选课程已失去授权，请重新选择。</p>}
    {course&&cls&&<><div className="tc-context"><span>关联班级</span><b>{cls.name}</b><span>本月已发放 {fmt(budget?.used||0)}</span><span>{budget?.remaining===undefined?'月度额度未设上限':'月度剩余 '+fmt(budget.remaining)}</span></div>
     <label>搜索学生<input placeholder="姓名、学号或账号" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
     <div className="tc-list-head"><label><input type="checkbox" checked={all} ref={el=>{if(el)el.indeterminate=some&&!all}} disabled={!filtered.length} onChange={selectFiltered}/>选择筛选结果</label><span>共 {filtered.length} 人</span></div>
     <div className="tc-list">{filtered.slice(p*pageSize,(p+1)*pageSize).map(u=><label key={u.id}><input type="checkbox" checked={selectedSet.has(u.id)} onChange={()=>toggle(u.id)}/><b>{u.name}</b><small>{u.studentNumber||u.id} · {u.id}</small></label>)}
      {!filtered.length&&<p>{selectedOnly?'暂无符合条件的已选学生。':query?'没有匹配学生，请调整搜索条件。':'本班暂无启用学生。'}</p>}</div>
     <div className="tc-paging"><span>已选 {selected.length} 人</span>
      <button onClick={()=>{setSelectedOnly(!selectedOnly);setQuery('');setPage(0)}}>{selectedOnly?'查看全部':'仅看已选'}</button>
      {selected.length>0&&<button onClick={()=>{setSelected([]);setSelectedOnly(false);setPage(0)}}>清空选择</button>}
      {pages>1&&<><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1}/{pages}</span><button disabled={p===pages-1} onClick={()=>setPage(p+1)}>下一页</button></>}
     </div></>}
   </section>
   <section className="tc-panel"><h2>发放额度</h2><label>每人积分<input type="number" min="0.0001" max="1000000" step="0.0001" placeholder="输入积分数量" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
    {amount&&!valid&&<p role="alert">请输入大于零且不超过 1000000 的数值，最多四位小数。</p>}
    <div className="tc-summary"><div><span>发放人数</span><b>{selected.length} 人</b></div><div><span>发放总额</span><strong>{fmt(total)}</strong></div><div><span>预计共享余额</span><b>{fmt(Math.max(0,roundPoints(available-total)))}</b></div>
     {budget?.remaining!==undefined&&<div><span>预计月度剩余</span><b>{fmt(Math.max(0,roundPoints(budget.remaining-total)))}</b></div>}</div>
    {total>available&&<p role="alert">共享余额不足，请减少人数或金额。</p>}
    {overBudget&&<p role="alert">超出课程月度剩余额度，请调整发放数量。</p>}
    {!!stale.length&&<p role="alert">有 {stale.length} 名学生已失去授权。<button onClick={()=>setSelected(selected.filter(id=>validIds.has(id)))}>移除不可用学生</button></p>}
    <button className="tc-primary" disabled={!course||!selected.length||!valid||total>available||overBudget||!!stale.length} onClick={preview}>核对发放</button>
   </section>
  </div>:<section className="tc-panel"><div className="tc-record-head"><div><h2>我的发放记录</h2><p>仅显示本人发放的积分流水。</p></div><button disabled={!filteredRecords.length} onClick={exportRecords}>导出筛选记录</button></div>
   <div className="tc-record-filters"><label>课程<select value={recordCourse} onChange={e=>{setRecordCourse(e.target.value);setRecordPage(0)}}><option value="">全部课程</option>{recordCourses.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    <label>搜索记录<input placeholder="课程、班级、学生或批次" value={recordQuery} onChange={e=>{setRecordQuery(e.target.value);setRecordPage(0)}}/></label>
    {(recordQuery||recordCourse)&&<button onClick={()=>{setRecordQuery('');setRecordCourse('');setRecordPage(0)}}>清除筛选</button>}</div>
   <div className="tc-table"><table><thead><tr><th>时间</th><th>课程</th><th>班级</th><th>人数</th><th>发放总额</th><th>操作</th></tr></thead><tbody>
    {filteredRecords.slice(rp*pageSize,(rp+1)*pageSize).map(r=><tr key={r.id}><td>{time(r.ledger.id,r.ledger.grantTime)}</td><td>{r.courseName}</td><td>{r.className}</td><td>{r.recipients.length||'未记录'}</td><td>{fmt(-r.ledger.amount)}</td><td><button onClick={()=>setDetail(r.id)}>查看明细</button></td></tr>)}
   </tbody></table></div>{!filteredRecords.length&&<p>暂无符合条件的发放记录。</p>}
   <div className="tc-paging"><span>共 {filteredRecords.length} 条</span>{recordPages>1&&<><button disabled={!rp} onClick={()=>setRecordPage(rp-1)}>上一页</button><span>{rp+1}/{recordPages}</span><button disabled={rp===recordPages-1} onClick={()=>setRecordPage(rp+1)}>下一页</button></>}</div>
  </section>}
  {(pending||detail||nextCourse!==null)&&<div className="overlay" onClick={close}><div ref={dialog} className="modal tc-dialog" role="dialog" aria-modal="true" aria-label={pending?'确认课程积分发放':detail?'发放明细':'切换课程'} onClick={e=>e.stopPropagation()}>
   {pending?<><h2>确认课程积分发放</h2><p>{courses.find(c=>c.id===pending.courseId)?.name||'课程已撤权'} · {classes.find(c=>c.id===pending.classId)?.name||'班级已撤权'}</p>
    <div className="tc-summary"><div><span>接收人数</span><b>{pending.ids.length}</b></div><div><span>每人积分</span><b>{fmt(pending.amount)}</b></div><div><span>扣除共享积分</span><strong>{fmt(roundPoints(pending.amount*pending.ids.length))}</strong></div></div>
    <p>确认后立即入账。请核对接收范围。</p><div className="tc-detail-list">{pending.ids.slice(0,10).map(id=><div key={id}>{students.find(u=>u.id===id)?.name||id}</div>)}{pending.ids.length>10&&<small>另有 {pending.ids.length-10} 人</small>}</div>
    {reviewChanged&&<p role="alert">课程授权、学生名单、余额或预算已变化，请返回重新核对。</p>}
    {error&&<p role="alert">{error}</p>}<div className="modal-actions"><button onClick={close}>{reviewChanged?'返回核对':'取消'}</button><button className="tc-primary" disabled={reviewChanged} onClick={confirm}>确认发放</button></div></>:
    nextCourse!==null?<><h2>切换课程</h2><p>切换后将清空当前学生选择和积分数量。</p><div className="modal-actions"><button onClick={close}>取消</button><button className="tc-primary" onClick={()=>applyCourse(nextCourse)}>确认切换</button></div></>:
    <><h2>发放明细</h2>{currentRecord?<><p>{time(currentRecord.ledger.id,currentRecord.ledger.grantTime)} · {currentRecord.courseName} · {currentRecord.className}</p>
     <div className="tc-summary"><div><span>接收人数</span><b>{currentRecord.recipients.length}</b></div><div><span>发放总额</span><strong>{fmt(-currentRecord.ledger.amount)}</strong></div></div>
     <div className="tc-detail-list">{currentRecord.recipients.map(u=><div key={u.id}>{u.name} · {u.number} · {fmt(u.amount)} 积分</div>)}</div></>:<p>记录已不可访问。</p>}
     <div className="modal-actions"><button onClick={close}>关闭</button></div></>}
  </div></div>}
 </div>;
}
