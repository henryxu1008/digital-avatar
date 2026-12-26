import {useRef,useState} from 'react';
import type {Learning,QuizHistory,TeachingCourse} from '../../shared/teaching-api';
import {displayTime} from './Forms';
import type {Sync,Target} from './use-journal';

type Quiz=Learning['quizzes'][number];
type Material=Learning['resources'][number];
type Question=Learning['questions'][number];
type Panel={data:Learning;course:TeachingCourse;sync:Sync};
type ChangePage=(page:number)=>void;

export function Pagination({data,change}:{data:Pick<Learning,'total'|'pageSize'|'page'>;change:ChangePage}){
 const pages=Math.max(1,Math.ceil(data.total/data.pageSize));
 if(pages===1&&data.page===1)return null;
 return <div className="rt-row rt-page">
  <button disabled={data.page<=1} onClick={()=>change(data.page-1)}>上一页</button>
  {data.page} / {pages}
  <button disabled={data.page>=pages} onClick={()=>change(data.page+1)}>下一页</button>
 </div>;
}

function QuestionForm({course,sync,reply}:{course:TeachingCourse;sync:Sync;reply?:Question}){
 const courseId=course.id;
 const target:Target={
  key:JSON.stringify(['questions',courseId,reply?.id,reply?.revision]),
  courseId,label:reply?'回复 · '+reply.studentName:'向教师提问',learning:{page:'questions',questionId:reply?.id},
 };
 const row=sync.rows[target.key],label=reply?'回复内容':'我的问题',value=row?.fields[label]??'';
 const max=reply?2000:300;
 return <form onSubmit={event=>{
  event.preventDefault();
  if(!value.trim())return;
  void sync.send(target,{[label]:value},reply
   ?{kind:'reply',courseId,body:{questionId:reply.id,expectedRevision:reply.revision,answer:value.trim()}}
   :{kind:'ask',courseId,body:{questionId:crypto.randomUUID(),question:value.trim()}});
 }}>
  <label>{label}<textarea aria-label={label} required maxLength={max} value={value}
   onChange={e=>sync.edit(target,{[label]:e.target.value})}/></label>
  <div className="rt-row rt-end">
   <small>{value.length} / {max}</small>
   <button className="rt-primary" disabled={!value.trim()||sync.busy||!!row?.attempt||!!sync.storageError}>
    {reply?'发送回复':'向教师提问'}
   </button>
  </div>
 </form>;
}

export function Questions({data,course,sync,teacher,change,focused}:Panel&{teacher:boolean;change:ChangePage;focused:boolean}){
 const active=course.phase==='进行中';
 const visible=data.questions.filter(q=>!teacher||q.source!=='AI');
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>课程答疑</h2>
   {focused?<button onClick={()=>change(1)}>全部提问</button>:<small>共 {data.total} 条</small>}
  </div>
  {teacher?<p>待答问题排在前面。回复后，提问的学生可查看你的答复。</p>:
   active?<><p>提交后，本班任课教师可以看到这条问题。系统会先匹配课程标准问答，未匹配的问题由教师回复。</p>
    <QuestionForm course={course} sync={sync}/></>:<p>课程进行期间可向教师提问。</p>}
  {!visible.length&&<p className="rt-empty">暂无提问。</p>}
  {visible.map(q=><article className="rt-entry" key={q.id}>
   <div className="rt-row rt-end">
    <small>{teacher?q.studentName+' · '+q.studentId:'我的提问'}　{displayTime(q.askedAt)}</small>
    <span className="rt-status">{q.source==='AI'?'AI · 仅本人可见':q.source??'待回复'}</span>
   </div>
   <p className="rt-copy">{q.question}</p>
   {q.answer!==undefined?<div className="rt-feedback">
    <p className="rt-copy">{q.answer}</p><small>{displayTime(q.answeredAt)}</small>
   </div>:teacher&&active&&<QuestionForm course={course} sync={sync} reply={q}/>}
  </article>)}
  <Pagination data={data} change={change}/>
 </section>;
}

function Feedback({result,options}:{result:NonNullable<Quiz['latest']>;options:string[]}){
 return <div className="rt-feedback">
  <div className="rt-row rt-end"><strong>{result.selected===result.correct?'回答正确':'回答错误'}</strong>
   <small>{displayTime(result.createdAt)}</small>
  </div>
  <p>我的选择　{options[result.selected]}</p>
  <p>正确答案　{options[result.correct]}</p>
  {result.explanation&&<p className="rt-copy">解析　{result.explanation}</p>}
 </div>;
}

function QuizCard({q,course,sync}:{q:Quiz;course:TeachingCourse;sync:Sync}){
 const courseId=course.id;
 const target:Target={
  key:JSON.stringify(['quiz',courseId,q.id,q.version,q.revision]),
  courseId,label:'自测 · '+q.question,learning:{page:'quiz'},
 };
 const row=sync.rows[target.key],choice=row?.fields.我的选择;
 const selected=q.options.findIndex(option=>option===choice);
 return <article className="rt-entry">
  <small>{q.point}{q.material&&' · '+q.material}　已尝试 {q.revision} 次</small>
  <form onSubmit={event=>{
   event.preventDefault();
   if(selected<0)return;
   void sync.send(target,{我的选择:q.options[selected]},{kind:'quiz',courseId,
    body:{questionId:q.id,version:q.version,selected,expectedRevision:q.revision}});
  }}>
   <fieldset disabled={course.phase!=='进行中'}>
    <legend>{q.question}</legend>
    {q.options.map((option,i)=><label className="rt-choice" key={i}>
     <input type="radio" name={q.id} required checked={i===selected} onChange={()=>sync.edit(target,{我的选择:option})}/>
     {option}
    </label>)}
   </fieldset>
   <button className="rt-primary" disabled={selected<0||sync.busy||!!row?.attempt||!!sync.storageError||course.phase!=='进行中'}>
    {q.latest?'再次提交':'提交自测'}
   </button>
  </form>
  {q.latest&&<Feedback options={q.options} result={q.latest}/>}
 </article>;
}

