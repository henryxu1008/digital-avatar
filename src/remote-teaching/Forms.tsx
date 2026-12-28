import {useState} from 'react';
import {ChevronLeft,Plus,Trash2} from 'lucide-react';
import type {AssignmentItem,AssignmentQuestionInput,Me,TeachingCourse,WorkDetail} from '../../shared/teaching-api';
import {formatItemAnswer,multiAnswer,validItemAnswer} from '../../shared/assignment-rules';
import {AssignmentAI} from './AssignmentAI';
import {checkedGrade} from './grading';
import {submissionIssue} from '../course-lifecycle';
import type {Fields,Sync,Target} from './use-journal';

export const courseLabel=(course:TeachingCourse)=>course.name+' · '+course.className+' · '+course.term;
export const displayTime=(time?:string|null)=>time?new Date(time).toLocaleString('zh-CN',{hour12:false,dateStyle:'short',timeStyle:'short'}):'—';
const dateValue=(text:string)=>new Date(text).toISOString();
const units=(score:string)=>Math.round(Number(score)*100);
const options=(text:string)=>text.split('\n').map(v=>v.trim()).filter(Boolean);
const questionTypes=['简答题','填空题','单选题','多选题','判断题','其他'] as const;
const targetKey=(c:TeachingCourse)=>[c.id,c.rosterVersion,c.bankVersion].join('.');
function blankQuestion(i:number):Fields{
 return {['题型'+i]:'简答题',['题目'+i]:'',['分值'+i]:'100'};
}
function rebalance(fields:Fields,count:number){
 const next:Fields={...fields,题数:String(count)};
 for(let i=1;i<=count;i++)next['分值'+i]=String((Math.floor(10000/count)+(i<=10000%count?1:0))/100);
 return next;
}
function Back({back}:{back:()=>void}){
 return <button type="button" className="rt-back" onClick={back}><ChevronLeft/>返回作业列表</button>;
}

