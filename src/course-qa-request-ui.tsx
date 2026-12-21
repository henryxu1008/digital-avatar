import {useState} from 'react';
import type {Store,User} from './identity';
import {ownCourseQARequest,submitCourseQARequest,withdrawCourseQARequest,teacherCourseQARequests,handleCourseQARequests,normalizeCourseQuestion} from './course-qa-requests';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function CourseQARequestButton({store,user,courseId,turnTime,question,setStore,notify}:{store:Store;user:User;courseId:number;turnTime:number;question:string;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [open,setOpen]=useState(false),[text,setText]=useState(''),[error,setError]=useState('');
 const initial=question.slice(0,300);
 const close=()=>{if(text!==initial&&!window.confirm('放弃已修改的提交问题？'))return;setOpen(false)};
 const dialog=useDialogKeyboard(open,close);
 const existing=ownCourseQARequest(store,user,courseId,turnTime);
 const duplicate=!!normalizeCourseQuestion(text)&&(store.courseQARequests||[]).some(r=>r.studentId===user.id&&r.courseId===courseId&&!r.handledAt&&normalizeCourseQuestion(r.question)===normalizeCourseQuestion(text));
 if(existing)return <span className="muted">{existing.handledAt?'教师已处理':'已提交教师'} {!existing.handledAt&&<button onClick={()=>{if(window.confirm('撤回这条疑问？')){const next=withdrawCourseQARequest(store,user,existing.id);if(next!==store){setStore(next);notify('已撤回')}}}}>撤回</button>}</span>;
 return <>
  <button onClick={()=>{setText(question.slice(0,300));setError('');setOpen(true)}}>提交疑问给教师</button>
  {open&&<div className="overlay" onClick={close}><div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label="提交课程疑问" onClick={e=>e.stopPropagation()}>
   <div className="modal-head"><h2>提交课程疑问</h2><button aria-label="关闭" onClick={close}>×</button></div>
   <p className="muted">仅提交下方问题，供授课教师整理课程问答。请删除姓名等个人信息。原对话和回答不会一并提交。</p>
   <label className="field">提交的问题<textarea data-dialog-initial-focus maxLength={300} value={text} onChange={e=>{setText(e.target.value);setError('')}}/></label>
   <small className="muted">{text.length}/300</small>
   {duplicate&&<p role="status">该问题已提交，修改问题后可再次提交。</p>}
   {error&&<p role="alert">{error}</p>}
   <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!normalizeCourseQuestion(text)||duplicate} onClick={()=>{const next=submitCourseQARequest(store,user,courseId,turnTime,text);if(next===store){setError('提交失败，请检查问题内容或课程授权。');return}setStore(next);setOpen(false);notify('疑问已提交给授课教师')}}>确认提交</button></div>
  </div></div>}
 </>;
}

export function CourseQARequestPanel({store,user,courseId,setStore,notify,onCreate}:{store:Store;user:User;courseId:number;setStore:(s:Store)=>void;notify:(s:string)=>void;onCreate:(draft:{question:string;answer:string;source:string;requestIds?:string[];courseId?:number})=>void}){
 const [linked,setLinked]=useState(false),[limit,setLimit]=useState(5);
 const groups=teacherCourseQARequests(store,user,courseId,linked);
 return <section className="teach-request-panel">
  <h2>学生提交的疑问</h2>
  <p className="teach-hint">仅汇总学生主动提交的问题，按相同文字合并。</p>
  <label className="source"><input type="checkbox" checked={linked} onChange={e=>{setLinked(e.target.checked);setLimit(5)}}/> 汇总已授权关联班级</label>
  {!groups.length?<p className="teach-hint">暂无待处理疑问。</p>:groups.slice(0,limit).map(g=><div className="teach-request" key={g.ids[0]}>
   <strong>{g.question}</strong><small>{g.count} 位学生 · {g.classCount} 个班级</small>
   <div className="actions"><button onClick={()=>{
    const rows=(store.courseQARequests||[]).filter(r=>g.ids.includes(r.id));
    const target=rows.find(r=>r.courseId===courseId)?.courseId||rows[0]?.courseId||courseId;
    onCreate({question:g.question,answer:'',source:'学生主动提交的疑问',requestIds:g.ids,courseId:target});
   }}>整理问答</button>
    <button onClick={()=>{if(window.confirm('标记这些疑问为已处理？此操作不会发布答案。')){const next=handleCourseQARequests(store,user,courseId,g.ids);if(next!==store){setStore(next);notify('已标记处理')}}}}>标记已处理</button></div>
  </div>)}
  {groups.length>limit&&<button onClick={()=>setLimit(n=>n+10)}>查看更多疑问</button>}
 </section>;
}