export function Practice({data,course,sync,history}:Panel&{history:()=>void}){
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>自主测验</h2><button onClick={history}>作答历史</button></div>
  <p>{course.phase==='进行中'?'提交后可查看本次解析，重新选择后可再次作答。自测不计入作业成绩。':'课程进行期间可作答。'}</p>
  {!data.quizzes.length&&<p className="rt-empty">暂无可用的自测题。</p>}
  {data.quizzes.map(q=><QuizCard key={q.id} q={q} course={course} sync={sync}/>)}
 </section>;
}

export function History({data,back,change}:{data:QuizHistory;back:()=>void;change:ChangePage}){
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>作答历史</h2><button onClick={back}>返回自测</button></div>
  {!data.items.length&&<p className="rt-empty">暂无自测记录。</p>}
  {data.items.map(q=><article className="rt-entry" key={JSON.stringify([q.questionId,q.version,q.revision])}>
   <small>题目版本 {q.version} · 第 {q.revision} 次作答</small>
   <h3>{q.question}</h3>
   <ol>{q.options.map((text,i)=><li key={i}>{text}</li>)}</ol>
   <Feedback options={q.options} result={q}/>
  </article>)}
  <Pagination data={data} change={change}/>
 </section>;
}

function Reading({item,course,sync}:{item:Material;course:TeachingCourse;sync:Sync}){
 const article=useRef<HTMLParagraphElement>(null);
 const [scrollable,setScrollable]=useState(false);
 const courseId=course.id,complete=item.percent===100;
 const target:Target={key:JSON.stringify(['progress',courseId,item.id,item.version,item.revision]),
  courseId,label:'阅读进度 · '+item.title,learning:{page:'resources'}};
 const row=sync.rows[target.key],percent=row?.fields.阅读进度??String(item.percent);
 const disabled=sync.busy||!!row?.attempt||!!sync.storageError;
 function save(value:number){
  void sync.send(target,{阅读进度:String(value)},{kind:'progress',courseId,
   body:{resourceId:item.id,version:item.version,expectedRevision:item.revision,percent:value}});
 }
 function resume(){
  const element=article.current;
  if(!element)return;
  const range=element.scrollHeight-element.clientHeight;
  setScrollable(range>0);
  // A relative position remains useful after switching between a phone
  // and a desktop with a different line width and viewport height.
  element.scrollTop=complete?0:range*item.percent/100;
 }
 function rememberPosition(){
  const element=article.current;
  if(!element||element.scrollHeight<=element.clientHeight)return;
  const position=Math.round(100*element.scrollTop/(element.scrollHeight-element.clientHeight));
  sync.edit(target,{阅读进度:String(Math.min(100,Math.max(0,position)))});
 }
 return <article className="rt-entry">
  <div className="rt-row rt-end"><h3>{item.title}</h3>
   <span className="rt-status">{complete?'已完成':item.percent?'已学 '+item.percent+'%':'未开始'}</span>
  </div>
  <progress max="100" value={item.percent} aria-label={item.title+' 阅读进度'}/>
  {item.updatedAt&&<small>上次保存　{displayTime(item.updatedAt)}</small>}
  <details onToggle={e=>{if(e.currentTarget.open)resume()}}>
   <summary>{complete?'重新阅读':item.percent?'继续学习':'开始学习'}</summary>
   <p className="rt-copy rt-article" role="region" aria-label={item.title+' 正文'} ref={article} tabIndex={0}>{item.content}</p>
   {!complete&&course.phase==='进行中'&&<form className="rt-row" onSubmit={event=>{event.preventDefault();save(Number(percent))}}>
    <label>阅读进度（%）<input type="number" required min={item.percent+1} max="100" step="1"
     value={percent} onChange={e=>sync.edit(target,{阅读进度:e.target.value})}/></label>
    {scrollable&&<button type="button" onClick={rememberPosition}>使用当前位置</button>}
    <button disabled={disabled||Number(percent)<=item.percent}>保存进度</button>
    <button type="button" className="rt-primary" disabled={disabled} onClick={()=>save(100)}>标记完成</button>
   </form>}
  </details>
 </article>;
}

export function Resources({data,course,sync}:Panel){
 return <section className="rt-panel">
  <h2>课程资源</h2>
  <p>{course.phase==='进行中'?'阅读后填写已完成的百分比。保存后可在其他设备上继续学习。':'课程进行期间可以记录学习进度。'}</p>
  {!data.resources.length&&<p className="rt-empty">暂无学习资源。</p>}
  {data.resources.map(item=><Reading key={JSON.stringify([item.id,item.version])} item={item} course={course} sync={sync}/>)}
 </section>;
}