export function BatchForm({me,course,sync,back}:{me:Me;course:TeachingCourse;sync:Sync;back:()=>void}){
 const [warning,warn]=useState('');
 const target={key:'batch:'+course.id+':'+me.courses.map(targetKey).sort().join(','),courseId:course.id,label:'布置作业 · '+course.className};
 const row=sync.rows[target.key];
 const f:Fields=row?.fields??{题数:'1',['班级'+course.id]:'1',...blankQuestion(1)};
 const change=(patch:Fields)=>{warn('');sync.edit(target,{...f,...patch})};
 const count=Number(f.题数);
 const selected=me.courses.filter(c=>f['班级'+c.id]==='1');
 const bank=(selected[0]?.questions??[]).filter(q=>selected.every(c=>c.groupId===selected[0].groupId&&
  c.questions.some(entry=>entry.id===q.id&&entry.version===q.version&&entry.question===q.question)));
 const chosen=(i:number)=>bank.find(b=>b.id===f['题库'+i]&&b.question===f['题库题干'+i]&&String(b.version)===f['题库版本'+i]&&selected[0].groupId===f['题库课程组'+i]);
 const numbers=Array.from({length:count},(_,i)=>i+1);
 const total=numbers.reduce((n,i)=>n+units(f['分值'+i]),0);
 function remove(index:number){
  const next={...f};
  for(let i=index;i<=count;i++){
   for(const label of ['题型','题目','分值','参考答案','解析','选项','题库','题库题干','题库版本','题库课程组']){
    if(i<count&&f[label+(i+1)]!==undefined)next[label+i]=f[label+(i+1)];
    else delete next[label+i];
   }
  }
  sync.edit(target,rebalance(next,count-1));warn('');
 }
 function send(){
  if(!selected.length)return warn('请至少选择一个教学班。');
  if(!f.作业标题?.trim())return warn('请填写作业标题。');
  if(total!==10000)return warn('请将各题分值调整至总分 100 分。');
  const questions:AssignmentQuestionInput[]=[];
  for(const i of numbers){
   const max=Number(f['分值'+i]);
   if(f['题库'+i]){
    const q=chosen(i);
    if(!q)return warn('第 '+i+' 题不适用于全部所选班级，请重新选题。');
    questions.push({max,question:q.question,sourceQuestion:{id:q.id,version:q.version}});
    continue;
   }
   const type=f['题型'+i] as AssignmentItem['type'],question=f['题目'+i]?.trim();
   if(!question)return warn('请填写第 '+i+' 题的题目。');
   const choices=type==='单选题'||type==='多选题'?options(f['选项'+i]||''):undefined;
   if(choices&&(choices.length<2||choices.length>20||new Set(choices).size!==choices.length||choices.some(v=>v.length>200)))
    return warn('第 '+i+' 题需要 2 到 20 个不同选项，每项最多 200 字。');
   questions.push({max,type,question,options:choices,referenceAnswer:f['参考答案'+i]?.trim(),explanation:f['解析'+i]?.trim()});
  }
  const targets=selected.map(c=>({courseId:c.id,rosterVersion:c.rosterVersion,bankVersion:c.bankVersion}));
  void sync.send(target,f,{kind:'batch',body:{title:f.作业标题.trim(),questions,targets,dueAt:f.截止时间?dateValue(f.截止时间):undefined}});
 }
 return <section className="rt-panel">
  <Back back={back}/><h2>布置作业</h2>
  <form onSubmit={e=>{e.preventDefault();send()}}>
   <div className="rt-pair">
    <label>作业标题<input required maxLength={120} value={f.作业标题??''} onChange={e=>change({作业标题:e.target.value})}/></label>
    <label>截止时间（本地时间，可选）<input type="datetime-local" value={f.截止时间??''} onChange={e=>change({截止时间:e.target.value})}/></label>
   </div>
   <fieldset><legend>教学班</legend>
    <div className="rt-row">{me.courses.map(c=><label className="rt-choice" key={c.id}>
     <input type="checkbox" checked={selected.includes(c)} disabled={c.phase==='已结束'}
      onChange={e=>change({['班级'+c.id]:e.target.checked?'1':'0'})}/>{courseLabel(c)}{c.phase==='已结束'&&'（已结束）'}
    </label>)}</div>
   </fieldset>
   {numbers.map(i=><fieldset key={i}>
    <legend>第 {i} 题</legend>
    <div className="rt-row">
     <label>第 {i} 题来源<select aria-label={'第 '+i+' 题来源'} value={!f['题库'+i]?'':chosen(i)?'bank:'+f['题库'+i]:'invalid'} onChange={e=>{
      const q=bank.find(b=>'bank:'+b.id===e.target.value);
      change({['题库'+i]:q?.id??'',['题库题干'+i]:q?.question??'',['题库版本'+i]:q?String(q.version):'',['题库课程组'+i]:q?selected[0].groupId:''});
     }}>
      <option value="">自行命题</option>
      {f['题库'+i]&&!chosen(i)&&<option value="invalid" disabled>请重新选题</option>}
      {bank.map(q=><option key={q.id} value={'bank:'+q.id}>题库 · {q.question}</option>)}
     </select></label>
     {!f['题库'+i]&&<label>第 {i} 题题型<select value={f['题型'+i]} onChange={e=>change({['题型'+i]:e.target.value})}>
      {questionTypes.map(type=><option key={type} value={type}>{type}</option>)}
     </select></label>}
     <label>第 {i} 题分值<input type="number" required min="0.01" max="100" step="0.01" value={f['分值'+i]} onChange={e=>change({['分值'+i]:e.target.value})}/></label>
     {count>1&&<button type="button" onClick={()=>remove(i)}><Trash2/>删除第 {i} 题</button>}
    </div>
    {!f['题库'+i]&&<>
     <label>第 {i} 题题目<textarea required maxLength={6000} value={f['题目'+i]} onChange={e=>change({['题目'+i]:e.target.value})}/></label>
     {['单选题','多选题'].includes(f['题型'+i])&&<label>第 {i} 题选项（每行一项）<textarea required value={f['选项'+i]??''} onChange={e=>change({['选项'+i]:e.target.value})}/></label>}
     <div className="rt-pair">
      <label>第 {i} 题参考答案<textarea maxLength={6000} value={f['参考答案'+i]??''} onChange={e=>change({['参考答案'+i]:e.target.value})}/></label>
      <label>第 {i} 题解析<textarea maxLength={2000} value={f['解析'+i]??''} onChange={e=>change({['解析'+i]:e.target.value})}/></label>
     </div>
    </>}
   </fieldset>)}
   {warning&&<p role="alert">{warning}</p>}
   <div className="rt-row rt-end">
    <button type="button" disabled={count>=100} onClick={()=>change(rebalance({...f,...blankQuestion(count+1)},count+1))}><Plus/>添加题目</button>
    <span>共 {total/100} 分 · {selected.length} 个班</span>
    <button className="rt-primary" disabled={sync.busy||!!row?.attempt||!!sync.storageError}>发布作业</button>
   </div>
  </form>
 </section>;
}

