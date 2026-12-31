import {randomId} from './random-id.ts';
import {useEffect,useMemo,useRef,useState} from 'react';
import {activeUser,classesFor,courseIds as authorizedCourseIds,grantPoints,roundPoints,type Store,type User} from './identity';
import {campusMonth,courseGrantUsage} from './course-grant-budget';
import {spendablePoints} from './wallet-allocation';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {schoolSession} from './school-session';
import {schoolGrantRecords,teacherGrantRecords} from './teacher-course-credit-records';
import {remoteAccountCredits,transferAccountCredits,creditsChanged,useAccountBalance,courseReceipts,transferCourses,type CourseTransfer} from './account-credits-client';
import './teacher-course-credit.css';
import {ProfilePhoto} from './profile-photo-field';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:4});
const time=(n:number,actual?:string)=>{const stamp=actual&&Number.isFinite(Date.parse(actual))?Date.parse(actual):n;return stamp>1000000000000&&Number.isFinite(new Date(stamp).getTime())?new Date(stamp).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'历史时间未知'};
const pageSize=12;

export function TeacherCourseCreditPanel({store,user,setStore,notify}:Props){
 const [tab,setTab]=useState<'发放积分'|'发放记录'>('发放积分');
 const [courseId,setCourseId]=useState(''),[nextCourse,setNextCourse]=useState<string|null>(null);
 const [selectedCourses,setSelectedCourses]=useState<number[]>([]);
 const [query,setQuery]=useState(''),[selected,setSelected]=useState<string[]>([]),[selectedOnly,setSelectedOnly]=useState(false);
 const [amount,setAmount]=useState(''),[page,setPage]=useState(0);
 const [pending,setPending]=useState<{plan?:CourseTransfer;batches:{id:string;courseId:number;classId:string;ids:string[]}[];ids:string[];amount:number;fingerprint:string}|null>(null);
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
 const me=store.school;
 const [server,setServer]=useState<Awaited<ReturnType<typeof courseReceipts>>>();
 const [serverError,setServerError]=useState('');
 const reader=useRef<AbortController|null>(null);
 const rosterKey=JSON.stringify([me?.userId,me?.courses.map(c=>[c.id,c.rosterVersion,c.phase])]);
 async function refresh(seen?:string){
  if(!me)return;
  reader.current?.abort();
  const controller=reader.current=new AbortController();
  try{
   if(!schoolSession?.active||me.userId!==user.id||me.role!=='教师端')throw Error('请使用学校任课教师身份登录。');
   const response=await courseReceipts(user.id,controller.signal,seen);
   if(controller.signal.aborted)return;
   setServer(response);setServerError('');
   if(response.unseen){
    setPending(null);setTab('发放记录');setRecordCourse('');setRecordQuery('');setRecordPage(0);
    notify('已有发放成功的批次，请核对发放记录后再发放。');
    creditsChanged();
   }
  }catch(e){
   if(controller.signal.aborted)return;
   setServer(undefined);setServerError(e instanceof Error?e.message:'发放记录读取失败，请重新核对。');
  }
 }
 useEffect(()=>{
  if(!me)return;
  setServer(undefined);
  const load=()=>void refresh();
  load();window.addEventListener('focus',load);window.addEventListener('online',load);
  return ()=>{reader.current?.abort();window.removeEventListener('focus',load);window.removeEventListener('online',load)};
 },[rosterKey]);
 function chooseTab(next:typeof tab){
  if(me&&!saving.current){
   // Opening an unseen receipt leads to the original records tab. Only
   // returning from that tab acknowledges it and enables a new transfer.
   const seen=tab==='发放记录'&&next==='发放积分'&&server?.unseen?server.revision??undefined:undefined;
   void refresh(seen);
  }
  setTab(next);
 }
 function close(){setPending(null);setDetail(null);setNextCourse(null);setError('')}
 const dialog=useDialogKeyboard(!!pending||!!detail||nextCourse!==null,close);
 const actor=activeUser(store,user.id);
 const classes=useMemo(()=>actor?.role==='教师端'?classesFor(store,actor):[],[store,actor]);
 const classIds=new Set(classes.map(c=>c.id));
 const allowedCourseIds=new Set(authorizedCourseIds(store,user));
 const courses=store.courses.filter(c=>classIds.has(c.classId)&&allowedCourseIds.has(c.id)&&(!me||c.teachingStatus==='进行中'));
 const groupKey=(c:typeof courses[number])=>c.courseGroupId?'group:'+c.courseGroupId:'course:'+c.id;
 const courseGroups=[...new Map(courses.map(c=>[groupKey(c),c])).entries()];
 const course=courseGroups.find(([key])=>key===courseId)?.[1];
 const groupCourses=courses.filter(c=>groupKey(c)===courseId);
 const chosenCourses=groupCourses.filter(c=>selectedCourses.includes(c.id));
 const selectedClassIds=new Set(chosenCourses.map(c=>c.classId));
 const students=useMemo(()=>{
  const ids=new Set(classes.filter(c=>selectedClassIds.has(c.id)).flatMap(c=>c.studentIds));
  return store.users.filter(u=>ids.has(u.id)&&u.role==='学生端'&&u.status==='启用');
 },[store,classes,selectedCourses,courseId]);
 const selectedSet=new Set(selected),validIds=new Set(students.map(u=>u.id)),stale=selected.filter(id=>!validIds.has(id));
 const term=query.trim().toLowerCase();
 const filtered=students.filter(u=>(!selectedOnly||selectedSet.has(u.id))&&(!term||[u.name,u.id,u.studentNumber||''].join(' ').toLowerCase().includes(term)));
 const all=!!filtered.length&&filtered.every(u=>selectedSet.has(u.id)),some=filtered.some(u=>selectedSet.has(u.id));
 const valid=/^\d+(?:\.\d{1,4})?$/.test(amount.trim())&&Number(amount)>0&&Number(amount)<=1000000;
 const total=valid?roundPoints(Number(amount)*selected.length):0;
 const account=useAccountBalance(user.id);
 const wallet=store.personal[user.id],available=remoteAccountCredits?(account?.balance??0):Math.min(wallet?.points||0,spendablePoints(wallet?.ledger||[]));
 const records=useMemo(()=>me?schoolGrantRecords(store,server?.records??[]):teacherGrantRecords(store,user),[store,user,server]);
 const usage=me?roundPoints(records.reduce((n,r)=>groupCourses.some(c=>c.id===r.courseId)&&campusMonth(new Date(r.ledger.id))===month?n-r.ledger.amount:n,0)):
  groupCourses.reduce((sum,c)=>sum+courseGrantUsage(store,c.id).used,0);
 const waiting=!!me&&(!server||server.unseen);
 const recordCourses=[...new Map(records.map(r=>[String(r.courseId??r.courseName),r.courseName])).entries()];
 const recordTerm=recordQuery.trim().toLowerCase();
 const filteredRecords=records.filter(r=>(!recordCourse||String(r.courseId??r.courseName)===recordCourse)&&
  (!recordTerm||[r.courseName,r.className,r.id,...r.recipients.flatMap(u=>[u.name,u.number,u.id])].join(' ').toLowerCase().includes(recordTerm)));
 const currentRecord=records.find(r=>r.id===detail);
 const pages=Math.max(1,Math.ceil(filtered.length/pageSize)),p=Math.min(page,pages-1);
 const recordPages=Math.max(1,Math.ceil(filteredRecords.length/pageSize)),rp=Math.min(recordPage,recordPages-1);
 function reviewFingerprint(ids:string[]){
  const byId=new Map(students.map(u=>[u.id,u]));
  return JSON.stringify([actor?.id,courseId,chosenCourses.map(c=>[c.id,c.classId,me?.courses.find(m=>m.id===c.id)?.rosterVersion]),available,server?.revision,
   ids.map(id=>{const u=byId.get(id);return u?[id,u.name,u.studentNumber]:[id,null]})]);
 }
 const reviewChanged=!!pending&&(waiting||pending.fingerprint!==reviewFingerprint(pending.ids));

 function applyCourse(id:string){
  const matches=courses.filter(c=>groupKey(c)===id),single=matches.length===1?matches[0]:undefined;
  const active=new Set(store.users.filter(u=>u.role==='学生端'&&u.status==='启用').map(u=>u.id));
  const ids=single?(classes.find(c=>c.id===single.classId)?.studentIds||[]).filter(x=>active.has(x)):[];
  setCourseId(id);setSelectedCourses(single?[single.id]:[]);setSelected([...new Set(ids)]);setQuery('');setSelectedOnly(false);setAmount('');setPage(0);setNextCourse(null)
 }
 function changeCourse(id:string){if(id===courseId)return;if(selectedCourses.length||selected.length||amount.trim())setNextCourse(id);else applyCourse(id)}
 function toggleClass(id:number){
  const target=groupCourses.find(c=>c.id===id);if(!target)return;
  const next=selectedCourses.includes(id)?selectedCourses.filter(x=>x!==id):[...selectedCourses,id];
  const allowed=new Set(classes.filter(c=>groupCourses.some(k=>next.includes(k.id)&&k.classId===c.id)).flatMap(c=>c.studentIds));
  const added=classes.find(c=>c.id===target.classId)?.studentIds||[];
  const active=new Set(store.users.filter(u=>u.role==='学生端'&&u.status==='启用').map(u=>u.id));
  setSelectedCourses(next);setSelected(old=>selectedCourses.includes(id)?old.filter(x=>allowed.has(x)):[...new Set([...old,...added.filter(x=>active.has(x))])]);setPage(0);setQuery('');setSelectedOnly(false);
 }
 function toggleAllClasses(){
  const all=!!groupCourses.length&&groupCourses.every(c=>selectedCourses.includes(c.id));
  const ids=groupCourses.map(c=>c.id),active=new Set(store.users.filter(u=>u.role==='学生端'&&u.status==='启用').map(u=>u.id));
  const members=classes.filter(c=>groupCourses.some(k=>k.classId===c.id)).flatMap(c=>c.studentIds).filter(id=>active.has(id));
  setSelectedCourses(all?[]:ids);setSelected(all?[]:[...new Set(members)]);setPage(0);setQuery('');setSelectedOnly(false);
 }
 function toggle(id:string){setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id])}
 function selectFiltered(){
  const ids=new Set(filtered.map(u=>u.id));
  setSelected(old=>all?old.filter(id=>!ids.has(id)):[...new Set([...old,...ids])]);
 }
 function preview(){
  if(waiting||saving.current||!course||!chosenCourses.length||!valid||!selected.length||stale.length||total>available)return;
  if(remoteAccountCredits&&selected.length>1000){notify('单次最多向 1000 个账户发放，请分批选择。');return}
  const remaining=new Set(selected);
  const batches=chosenCourses.map(c=>{const ids=(classes.find(b=>b.id===c.classId)?.studentIds||[]).filter(id=>remaining.has(id));ids.forEach(id=>remaining.delete(id));return {id:randomId(),courseId:c.id,classId:c.classId,ids}}).filter(b=>b.ids.length);
  if(remaining.size)return;
  const plan=me&&server?{id:randomId(),previous:server.revision,amount:Number(amount),
   batches:batches.map(({courseId,ids})=>({courseId,ids,rosterVersion:me.courses.find(c=>c.id===courseId)?.rosterVersion??0}))}:undefined;
  setError('');setPending({plan,batches,ids:[...selected],amount:Number(amount),fingerprint:reviewFingerprint(selected)});
 }
 async function confirm(){
  if(!pending||saving.current||reviewChanged)return;
  const currentMonth=campusMonth(new Date());
  if(currentMonth!==month){setMonth(currentMonth);return}
  saving.current=true;
  try{
   if(me||pending.plan){
    if(!me||!pending.plan||!schoolSession?.active||me.userId!==user.id)throw Error('身份已变化，请重新核对。');
    const reply=await transferCourses(user.id,pending.plan);
    close();setSelected([]);setAmount('');setQuery('');setSelectedOnly(false);setPage(0);setServer(undefined);
    creditsChanged();notify('积分已发放，师生流水已更新');
    await refresh(reply.id);
    return;
   }
   let next=store;
   for(const batch of pending.batches){
    const updated=grantPoints(next,user,batch.classId,pending.amount,batch.courseId,batch.id,batch.ids);
    if(updated===next)throw new Error('发放未完成，请核对课程授权和可用积分。');
    next=updated;
   }
   if(remoteAccountCredits){
    if(account?.balance===undefined)throw Error(account?.error||'正在读取账户余额，请稍后重试。');
    await transferAccountCredits(user.id,pending.batches[0].id,pending.ids,pending.amount,'课程积分发放');
   }
   persistEditorStore(next,store);setStore(next);close();setSelected([]);setAmount('');setQuery('');setSelectedOnly(false);setPage(0);
   if(remoteAccountCredits)creditsChanged();
   notify('积分已发放，师生流水已更新');
  }catch(e){if(me){void refresh();creditsChanged()}
   setError(e instanceof DOMException&&e.name==='QuotaExceededError'?'浏览器存储空间不足，请核对发放流水。':e instanceof Error?e.message:'保存失败，请使用原批次重试。')}
  finally{saving.current=false}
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
  <div className="tc-balance"><div><span>个人可用积分</span><strong>{remoteAccountCredits&&account?.balance===undefined?'—':fmt(available)}</strong></div><small>{serverError||account?.error||'发放时扣除个人积分，学生获得可用积分，课程记录在流水中。'}</small></div>
  <nav className="tc-tabs" aria-label="课程积分功能">{(['发放积分','发放记录'] as const).map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>chooseTab(t)}>{t}</button>)}</nav>
  {tab==='发放积分'?<div className="tc-grid">
   <section className="tc-panel tc-selection-panel"><div className="tc-panel-heading"><div><h2>发放对象</h2><p>选择课程和班级，核对接收学生。</p></div></div>
    <div className="tc-course-bar"><label>授课课程<select value={courseId} onChange={e=>changeCourse(e.target.value)}><option value="">请选择课程</option>{courseGroups.map(([key,c])=><option key={key} value={key}>{c.name}{courseGroups.filter(([,other])=>other.name===c.name).length>1?' · '+(c.academicYear||'未设置学年')+' '+(c.semester||'')+' · '+(classes.find(b=>b.id===c.classId)?.name||c.classId):''}</option>)}</select></label>
     {course&&<div className="tc-course-meta"><span>{course.academicYear||'未设置学年'} · {course.semester||'未设置学期'}</span><b>{groupCourses.length} 个授权班级</b></div>}
    </div>
    {!courses.length&&<p>暂无授权课程，请联系管理员核对授课关系。</p>}
    {courseId&&!course&&<p role="alert">所选课程已失去授权，请重新选择。</p>}
    {!courseId&&!!courses.length&&<div className="tc-next-steps"><span><i>02</i>选择班级</span><span><i>03</i>核对学生</span></div>}
    {course&&<div className="tc-selection-layout"><section className="tc-class-pane" aria-label="班级选择"><div className="tc-class-head"><div><b>选择班级</b><small>已选 {chosenCourses.length} / {groupCourses.length} 个班级</small></div>
      <button type="button" onClick={toggleAllClasses}>{chosenCourses.length===groupCourses.length?'清空班级':'选择全部班级'}</button></div>
     <div className="tc-class-list">{groupCourses.map(c=>{const cls=classes.find(b=>b.id===c.classId);return <label key={c.id}><input type="checkbox" checked={selectedCourses.includes(c.id)} onChange={()=>toggleClass(c.id)}/><span><b>{cls?.name||c.classId}</b><small>{cls?.id||c.classId}</small></span></label>})}</div>
     <div className="tc-context"><span>课程本月已发放</span><b>{fmt(usage)}</b></div>
    </section><section className="tc-student-pane" aria-label="学生选择">
    {chosenCourses.length?<><div className="tc-student-head"><b>选择学生</b><small>已选 {selected.length} 人</small></div>
     {chosenCourses.length>1&&<p className="tc-selection-note">跨班重复学生按一人计算，发放记录归入首个匹配班级。</p>}
     <label>搜索学生<input placeholder="姓名、学号或账号" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
     <div className="tc-list-head"><label><input type="checkbox" checked={all} ref={el=>{if(el)el.indeterminate=some&&!all}} disabled={!filtered.length} onChange={selectFiltered}/>选择筛选结果</label><span>共 {filtered.length} 人</span></div>
     <div className="tc-list">{filtered.slice(p*pageSize,(p+1)*pageSize).map(u=><label key={u.id}><input type="checkbox" checked={selectedSet.has(u.id)} onChange={()=>toggle(u.id)}/><ProfilePhoto className="tc-student-avatar" photo={u.profilePhoto} name={u.name}/><b>{u.name}</b><small>{u.studentNumber&&u.studentNumber!==u.id?u.studentNumber+' · ':''}{u.id}</small></label>)}
      {!filtered.length&&<p>{selectedOnly?'暂无符合条件的已选学生。':query?'没有匹配学生，请调整搜索条件。':'本班暂无启用学生。'}</p>}</div>
     <div className="tc-paging">
      <button onClick={()=>{setSelectedOnly(!selectedOnly);setQuery('');setPage(0)}}>{selectedOnly?'查看全部':'仅看已选'}</button>
      {selected.length>0&&<button onClick={()=>{setSelected([]);setSelectedOnly(false);setPage(0)}}>清空学生选择</button>}
      {pages>1&&<><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1}/{pages}</span><button disabled={p===pages-1} onClick={()=>setPage(p+1)}>下一页</button></>}
     </div></>:<div className="tc-student-empty">请先选择班级，查看可发放的学生。</div>}
    </section></div>}
   </section>
   <section className="tc-panel tc-amount-panel"><div className="tc-amount-heading"><span className="tc-amount-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/></svg></span><div><h2>发放额度</h2><p>核对本次积分支出</p></div></div><label>每人积分<input type="number" min="0.0001" max="1000000" step="0.0001" placeholder="输入积分数量" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
    {amount&&!valid&&<p role="alert">请输入大于零且不超过 1000000 的数值，最多四位小数。</p>}
    <div className="tc-summary"><div><span>发放人数</span><b>{selected.length} 人</b></div><div><span>预计剩余积分</span><b>{fmt(Math.max(0,roundPoints(available-total)))}</b></div><div className="tc-total"><span>发放总额</span><strong>{fmt(total)}</strong></div>
    </div>
    {total>available&&<p role="alert">可用积分不足，请减少人数或金额。</p>}
    {!!stale.length&&<p role="alert">有 {stale.length} 名学生已失去授权。<button onClick={()=>setSelected(selected.filter(id=>validIds.has(id)))}>移除不可用学生</button></p>}
    <button className="tc-primary" disabled={waiting||!course||!selected.length||!valid||total>available||!!stale.length} onClick={preview}>核对发放</button>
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
   {pending?<><h2>确认课程积分发放</h2><p>{course?.name||'课程已撤权'} · {pending.batches.length} 个班级</p>
    <div className="tc-summary"><div><span>接收人数</span><b>{pending.ids.length}</b></div><div><span>每人积分</span><b>{fmt(pending.amount)}</b></div><div><span>扣除积分</span><strong>{fmt(roundPoints(pending.amount*pending.ids.length))}</strong></div></div>
    <p>确认后立即入账。跨班重复学生仅发放一次，流水归入首个匹配班级。</p><div className="tc-detail-list">{pending.batches.map(b=><div key={b.id}><b>{classes.find(c=>c.id===b.classId)?.name||'班级已撤权'} · {b.ids.length} 人</b><div>{b.ids.map(id=>students.find(u=>u.id===id)?.name||id).join('、')}</div></div>)}</div>
    {reviewChanged&&<p role="alert">课程授权、学生名单或余额已变化，请返回重新核对。</p>}
    {error&&<p role="alert">{error}</p>}<div className="modal-actions"><button onClick={close}>{reviewChanged?'返回核对':'取消'}</button><button className="tc-primary" disabled={reviewChanged} onClick={confirm}>确认发放</button></div></>:
    nextCourse!==null?<><h2>切换课程</h2><p>切换后将清空当前班级、学生选择和积分数量。</p><div className="modal-actions"><button onClick={close}>取消</button><button className="tc-primary" onClick={()=>applyCourse(nextCourse)}>确认切换</button></div></>:
    <><h2>发放明细</h2>{currentRecord?<><p>{time(currentRecord.ledger.id,currentRecord.ledger.grantTime)} · {currentRecord.courseName} · {currentRecord.className}</p>
     <div className="tc-summary"><div><span>接收人数</span><b>{currentRecord.recipients.length}</b></div><div><span>发放总额</span><strong>{fmt(-currentRecord.ledger.amount)}</strong></div></div>
     <div className="tc-detail-list">{currentRecord.recipients.map(u=>{const person=store.users.find(x=>x.id===u.id);return <div className="tc-recipient-row" key={u.id}><ProfilePhoto className="tc-student-avatar" photo={person?.profilePhoto} name={u.name}/><span>{u.name} · {u.number} · {fmt(u.amount)} 积分</span></div>})}</div></>:<p>记录已不可访问。</p>}
     <div className="modal-actions"><button onClick={close}>关闭</button></div></>}
  </div></div>}
 </div>;
}
