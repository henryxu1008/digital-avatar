import {useEffect,useState} from 'react';
import type {Store,Classroom,User} from './identity';
import {courseTeacherIds} from './identity';
import {learningAction,learningView} from './community-learning-client';
import type {LearningRoster} from './community-learning-client';
import {useDialogKeyboard} from './use-dialog-keyboard';
export function CommunityRosterSync({store,cls,user,onClose,notify}:{store:Store;cls:Classroom;user:User;onClose:()=>void;notify:(s:string)=>void}){
 const courses=store.courses.filter(c=>c.classId===cls.id&&!c.teachingCancellation);
 const [course,setCourse]=useState(courses[0]?.id||0),[input,setInput]=useState(''),[token,setToken]=useState(''),[connected,setConnected]=useState(false);
 const [current,setCurrent]=useState<LearningRoster|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[loaded,setLoaded]=useState(false);
 const ref=useDialogKeyboard(true,onClose);
 const selected=courses.find(c=>c.id===course),students=[...new Set(cls.studentIds)].filter(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用')),teachers=selected?courseTeacherIds(store,selected).filter(id=>store.users.some(u=>u.id===id&&u.role==='教师端'&&u.status==='启用')):[];
 useEffect(()=>{
  setLoaded(false);setCurrent(null);setError('');
  if(!connected||!course)return;
  let active=true;setBusy(true);
  learningView(user.id,token,'roster',course).then(r=>{if(active){setCurrent(r.roster||null);setLoaded(true)}})
   .catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setBusy(false)});
  return ()=>{active=false};
 },[course,connected,token,user.id]);
 const diff=(next:string[],old:string[]=[])=>({add:next.filter(x=>!old.includes(x)).length,remove:old.filter(x=>!next.includes(x)).length});
 const sd=diff(students,current?.studentIds),td=diff(teachers,current?.teacherIds);
 const changes=(next:string[],old:string[]=[])=>({added:next.filter(x=>!old.includes(x)),removed:old.filter(x=>!next.includes(x))});
 const sc=changes(students,current?.studentIds),tc=changes(teachers,current?.teacherIds);
 const names=(ids:string[])=>ids.slice(0,30).map(id=>(store.users.find(u=>u.id===id)?.name||'未知账号')+' · '+id).join('、')+(ids.length>30?' 等 '+ids.length+' 人':'');
 const revoke=async()=>{
  if(!current||busy||!window.confirm('撤销后，该课程的班级分享和互评将立即停止访问。确定撤销？'))return;
  setBusy(true);setError('');
  try{await learningAction(user.id,token,{action:'roster',courseId:course,studentIds:[],teacherIds:[],expectedRevision:current.revision});notify('课程共享授权已撤销');onClose()}
  catch(e){setError(e instanceof Error?e.message:'撤销失败。');setLoaded(false)}finally{setBusy(false)}
 };
 const save=async()=>{
  if(!loaded||busy||!selected)return;
  setBusy(true);setError('');
  try{await learningAction(user.id,token,{action:'roster',courseId:course,studentIds:students,teacherIds:teachers,expectedRevision:current?.revision||0});
   notify('课程共享授权已同步');onClose();
  }catch(e){setError(e instanceof Error?e.message:'同步失败，请重新连接。');setLoaded(false)}
  finally{setBusy(false)}
 };
 return <div className="overlay"><div className="modal class-detail-modal" ref={ref} role="dialog" aria-modal="true" aria-label="同步课程共享授权">
  <div className="modal-head"><h2>同步课程共享授权</h2><button onClick={onClose} aria-label="关闭">×</button></div>
  <p className="muted">{cls.name} · 将当前班级学生和所选课程教师同步至服务端，供作品分享与互评校验。</p>
  <label className="field">课程<select value={course} disabled={busy} onChange={e=>setCourse(Number(e.target.value))}>{!courses.length&&<option value={0}>暂无课程</option>}{courses.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}</select></label>
  {!connected&&<><label className="field">管理员会话令牌（已有服务端登录可留空）<input type="password" autoComplete="off" value={input} onChange={e=>setInput(e.target.value)}/></label><button disabled={busy||!course} onClick={()=>{setToken(input.trim());setConnected(true)}}>连接并核对</button></>}
  {connected&&<button disabled={busy} onClick={()=>{setConnected(false);setInput('');setToken('')}}>重新连接</button>}
  {busy&&<p role="status">正在处理…</p>}
  {loaded&&<section className="class-detail-sections"><h3>授权变更预览</h3><p>学生 {students.length} 人 · 新增 {sd.add} · 移除 {sd.remove}</p><p>教师 {teachers.length} 人 · 新增 {td.add} · 移除 {td.remove}</p><details><summary>查看名单变更</summary>{([['新增学生',sc.added],['移除学生',sc.removed],['新增教师',tc.added],['移除教师',tc.removed]] as [string,string[]][]).map(([label,ids])=><p key={label}><b>{label}</b> · {names(ids)||'无'}</p>)}</details><p className="muted">请核对名单。移除后，对应账号将失去该课程的作品互评访问权限。</p></section>}
  {error&&<p role="alert">{error} 请重新连接以加载最新授权。</p>}
  <div className="modal-actions">{current&&loaded&&<button disabled={busy} onClick={()=>void revoke()}>撤销服务端授权</button>}<button onClick={onClose}>取消</button><button className="primary" disabled={!loaded||busy||!!current&&!sd.add&&!sd.remove&&!td.add&&!td.remove} onClick={()=>void save()}>确认同步</button></div>
 </div></div>;
}
