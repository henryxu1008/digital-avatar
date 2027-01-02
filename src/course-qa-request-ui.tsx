import {useEffect,useRef,useState} from 'react';
import {canManageSharedCourseQA,courseIds,normalizeCourseQAQuestion,teacherCourseQA} from './identity';
import type {Store,User} from './identity';
import {ownCourseQARequest,submitCourseQARequest,withdrawCourseQARequest,teacherCourseQARequests,handleCourseQARequests,normalizeCourseQuestion} from './course-qa-requests';
import {errorMessage} from './remote-teaching/client';
import {saveSchoolQARequest} from './school-qa-requests';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function CourseQARequestButton({store,user,courseId,turnTime,turnId,question,setStore,notify}:{store:Store;user:User;courseId:number;turnTime:number;turnId?:string;question:string;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [open,setOpen]=useState(false),[text,setText]=useState(''),[error,setError]=useState('');
 const initial=question.slice(0,300);
 const close=()=>{if(text!==initial&&!window.confirm('放弃已修改的提交问题？'))return;setOpen(false)};
 const dialog=useDialogKeyboard(open,close);
 const busy=useRef(false);
 const existing=store.school?store.courseQARequests?.find(r=>r.courseId===courseId&&r.studentId===user.id&&r.turnId===turnId):
  ownCourseQARequest(store,user,courseId,turnTime);
 const submit=async()=>{
  if(busy.current)return;
  const next=submitCourseQARequest(store,user,courseId,turnTime,text);
  if(next===store||store.school&&!turnId){setError('提交失败，请检查问题内容或课程授权。');return}
  busy.current=true;
  try{
   if(store.school&&turnId)await saveSchoolQARequest(store.school,courseId,{action:'submit',turnId,question:text.trim()});
   else setStore(next);
   setOpen(false);notify('疑问已提交给授课教师');
  }catch(e){setError(errorMessage(e))}
  finally{busy.current=false}
 };
 const withdraw=async()=>{
  if(busy.current||!existing||!window.confirm('撤回这条疑问？'))return;
  busy.current=true;
  try{
   if(store.school)await saveSchoolQARequest(store.school,courseId,{action:'withdraw',id:existing.id});
   else{
    const next=withdrawCourseQARequest(store,user,existing.id);
    if(next===store)return;
    setStore(next);
   }
   notify('已撤回');
  }catch(e){notify(errorMessage(e))}
  finally{busy.current=false}
 };
 const duplicate=!!normalizeCourseQuestion(text)&&(store.courseQARequests||[]).some(r=>r.studentId===user.id&&r.courseId===courseId&&!r.handledAt&&normalizeCourseQuestion(r.question)===normalizeCourseQuestion(text));
 if(existing)return <span className="muted">{existing.handledAt?'教师已处理':'已提交教师'} {!existing.handledAt&&<button onClick={()=>void withdraw()}>撤回</button>}</span>;
 return <>
  <button onClick={()=>{setText(question.slice(0,300));setError('');setOpen(true)}}>提交疑问给教师</button>
  {open&&<div className="overlay" onClick={close}><div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label="提交课程疑问" onClick={e=>e.stopPropagation()}>
   <div className="modal-head"><h2>提交课程疑问</h2><button aria-label="关闭" onClick={close}>×</button></div>
   <p className="muted">仅提交下方问题，供授课教师整理课程问答。请删除姓名等个人信息。原对话和回答不会一并提交。</p>
   <label className="field">提交的问题<textarea data-dialog-initial-focus maxLength={300} value={text} onChange={e=>{setText(e.target.value);setError('')}}/></label>
   <small className="muted">{text.length}/300</small>
   {duplicate&&<p role="status">该问题已提交，修改问题后可再次提交。</p>}
   {error&&<p role="alert">{error}</p>}
   <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!normalizeCourseQuestion(text)||duplicate} onClick={()=>void submit()}>确认提交</button></div>
  </div></div>}
 </>;
}