function Answer({item,index,value,edit}:{item:AssignmentItem;index:number;value:string;edit:(answer:string)=>void}){
 if(!item.options?.length)return <label>第 {index} 题答案<textarea aria-label={'第 '+index+' 题答案'} required maxLength={6000} value={value} onChange={e=>edit(e.target.value)}/></label>;
 const many=item.type==='多选题',choices=multiAnswer(value);
 return <div className="rt-options">{item.options.map(option=><label key={option} className="rt-choice">
  <input type={many?'checkbox':'radio'} name={item.id} required={!many} checked={many?choices.includes(option):value===option}
   onChange={e=>edit(!many?option:JSON.stringify(e.target.checked?[...choices,option]:choices.filter(c=>c!==option)))}/>{option}
 </label>)}</div>;
}

function Deadline({sync,work}:{sync:Sync;work:WorkDetail}){
 const target={key:'deadline:'+work.assignmentId+':'+work.assignmentRevision,courseId:work.courseId,workId:work.id,assignmentId:work.assignmentId,label:'延期 · '+work.title};
 const row=sync.rows[target.key],f=row?.fields??{};
 return <details><summary>延长本班截止时间</summary>
  <p>只影响本班尚未提交的作业，时间按本地时区填写。</p>
  <form className="rt-row" onSubmit={e=>{
   e.preventDefault();
   void sync.send(target,f,{kind:'deadline',assignmentId:work.assignmentId,body:{expectedRevision:work.assignmentRevision,dueAt:dateValue(f.新截止时间)}});
  }}>
   <label>新截止时间<input type="datetime-local" required value={f.新截止时间??''} onChange={e=>sync.edit(target,{新截止时间:e.target.value})}/></label>
   <button disabled={sync.busy||!!row?.attempt||!!sync.storageError}>确认延期</button>
  </form>
 </details>;
}

