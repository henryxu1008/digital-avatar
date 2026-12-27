import type {Intervention,InterventionEffect,Interventions,InterventionSummary,TeachingCourse} from '../../shared/teaching-api';
import {displayTime} from './Forms';
import {Pagination} from './Learning';
import type {AlertFocus,Fields,InterventionFocus,Sync,Target} from './use-journal';

type Listing={view:'index';page:number;batch?:string};
type Composer={view:'compose';student?:string;parentId?:string;focus?:InterventionFocus;alert?:AlertFocus};
export type Route=Listing|Composer|{view:'detail';itemId:string;from:Listing};
export const inbox:Listing={view:'index',page:1};
type Navigate=(route:Route)=>void;
type Context={course:TeachingCourse;sync:Sync;navigate:Navigate};

function status(item:InterventionSummary){
 if(item.completedAt)return '已反馈';
 if(!item.receivedAt)return '未收';
 if(!item.learnedAt)return '已收';
 return item.point!==undefined&&!item.retestedAt?'已学待复测':'待反馈';
}
function comparison(item:InterventionSummary){
 if(item.point===undefined)return '未指定复测';
 const before=item.baselineCorrect===undefined?'无基线':item.baselineCorrect?'原答正确':'原答错误';
 const after=item.retestCorrect===undefined?'待复测':item.retestCorrect?'复测正确':'复测错误';
 return before+' · '+after;
}

export function Effect({effect}:{effect:InterventionEffect}){
 const {sent,received,learned,assignedRetests,retested,feedbackCount,comparable,beforeCorrect,afterCorrect,improved}=effect;
 return <section aria-label="干预效果" className="rt-effect">
  <h3>干预效果</h3>
  <div className="rt-effect-metrics">
   <div><small>已收 / 已发送</small><strong>{received} / {sent}</strong></div>
   <div><small>已学习</small><strong>{learned}</strong></div>
   <div><small>已复测 / 已指定</small><strong>{retested} / {assignedRetests}</strong></div>
   <div><small>已反馈</small><strong>{feedbackCount}</strong></div>
  </div>
  {comparable?<p>可比较 {comparable} 份 · 原答正确 {beforeCorrect} 份 · 复测正确 {afterCorrect} 份 · 由错转对 {improved} 份</p>:
   <p>暂无可比较的复测记录。仅统计发起时已有同版作答且完成指定复测的记录。</p>}
 </section>;
}

export function InterventionList({data,teacher,route,navigate,course}:{
 data:Interventions;teacher:boolean;route:Listing;navigate:Navigate;course:TeachingCourse;
}){
 return <section className="rt-panel">
  <div className="rt-row rt-end"><h2>{teacher?'教学干预':'学习收件箱'}</h2>
   {teacher&&<button className="rt-primary" disabled={course.phase!=='进行中'} onClick={()=>navigate({view:'compose'})}>发起干预</button>}
  </div>
  {route.batch&&<div className="rt-row rt-end"><p>当前仅显示本批次</p><button onClick={()=>navigate(inbox)}>全部干预</button></div>}
  {teacher?<Effect effect={data.effect}/>:<p>打开消息后，请先确认收到，再完成学习和反馈。</p>}
  <small>共 {data.total} 条</small>
  {!data.items.length&&<p className="rt-empty">{teacher?'暂无干预记录。':'暂无学习消息。'}</p>}
  <div className="rt-intervention-list">{data.items.map(item=><button key={item.id}
   onClick={()=>navigate({view:'detail',itemId:item.id,from:route})}>
   <span className="rt-row rt-end">
    <strong>{teacher?item.studentName+' · '+item.studentId:item.teacherName+' 老师'}</strong>
    <span className="rt-status">{status(item)}</span>
   </span>
   <small>{item.parentId?'跟进':item.wholeClass?'全班':'个人'} · {item.kind} · {displayTime(item.createdAt)}</small>
   <span className="rt-copy">{item.message}</span>
   <small>{comparison(item)}</small>
   {item.feedback&&<span className="rt-copy">学习反馈　{item.feedback}</span>}
  </button>)}</div>
  <Pagination data={data} change={page=>navigate({...route,page})}/>
 </section>;
}

