import {useState} from 'react';
import {ChevronLeft,Plus,Trash2} from 'lucide-react';
import type {AssignmentQuestionInput,Me,TeachingCourse,WorkDetail} from '../../shared/teaching-api';
import {formatItemAnswer,validItemAnswer} from '../../shared/assignment-rules';
import {assignmentTypes} from '../../shared/question-types';
import {HomeworkTutor} from './HomeworkTutor';
import {AssignmentAI} from './AssignmentAI';
import {QuestionAnswer} from './QuestionAnswer';
import {manualQuestion,QuestionEditor,questionFields} from './QuestionEditor';
import {checkedGrade} from './grading';
import {submissionIssue} from '../course-lifecycle';
import type {Fields,Sync,Target} from './use-journal';

export const courseLabel=(course:TeachingCourse)=>course.name+' · '+course.className+' · '+course.term;
export const displayTime=(time?:string|null)=>time?new Date(time).toLocaleString('zh-CN',{hour12:false,dateStyle:'short',timeStyle:'short'}):'—';
const dateValue=(text:string)=>new Date(text).toISOString();
const units=(score:string)=>Math.round(Number(score)*100);
const exposure={practice:'曾开放自测',retest:'曾派发复测',feedback:'已发布参考答案',legacy:'旧版公开范围待核对'};
const legacyTypes=['简答题','填空题','单选题','多选题','判断题','其他'];
const targetKey=(c:TeachingCourse)=>[c.id,c.rosterVersion,c.bankVersion].join('.');
function blankQuestion(i:number):Fields{
 return {['题型'+i]:'简答题',['题目'+i]:'',['分值'+i]:'100',['编辑版本'+i]:'2'};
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
 const kind=f.任务类型==='测验'?'测验':'作业';
 const selected=me.courses.filter(c=>f['班级'+c.id]==='1');
 const allowPublished=f.允许已公开题==='是';
 const common=(selected[0]?.questions??[]).filter(q=>selected.every(c=>c.groupId===selected[0].groupId&&
  c.questions.some(entry=>entry.id===q.id&&entry.version===q.version&&entry.question===q.question&&entry.type===q.type)));
 const exposed=common.filter(q=>q.disclosure);
 const bank=common.filter(q=>allowPublished||!q.disclosure);
 const chosen=(i:number)=>bank.find(b=>b.id===f['题库'+i]&&b.question===f['题库题干'+i]&&String(b.version)===f['题库版本'+i]&&selected[0].groupId===f['题库课程组'+i]);
 const numbers=Array.from({length:count},(_,i)=>i+1);
 const total=numbers.reduce((n,i)=>n+units(f['分值'+i]),0);
 function remove(index:number){
  const next={...f};
  for(let i=index;i<=count;i++){
   for(const label of questionFields){
    if(i<count&&f[label+(i+1)]!==undefined)next[label+i]=f[label+(i+1)];
    else delete next[label+i];
   }
  }
  sync.edit(target,rebalance(next,count-1));warn('');
 }
 function send(){
  if(!selected.length)return warn('请至少选择一个教学班。');
  if(!f.作业标题?.trim())return warn('请填写'+kind+'标题。');
  if(total!==10000)return warn('请将各题分值调整至总分 100 分。');
  const questions:AssignmentQuestionInput[]=[];
  let structured=kind==='测验';
  for(const i of numbers){
   const max=Number(f['分值'+i]);
   if(f['题库'+i]){
    const q=chosen(i);
    if(!q)return warn('第 '+i+' 题不适用于全部所选班级，请重新选题。');
    if(q.type)structured=true;
    questions.push({max,question:q.question,sourceQuestion:{id:q.id,version:q.version}});
    continue;
   }
   const item=manualQuestion(f,i,max);
   if(typeof item==='string')return warn(item);
   if(item.blankCount||!legacyTypes.includes(item.type))structured=true;
   questions.push(item);
  }
  if(structured){
   const legacy=questions.findIndex(q=>q.type!=='排序题'&&(q.options?.length??0)>6);
   if(legacy!==-1)return warn('第 '+(legacy+1)+' 题沿用旧草稿的选项。新版试卷中的选择题最多 6 项，请调整后再发布。');
  }
  const targets=selected.map(c=>({courseId:c.id,rosterVersion:c.rosterVersion,bankVersion:c.bankVersion}));
  void sync.send(target,f,{kind:'batch',body:{title:f.作业标题.trim(),questions,targets,dueAt:f.截止时间?dateValue(f.截止时间):undefined,
   ...(structured?{paperVersion:2,kind}:{}),...(allowPublished?{allowPublished:true}:{})}});
 }
 return <section className="rt-panel">
  <Back back={back}/><h2>布置作业</h2>
  <form onSubmit={e=>{e.preventDefault();send()}}>
   <div className="rt-batch-title">
    <label>任务类型<select aria-label="任务类型" value={kind} onChange={e=>change({任务类型:e.target.value})}>
     <option>作业</option><option>测验</option>
    </select></label>
    <label>{kind}标题<input required maxLength={120} value={f.作业标题??''} onChange={e=>change({作业标题:e.target.value})}/></label>
    <label>截止时间（本地时间，可选）<input type="datetime-local" value={f.截止时间??''} onChange={e=>change({截止时间:e.target.value})}/></label>
   </div>
   {kind==='测验'&&<small>本测验由教师逐题批阅，并在确认后发布成绩。</small>}
   <fieldset><legend>教学班</legend>
    <div className="rt-row">{me.courses.map(c=><label className="rt-choice" key={c.id}>
     <input type="checkbox" checked={selected.includes(c)} disabled={c.phase==='已结束'}
      onChange={e=>change({['班级'+c.id]:e.target.checked?'1':'0'})}/>{courseLabel(c)}{c.phase==='已结束'&&'（已结束）'}
    </label>)}</div>
   </fieldset>
   <fieldset><legend>答案公开范围</legend>
    <label className="rt-choice"><input type="checkbox" checked={allowPublished}
     onChange={e=>change({允许已公开题:e.target.checked?'是':'否'})}/>允许使用已公开答案的练习题</label>
    <small>{allowPublished?'本次整卷允许使用已公开题，学生交卷前可能已看到答案。':
     '默认保密。仍有人可以提交同题试卷时，系统会暂缓公开参考答案。'}</small>
    {selected.some(c=>c.questions.length>0)&&<p>校方题库只读。所选教学班共同可选 {bank.length} 道同版本题目。</p>}
    {exposed.length>0&&<details><summary>{exposed.length} 道题可能已公开答案{allowPublished?'，可选用':'，已排除'}</summary>
     <ul>{exposed.map(q=><li key={q.id}>{exposure[q.disclosure!]} · {q.question}</li>)}</ul>
    </details>}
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
      {bank.map(q=><option key={q.id} value={'bank:'+q.id}>题库 · {q.disclosure&&'已公开 · '}{q.type&&q.type!=='单选题'&&q.type+' · '}{q.question}</option>)}
     </select></label>
     {!f['题库'+i]&&<label>第 {i} 题题型<select aria-label={'第 '+i+' 题题型'} value={f['题型'+i]} onChange={e=>change({['题型'+i]:e.target.value,
      ['编辑版本'+i]:'2',...(e.target.value==='填空题'?{['空数'+i]:f['空数'+i]??'1'}:{})})}>
      {assignmentTypes.map(type=><option key={type} value={type}>{type}</option>)}
     </select></label>}
     <label>第 {i} 题分值<input type="number" required min="0.01" max="100" step="0.01" value={f['分值'+i]} onChange={e=>change({['分值'+i]:e.target.value})}/></label>
     {count>1&&<button type="button" onClick={()=>remove(i)}><Trash2/>删除第 {i} 题</button>}
    </div>
    {f['题库'+i]?<p className="rt-copy">校方题库 · 版本 {f['题库版本'+i]}　{f['题库题干'+i]}</p>:<QuestionEditor f={f} i={i} change={change}/>}
   </fieldset>)}
   {warning&&<p role="alert">{warning}</p>}
   <div className="rt-row rt-end">
    <button type="button" disabled={count>=100} onClick={()=>change(rebalance({...f,...blankQuestion(count+1)},count+1))}><Plus/>添加题目</button>
    <span>共 {total/100} 分 · {selected.length} 个班</span>
    <button className="rt-primary" disabled={sync.busy||!!row?.attempt||!!sync.storageError}>发布{kind}</button>
   </div>
  </form>
 </section>;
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
 const visibleGrade=teacher||work.status==='已发布';
 const pending=me.role==='学生端'&&work.status==='待提交';
 const course=me.courses.find(c=>c.id===work.courseId);
 const issue=pending&&submissionIssue(course&&{teachingStatus:course.phase},work.dueAt);
 const submitting=pending&&!issue;
 const target:Target={key:'work:'+work.assignmentId+':'+work.id+':'+work.revision,courseId:work.courseId,workId:work.id,assignmentId:work.assignmentId,label:work.title+' · '+work.studentName};
 const row=sync.rows[target.key],f:Fields=row?.fields??{};
 const complete=submitting?work.items.map((item,i)=>validItemAnswer(item,f['答案'+(i+1)]?.trim())):[];
 const review=teacher?checkedGrade(work,f):undefined;
 const release=work.items.map((q,n)=>grading?f['公开'+(n+1)]==='是':
  publishing&&!!q.releaseAnswer&&f['公开'+(n+1)]!=='否');
 const blocked=work.items.some((q,n)=>release[n]&&work.blockedAnswers?.includes(q.id));
 const releasing=release.filter(Boolean).length;
 const locked=!sync.ready||sync.busy||!!row?.attempt||!!sync.storageError||(publishing&&!review);
 const field=(key:string,value:string)=>{warn('');sync.edit(target,{...f,[key]:value})};
 function send(){
  if(locked||publishing&&blocked)return;
  const expectedRevision=work.revision,workId=work.id;
  if(submitting){
   const answers:Record<string,string>={};
   for(const [index,item] of work.items.entries()){
    const answer=f['答案'+(index+1)]?.trim();
    if(!validItemAnswer(item,answer))return warn('请完成第 '+(index+1)+' 题。');
    answers[item.id]=answer;
   }
   void sync.send(target,f,{kind:'submit',workId,body:{expectedRevision,answers,...(work.paperVersion===2?{paperVersion:2}:{})}});
  }else if(grading){
   if(!review)return warn('请检查逐题得分并为扣分题填写评语。');
   void sync.send(target,f,{kind:'grade',workId,body:review.body});
  }else if(publishing){
   const prompt=releasing?'确认向这位学生发布成绩、评语和勾选的 '+releasing+' 道题的参考答案和解析？':'确认向这位学生仅发布成绩和评语？';
   if(!window.confirm(prompt))return;
   const withdrawAnswers=work.items.filter((q,n)=>q.releaseAnswer&&!release[n]).map(q=>q.id);
   void sync.send(target,f,{kind:'publish',workId,body:{expectedRevision,...(withdrawAnswers.length?{withdrawAnswers}:{})}});
  }
 }
 return <section className="rt-panel">
  <Back back={back}/>
  <div className="rt-row rt-end"><h2>{work.title}</h2><span className="rt-status">{work.kind==='测验'&&'测验 · '}{work.status}</span></div>
  {teacher&&work.allowPublished&&<p>本卷允许使用已公开答案的练习题。</p>}
  <p>{work.studentName} · {work.studentId}　截止时间 {displayTime(work.dueAt)}{work.submittedAt&&'　提交时间 '+displayTime(work.submittedAt)}</p>
  {teacher&&work.status==='待提交'&&<Deadline sync={sync} work={work}/>}
  {visibleGrade&&work.score!==undefined&&<h3>总分 {work.score} / 100</h3>}
  {visibleGrade&&work.comment&&<p className="rt-copy">总评　{work.comment}</p>}
  {issue&&<p role="status">{issue}</p>}
  {grading&&<AssignmentAI me={me} work={work} fields={f} disabled={locked||!online} revalidate={revalidate}
   adopt={(fields,signal)=>{warn('');return sync.editIfCurrent(target,fields,signal)}}/>}
  <form onSubmit={e=>{e.preventDefault();send()}}>
   {submitting&&work.items.length>1&&<div className="rt-row">
    <strong>已作答 {complete.filter(Boolean).length} / {work.items.length} 题</strong>
    {work.items.map((q,index)=>{
     const i=index+1,marked=f['复查'+i]==='是';
     return <button type="button" key={q.id} aria-label={'跳至第 '+i+' 题'+(complete[index]?'，已作答':'，未作答')+(marked?'，待复查':'')}
      onClick={()=>document.getElementById('rt-question-'+q.id)?.focus()}>{i}{complete[index]?' ✓':''}{marked?' ⚑':''}</button>;
    })}
   </div>}
   {work.items.map((q,index)=>{
    const i=index+1,visibleAnswer=teacher||visibleGrade&&q.releaseAnswer;
    return <fieldset key={q.id} id={'rt-question-'+q.id} tabIndex={-1}><legend>第 {i} 题 · {q.type} · {q.max} 分</legend>
     {q.materialText&&<p className="rt-copy">材料　{q.materialText}</p>}
     <p className="rt-copy">{q.question}</p>
     {submitting?<QuestionAnswer item={q} index={i} value={f['答案'+i]??''} edit={v=>field('答案'+i,v)}/>:<>
      {q.options&&<ol>{q.options.map(v=><li key={v}>{v}</li>)}</ol>}
      {q.matchingLeft&&q.matchingRight&&<div className="rt-pair">
       <div>左侧项目<ul>{q.matchingLeft.map(v=><li key={v}>{v}</li>)}</ul></div>
       <div>可选匹配项<ul>{q.matchingRight.map(v=><li key={v}>{v}</li>)}</ul></div>
      </div>}
      <p className="rt-copy">作答　{formatItemAnswer(q,q.answer)||'尚未作答'}</p>
     </>}
     {submitting&&work.kind!=='测验'&&<HomeworkTutor me={me} work={work} index={index} answer={f['答案'+i]??''}
      disabled={locked||!online} revalidate={revalidate}/>}
     {submitting&&work.items.length>1&&<label className="rt-choice">
      <input type="checkbox" checked={f['复查'+i]==='是'} onChange={e=>field('复查'+i,e.target.checked?'是':'否')}/>标记第 {i} 题，稍后复查
     </label>}
     {visibleAnswer&&q.referenceAnswer&&<p className="rt-copy">参考答案　{q.referenceAnswer}</p>}
     {teacher&&q.blankAnswers?.some(row=>row.length>1)&&<div>
      <small>各空可接受的答案（仅教师可见）</small>
      <ol>{q.blankAnswers.map((row,n)=><li key={n}>{row.join(' / ')}</li>)}</ol>
     </div>}
     {teacher&&q.tolerance!==undefined&&<small>绝对容差　{q.tolerance}</small>}
     {visibleAnswer&&q.explanation&&<p className="rt-copy">解析　{q.explanation}</p>}
     {visibleGrade&&q.awarded!==undefined&&<strong>得分 {q.awarded} / {q.max}</strong>}
     {visibleGrade&&q.comment&&<p className="rt-copy">评语　{q.comment}</p>}
     {grading&&<>
      <div className="rt-pair">
       <label>第 {i} 题得分<input type="number" required min="0" max={q.max} step="0.01" value={f['得分'+i]??''} onChange={e=>field('得分'+i,e.target.value)}/></label>
       <label>第 {i} 题评语<input maxLength={2000} value={f['评语'+i]??''} onChange={e=>field('评语'+i,e.target.value)}/></label>
      </div>
     </>}
     {(grading||publishing&&q.releaseAnswer)&&<label className="rt-choice">
      <input type="checkbox" checked={release[index]} disabled={publishing&&locked}
       onChange={e=>field('公开'+i,e.target.checked?'是':'否')}/>发布成绩时公开第 {i} 题参考答案和解析
     </label>}
     {publishing&&!q.releaseAnswer&&<small>不公开参考答案和解析</small>}
     {release[index]&&work.blockedAnswers?.includes(q.id)&&<small>此题仍有其他学生可以提交。</small>}
    </fieldset>;
   })}
   {blocked&&<p role="status">{grading?'仍有人可以提交同题试卷。可先保存批阅，公开答案需等交卷或截止。若要立即发布成绩，请取消对应题目的公开选项。':
    '同题试卷仍可提交，暂不能公开所选答案。请取消对应题目的公开选项，或在交卷或截止后刷新并发布。'}</p>}
   {grading&&<label>总评<textarea maxLength={3000} value={f.总评??''} onChange={e=>field('总评',e.target.value)}/></label>}
   {grading&&<div className="rt-row rt-end">
    <strong aria-live="polite">总分 {review?.score??'—'} / 100</strong>
    <small>保存批阅后，学生仍看不到成绩和评语。</small>
   </div>}
   {publishing&&(review?<div className="rt-row">
    <p>{releasing?'将同时公开 '+releasing+' 道题的参考答案和解析。':'仅发布成绩和评语。'}</p>
    {releasing>0&&<button type="button" disabled={locked} onClick={()=>{
     const next={...f};
     release.forEach((yes,n)=>{if(yes)next['公开'+(n+1)]='否'});
     sync.edit(target,next);
    }}>取消全部公开</button>}
   </div>:<p role="alert">批阅记录与总分不一致，请刷新后核对。</p>)}
   {warning&&<p role="alert">{warning}</p>}
   {(submitting||grading||publishing)&&<button className="rt-primary" disabled={locked||!!(publishing&&blocked)}>
    {submitting?'提交'+(work.kind??'作业'):grading?'保存批阅':'发布成绩'}
   </button>}
  </form>
 </section>;
}