export function WorkForm({me,work,sync,back,online,revalidate}:{me:Me;work:WorkDetail;sync:Sync;back:()=>void;online:boolean;revalidate:(message:string)=>void}){
 const [warning,warn]=useState('');
 const teacher=me.role==='教师端';
 const grading=teacher&&work.status==='待批阅',publishing=teacher&&work.status==='待发布';
 const pending=me.role==='学生端'&&work.status==='待提交';
 const course=me.courses.find(c=>c.id===work.courseId);
 const issue=pending&&submissionIssue(course&&{teachingStatus:course.phase},work.dueAt);
 const submitting=pending&&!issue;
 const target:Target={key:'work:'+work.assignmentId+':'+work.id+':'+work.revision,courseId:work.courseId,workId:work.id,assignmentId:work.assignmentId,label:work.title+' · '+work.studentName};
 const row=sync.rows[target.key],f:Fields=row?.fields??{};
 const review=teacher?checkedGrade(work,f):undefined;
 const locked=!sync.ready||sync.busy||!!row?.attempt||!!sync.storageError||(publishing&&!review);
 const field=(key:string,value:string)=>{warn('');sync.edit(target,{...f,[key]:value})};
 function send(){
  if(locked)return;
  const expectedRevision=work.revision,workId=work.id;
  if(submitting){
   const answers:Record<string,string>={};
   for(const [index,item] of work.items.entries()){
    const answer=f['答案'+(index+1)]?.trim();
    if(!validItemAnswer(item,answer))return warn('请完成第 '+(index+1)+' 题。');
    answers[item.id]=answer;
   }
   void sync.send(target,f,{kind:'submit',workId,body:{expectedRevision,answers}});
  }else if(grading){
   if(!review)return warn('请检查逐题得分并为扣分题填写评语。');
   void sync.send(target,f,{kind:'grade',workId,body:review.body});
  }else if(publishing&&window.confirm('确认向这位学生发布成绩、评语和勾选公开的参考答案？')){
   void sync.send(target,f,{kind:'publish',workId,body:{expectedRevision}});
  }
 }
 return <section className="rt-panel">
  <Back back={back}/>
  <div className="rt-row rt-end"><h2>{work.title}</h2><span className="rt-status">{work.status}</span></div>
  <p>{work.studentName} · {work.studentId}　截止时间 {displayTime(work.dueAt)}{work.submittedAt&&'　提交时间 '+displayTime(work.submittedAt)}</p>
  {teacher&&work.status==='待提交'&&<Deadline sync={sync} work={work}/>}
  {work.score!==undefined&&<h3>总分 {work.score} / 100</h3>}
  {work.comment&&<p className="rt-copy">总评　{work.comment}</p>}
  {issue&&<p role="status">{issue}</p>}
  {grading&&<AssignmentAI me={me} work={work} fields={f} disabled={locked||!online} revalidate={revalidate}
   adopt={(fields,signal)=>{warn('');return sync.editIfCurrent(target,fields,signal)}}/>}
  <form onSubmit={e=>{e.preventDefault();send()}}>
   {work.items.map((q,index)=>{
    const i=index+1;
    return <fieldset key={q.id}><legend>第 {i} 题 · {q.type} · {q.max} 分</legend>
     <p className="rt-copy">{q.question}</p>
     {submitting?<Answer item={q} index={i} value={f['答案'+i]??''} edit={v=>field('答案'+i,v)}/>:<>
      {q.options&&<ol>{q.options.map(v=><li key={v}>{v}</li>)}</ol>}
      <p className="rt-copy">作答　{formatItemAnswer(q,q.answer)||'尚未作答'}</p>
     </>}
     {q.referenceAnswer&&<p className="rt-copy">参考答案　{q.referenceAnswer}</p>}
     {q.explanation&&<p className="rt-copy">解析　{q.explanation}</p>}
     {q.awarded!==undefined&&<strong>得分 {q.awarded} / {q.max}</strong>}
     {q.comment&&<p className="rt-copy">评语　{q.comment}</p>}
     {grading&&<>
      <div className="rt-pair">
       <label>第 {i} 题得分<input type="number" required min="0" max={q.max} step="0.01" value={f['得分'+i]??''} onChange={e=>field('得分'+i,e.target.value)}/></label>
       <label>第 {i} 题评语<input maxLength={2000} value={f['评语'+i]??''} onChange={e=>field('评语'+i,e.target.value)}/></label>
      </div>
      <label className="rt-choice"><input type="checkbox" checked={f['公开'+i]==='是'} onChange={e=>field('公开'+i,e.target.checked?'是':'否')}/>发布成绩时公开第 {i} 题参考答案和解析</label>
     </>}
     {publishing&&<small>{q.releaseAnswer?'将公开参考答案和解析':'不公开参考答案和解析'}</small>}
    </fieldset>;
   })}
   {grading&&<label>总评<textarea maxLength={3000} value={f.总评??''} onChange={e=>field('总评',e.target.value)}/></label>}
   {grading&&<div className="rt-row rt-end">
    <strong aria-live="polite">总分 {review?.score??'—'} / 100</strong>
    <small>保存批阅后，学生仍看不到成绩和评语。</small>
   </div>}
   {publishing&&(review?<p>发布后，学生将看到总分、逐题得分、评语和总评。</p>:<p role="alert">批阅记录与总分不一致，请刷新后核对。</p>)}
   {warning&&<p role="alert">{warning}</p>}
   {(submitting||grading||publishing)&&<button className="rt-primary" disabled={locked}>
    {submitting?'提交作业':grading?'保存批阅':'发布成绩'}
   </button>}
  </form>
 </section>;
}