export function Compose({data,course,route,parent,sync,navigate,alertCurrent,returnToAlert}:Context&{
 data:Interventions;route:Composer;parent?:Intervention;alertCurrent?:boolean;returnToAlert:(student:string)=>void;
}){
 const courseId=course.id;
 const {focus,alert}=route;
 const key=JSON.stringify(['intervene',courseId,route.parentId,route.student,focus?.point,focus?.material,...alert?[alert.version]:[]]);
 const row=sync.rows[key];
 const matchingResources=focus?.material?data.resources.filter(r=>r.title===focus.material):[];
 const matchingQuizzes=alert?.quiz?data.quizzes.filter(q=>q.id===alert.quiz?.id&&q.version===alert.quiz.version):
  focus?data.quizzes.filter(q=>q.point===focus.point):[];
 const resource=matchingResources.length===1?matchingResources[0]:undefined;
 const quiz=matchingQuizzes.length===1?matchingQuizzes[0]:undefined;
 const f:Fields=row?.fields??{
  名单版本:String(course.rosterVersion),干预对象:parent?.studentId??route.student??'',
  干预类型:parent?.kind??(resource?'复习资料':'定向答疑'),干预消息:'',
  复习资料:resource?.id??'',资料版本:resource?String(resource.version):'',
  指定复测:quiz?.id??'',题目版本:quiz?String(quiz.version):'',
 };
 const target=(fields:Fields):Target=>({
  key,courseId,label:parent?'跟进教学干预':focus?'干预 · '+focus.point:'发起教学干预',
  alertStudent:alert?route.student:undefined,
  intervention:{compose:true,itemId:route.parentId,studentId:fields.干预对象||undefined,initialStudent:route.student,focus,alert},
 });
 function edit(values:Fields){
  const fields={...f,...values};
  sync.edit(target(fields),fields);
 }
 const student=data.students.find(s=>s.id===f.干预对象);
 const wholeClass=f.干预对象===''&&!route.parentId&&!alert;
 const material=data.resources.find(r=>r.id===f.复习资料);
 const question=data.quizzes.find(q=>q.id===f.指定复测);
 const changedMaterial=!!f.复习资料&&(!material||String(material.version)!==f.资料版本);
 const changedQuiz=!!f.指定复测&&(!question||String(question.version)!==f.题目版本);
 const stale=String(course.rosterVersion)!==f.名单版本;
 const targetValid=wholeClass?data.students.length>0:!!student&&(!parent||parent.studentId===student.id)&&(!alert||route.student===student.id);
 const canFollow=!route.parentId||parent&&parent.id===route.parentId&&parent.completedAt&&!parent.followUpId;
 const sendable=targetValid&&canFollow&&!stale&&!changedMaterial&&!changedQuiz&&course.phase==='进行中'&&
  (!alert||alertCurrent)&&f.干预消息.trim()&&!sync.busy&&!row?.attempt&&!sync.storageError;
 const back=()=>alert&&route.student?returnToAlert(route.student):navigate(parent?{view:'detail',itemId:parent.id,from:inbox}:inbox);
 function send(){
  if(!sendable||(!student&&!wholeClass))return;
  void sync.send(target(f),f,{kind:'intervene',courseId,body:{
   interventionId:crypto.randomUUID(),rosterVersion:course.rosterVersion,
   ...(student?{studentId:student.id}:{wholeClass:true as const}),
   kind:f.干预类型==='定向答疑'?'定向答疑':'复习资料',message:f.干预消息.trim(),
   resource:material?{id:material.id,version:material.version}:undefined,
   quiz:question?{id:question.id,version:question.version}:undefined,
   parentId:route.parentId,alertVersion:alert?.version,
  }});
 }
 return <section className="rt-panel">
  <button className="rt-back" onClick={back}>{alert?'返回预警详情':parent?'返回干预详情':'返回干预列表'}</button>
  <h2>{parent?'跟进教学干预':'发起教学干预'}</h2>
  {alert&&(alertCurrent?<p>这次干预将记入该学生的预警处置记录。学生只会收到下方消息、资料和复测任务。</p>:
   <p role="alert">当前预警已变化或连接中断，已暂停发送。请返回预警详情核对最新记录。</p>)}
  {parent&&<p className="rt-copy">上次反馈　{parent.feedback}</p>}
  {focus&&<p>知识点　{focus.point}{focus.material&&' · '+focus.material}</p>}
  {!canFollow?<p role="alert">这条记录暂不可跟进或已有跟进。</p>:
   !wholeClass&&!targetValid?<><p role="alert">原接收人不在当前名单中，无法发送。</p>
    {row&&!row.attempt&&<button onClick={()=>void sync.discard(row)}>删除本机草稿</button>}</>:
   <form onSubmit={event=>{event.preventDefault();send()}}>
    <div className="rt-pair">
     <label>干预对象<select aria-label="干预对象" disabled={!!parent||!!alert} value={f.干预对象} onChange={e=>edit({干预对象:e.target.value})}>
      {!parent&&!alert&&<option value="">全班（{data.students.length} 人）</option>}
      {data.students.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id}</option>)}
     </select></label>
     <label>干预类型<select aria-label="干预类型" value={f.干预类型} onChange={e=>edit({干预类型:e.target.value})}>
      <option>复习资料</option><option>定向答疑</option>
     </select></label>
    </div>
    <label>干预消息<textarea aria-label="干预消息" value={f.干预消息} maxLength={1000} required onChange={e=>edit({干预消息:e.target.value})}/></label>
    <div className="rt-pair">
     <label>复习资料（可选）<select aria-label="复习资料" value={f.复习资料} onChange={e=>{
      const picked=data.resources.find(r=>r.id===e.target.value);
      edit({复习资料:e.target.value,资料版本:picked?String(picked.version):''});
     }}>
      <option value="">不附资料</option>
      {f.复习资料&&!material&&<option disabled value={f.复习资料}>原资料已不可用</option>}
      {data.resources.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}
     </select></label>
     <label>指定复测（可选）<select aria-label="指定复测" value={f.指定复测} onChange={e=>{
      const picked=data.quizzes.find(q=>q.id===e.target.value);
      edit({指定复测:e.target.value,题目版本:picked?String(picked.version):''});
     }}>
      <option value="">不指定复测</option>
      {f.指定复测&&!question&&<option disabled value={f.指定复测}>原题目已不可用</option>}
      {data.quizzes.map(q=><option key={q.id} value={q.id}>{q.point} · {q.question}</option>)}
     </select></label>
    </div>
    {matchingQuizzes.length>1&&!question&&<p>此知识点有多道练习，请选择指定复测题。留空则不安排复测。</p>}
    {stale&&<div role="alert">教学班名单已更新。请核对接收对象后再发送。
     <button type="button" onClick={()=>edit({名单版本:String(course.rosterVersion)})}>已核对新名单</button></div>}
    {(changedMaterial||changedQuiz)&&<p role="alert">资料或题目已更新，请重新选择。可先选择不附资料或不指定复测。</p>}
    <div className="rt-row rt-end">
     <strong>{student?'将发送给 '+student.name+' · '+student.id:'将发送给全班 '+data.students.length+' 人'}</strong>
     <button className="rt-primary" disabled={!sendable}>{parent?'发送跟进':'发送干预'}</button>
    </div>
   </form>}
 </section>;
}