export function CourseQARequestPanel({store,user,courseId,setStore,notify,onAIDraft,launchToken,disabled=false}:{store:Store;user:User;courseId:number;setStore:(s:Store)=>void;notify:(s:string)=>void;onAIDraft:(question:string,requestIds:string[])=>void;launchToken:number;disabled?:boolean}){
 const [linked,setLinked]=useState(false),[limit,setLimit]=useState(5);
 const lastLaunch=useRef(launchToken);
 const course=store.courses.find(c=>c.id===courseId),allowedCourses=new Set(courseIds(store,user));
 const hasLinkedCourses=!!course?.courseGroupId&&store.courses.some(c=>c.id!==courseId&&c.courseGroupId===course.courseGroupId&&(!store.school||c.semester===course.semester)&&allowedCourses.has(c.id));
 const groups=teacherCourseQARequests(store,user,courseId,linked);
 const handle=async(ids:string[])=>{
  if(!window.confirm('标记这些疑问为已处理？此操作不会发布答案。'))return;
  try{
   if(store.school)await saveSchoolQARequest(store.school,courseId,{action:'handle',ids});
   else{
    const next=handleCourseQARequests(store,user,courseId,ids);
    if(next===store)return;
    setStore(next);
   }
   notify('已标记处理');
  }catch(e){notify(errorMessage(e))}
 };
 useEffect(()=>{if(!launchToken||launchToken===lastLaunch.current)return;lastLaunch.current=launchToken;const group=groups[0];if(!group){notify('当前课程暂无待处理的学生疑问。');return}onAIDraft(group.question,group.ids)},[launchToken]);
 return <section className="teach-request-panel">
  <header className="teach-request-head"><span className="teach-request-kicker">课程互动</span><div className="teach-request-title-row"><h2>学生疑问</h2><span className="teach-request-count"><b>{groups.length}</b> 条待整理</span></div><p className="teach-hint">相同问题自动合并；AI结合所选资料拟答，教师审核后再入库。</p></header>
  {hasLinkedCourses&&<label className="teach-request-scope"><span><b>合并同课程组班级</b><small>仅统计你有授课权限的班级</small></span><span className="teach-request-switch"><input aria-label="合并同课程组班级的学生疑问" type="checkbox" checked={linked} onChange={e=>{setLinked(e.target.checked);setLimit(5)}}/><i aria-hidden="true"/></span></label>}
  {!groups.length?<div className="teach-request-empty"><span aria-hidden="true">✓</span><b>暂无待处理疑问</b><small>学生提交问题后会集中显示在这里</small></div>:<div className="teach-request-list" tabIndex={0} aria-label="学生待整理疑问">{groups.slice(0,limit).map((g,index)=><article className="teach-request" key={g.ids[0]}>
   <div className="teach-request-top"><span>问题 {index+1}</span><span>{g.count} 位学生 <i>·</i> {g.classCount} 个班级</span></div>
   {(()=>{const rows=(store.courseQARequests||[]).filter(r=>g.ids.includes(r.id)),target=rows.find(r=>r.courseId===courseId)?.courseId||rows[0]?.courseId||courseId,shared=canManageSharedCourseQA(store,user,target),existing=teacherCourseQA(store,user,target).find(row=>(row.scope==='course'?'course':'class')===(shared?'course':'class')&&normalizeCourseQAQuestion(row.question)===normalizeCourseQAQuestion(g.question));return existing?<small className={'teach-request-existing'+(existing.enabled?' is-enabled':'')}>{existing.enabled?'已有启用答案':'已有草稿'}</small>:null})()}
   <h3>{g.question}</h3>
   <div className="teach-request-actions"><button className="teach-request-primary" disabled={disabled} onClick={()=>onAIDraft(g.question,g.ids)}>在会话中拟答</button>
    <button className="teach-request-secondary" onClick={()=>void handle(g.ids)}>标记已处理</button></div>
  </article>)}</div>}
  {groups.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+10)}>查看更多疑问</button>}
 </section>;
}