function NextStep({item,sync}:{item:Intervention;sync:Sync}){
 const {courseId,quiz}=item;
 const step={itemId:item.id,expectedRevision:item.revision};
 const target:Target={
  key:JSON.stringify(['intervention-step',courseId,item.id,item.revision]),courseId,label:'学习收件箱 · '+item.kind,
  intervention:{compose:false,itemId:item.id},
 };
 const row=sync.rows[target.key],fields:Fields=row?.fields??{};
 const busy=sync.busy||!!row?.attempt||!!sync.storageError;
 if(!item.receivedAt)return <button className="rt-primary" disabled={busy}
  onClick={()=>void sync.send(target,{操作:'确认收到'},{courseId,kind:'receive',body:step})}>确认收到</button>;
 if(!item.learnedAt)return <>
  <p>{item.resource?'请阅读消息和资料。完成学习后会同步记录资源进度。':'请阅读上方消息，学习后再确认。'}</p>
  <button className="rt-primary" disabled={busy}
   onClick={()=>void sync.send(target,{操作:'完成学习'},{courseId,kind:'learn',body:step})}>完成学习</button>
 </>;
 if(item.point!==undefined&&!item.retestedAt){
  if(!quiz)return <p role="alert">暂时无法读取指定复测题，请刷新核对。</p>;
  const current=fields.作答版本===String(quiz.attemptRevision);
  const selected=current?quiz.options.indexOf(fields.我的选择):-1;
  return <form onSubmit={e=>{
   e.preventDefault();
   if(busy||selected<0)return;
   void sync.send(target,fields,{courseId,kind:'retest',body:{...step,selected,expectedAttemptRevision:quiz.attemptRevision}});
  }}>
   <h3>指定复测</h3>
   <p>请在此处提交。自主测验中的作答不会计为本次复测。</p>
   {!current&&row&&<p role="alert">这道题有新的作答记录，请核对后重新选择。</p>}
   <fieldset>
    <legend>{quiz.question}</legend>
    {quiz.options.map((option,i)=><label className="rt-choice" key={i}>
     <input type="radio" name="retest" required checked={selected===i}
      onChange={()=>sync.edit(target,{我的选择:option,作答版本:String(quiz.attemptRevision)})}/>{option}
    </label>)}
   </fieldset>
   <button className="rt-primary" disabled={busy||selected<0}>提交复测</button>
  </form>;
 }
 const feedback=fields.学习反馈??'';
 return <form onSubmit={e=>{
  e.preventDefault();
  if(!feedback.trim()||busy)return;
  void sync.send(target,fields,{courseId,kind:'feedback',body:{...step,feedback:feedback.trim()}});
 }}>
  <label>学习反馈<textarea required maxLength={1000} aria-label="学习反馈" value={feedback}
   onChange={e=>sync.edit(target,{学习反馈:e.target.value})}/></label>
  <button className="rt-primary" disabled={busy||!feedback.trim()}>提交反馈</button>
 </form>;
}

export function InterventionDetail({item,teacher,course,sync,navigate,from}:Context&{
 item:Intervention;teacher:boolean;from:Listing;
}){
 const open=course.phase==='进行中',quiz=item.quiz;
 const times=[['发送',item.createdAt],['收件',item.receivedAt],['学习',item.learnedAt],
  ['复测',item.retestedAt],['反馈',item.completedAt]];
 return <section className="rt-panel">
  <button className="rt-back" onClick={()=>navigate(from)}>返回干预列表</button>
  <div className="rt-row rt-end"><h2>干预详情</h2><span className="rt-status">{status(item)}</span></div>
  <p>{item.kind} · {item.parentId?'跟进':item.wholeClass?'全班':'个人'} · {item.teacherName} 老师
   {teacher&&' → '+item.studentName+' · '+item.studentId}</p>
  <div className="rt-row">
   {times.map(([stage,time])=>time&&<small key={stage}>{stage}　{displayTime(time)}</small>)}
  </div>
  <p className="rt-copy rt-message">{item.message}</p>
  {item.resource?<article>
   <h3>{item.resource.title}</h3>
   <p className="rt-copy rt-article" role="region" aria-label={item.resource.title+' 正文'} tabIndex={0}>{item.resource.content}</p>
  </article>:item.resourceTitle&&<p>复习资料　{item.resourceTitle}</p>}
  {item.point!==undefined&&<div className="rt-comparison">
   <small>指定复测{item.point&&' · '+item.point}</small>
   <strong>{comparison(item)}</strong>
  </div>}
  {quiz?.result&&<div className="rt-feedback">
   <strong>{quiz.question}</strong>
   <p>复测选择　{quiz.options[quiz.result.selected]}</p>
   <p>正确答案　{quiz.options[quiz.result.correct]}</p>
   {quiz.result.explanation&&<p className="rt-copy">解析　{quiz.result.explanation}</p>}
  </div>}
  {item.feedback&&<div className="rt-feedback"><h3>学习反馈</h3><p className="rt-copy">{item.feedback}</p></div>}
  {!open&&<p>课程进行期间可更新学习记录或发起跟进。</p>}
  {!teacher&&!item.completedAt&&open&&<NextStep item={item} sync={sync}/>}
  <div className="rt-row rt-links">
   {teacher&&item.wholeClass&&<button onClick={()=>navigate({...inbox,batch:item.interventionId})}>查看同批干预</button>}
   {item.parentId&&<button onClick={()=>navigate({view:'detail',itemId:item.parentId!,from})}>查看原干预</button>}
   {item.followUpId&&<button onClick={()=>navigate({view:'detail',itemId:item.followUpId!,from})}>查看跟进</button>}
   {teacher&&open&&item.completedAt&&!item.followUpId&&
    <button className="rt-primary" onClick={()=>navigate({view:'compose',student:item.studentId,parentId:item.id})}>发起跟进</button>}
  </div>
 </section>;
}
