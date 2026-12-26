import {ArrowLeft,FlaskConical,Plus} from 'lucide-react';
import type {ExperimentRun,Experiments} from '../../shared/experiment-api';
import type {Me,TeachingCourse} from '../../shared/teaching-api';
import {ExperimentExtension} from './ExperimentPlan';
import {ExperimentHistory,ExperimentSubmission} from './ExperimentSubmission';
import {ExperimentAI} from './ExperimentAI';
import {displayTime} from './Forms';
import {Pagination} from './Learning';
import type {Fields,Sync,Target} from './use-journal';

export type ExperimentRoute=NonNullable<Target['experiment']>&{page?:number};
type Context={me:Me;course:TeachingCourse;sync:Sync};
type Detail=Context & {run:ExperimentRun;revalidate:(message?:string)=>void};

export function canInspectExperimentDraft(route:ExperimentRoute,fields:Fields,catalog?:Experiments,run?:ExperimentRun,original?:Fields){
 if(route.view==='run')return !!run&&route.runId===run.id;
 if(!catalog)return false;
 if(route.assignmentId&&!catalog.assignments.some(a=>a.id===route.assignmentId))return false;
 if(route.projectId&&!catalog.templates.some(t=>t.id===route.projectId))return false;
 const roster=new Set(catalog.students.map(s=>s.id));
 return [fields,original].every(draft=>!draft||Object.entries(draft).every(([key,value])=>
  !key.startsWith('学生 ')||value!=='1'||roster.has(key.slice(3))));
}

function Status({status}:{status:ExperimentRun['status']}){
 return <span className={'rt-status rt-status-'+status}>{status}</span>;
}

export function ExperimentList({me,course,sync,data,navigate}:Context&{data:Experiments;navigate:(next:ExperimentRoute)=>void}){
 const teacher=me.role==='教师端',admin=me.role==='管理端',p=data.progress;
 const assignments=new Map(data.assignments.map(a=>[a.id,a]));
 const metrics=admin?[['待平台终验',p.pendingPlatform],['已验收',p.accepted],['需补充',p.returned],['全部记录',p.total]]:
  teacher?[['待验收',p.pendingTeacher],['待回复',p.unanswered],['待平台终验',p.pendingPlatform],['已验收',p.accepted]]:
  [['待开始',p.total-p.started],['已提交',p.submitted],['需补充',p.returned],['已验收',p.accepted]];
 return <section className="rt-panel">
  <div className="rt-row rt-end">
   <div><h2>{admin?'实验终验':teacher?'课程实验':'我的实验'}</h2><small>{course.className} · 共 {p.total} 条实验记录</small></div>
   {(teacher||admin)&&<div className="rt-row">
    <button onClick={()=>navigate({view:'project'})}><Plus/>{admin?'新建官方项目':'新建实验项目'}</button>
    {teacher&&<button className="rt-primary" disabled={course.phase==='已结束'||!data.templates.some(t=>t.enabled)}
     onClick={()=>navigate({view:'plan'})}><FlaskConical/>安排实验</button>}
   </div>}
  </div>
  <div className="rt-metrics">{metrics.map(([name,n])=><div key={name}><small>{name}</small><strong>{n}</strong></div>)}</div>
  {(teacher||admin)&&<details>
   <summary>实验项目库 · {data.templates.length}</summary>
   {data.templates.map(t=><div className="rt-comparison" key={t.id}>
    <div className="rt-row rt-end"><strong>{t.title}</strong>
     {t.official===admin&&t.ownerId===me.userId&&<button onClick={()=>navigate({view:'project',projectId:t.id})}>编辑项目</button>}
    </div>
    <small>{t.official?'官方':'教师自建'} · 第 {t.version} 版 · {t.enabled?'已启用':'已停用'} · 学生奖励 {t.rewardPoints} 积分{t.teacherRewardPoints>0?' · 教师奖励 '+t.teacherRewardPoints+' 积分':''}</small>
    <p className="rt-copy">{t.acceptance}</p>
   </div>)}
  </details>}
  {teacher&&data.assignments.length>0&&<details>
   <summary>已发布的安排 · {data.assignments.length}</summary>
   {data.assignments.map(a=><div key={a.id} className="rt-comparison">
    <strong>{a.title}</strong>
    <small>{a.wholeClass?'全班':'指定学生'} · {displayTime(a.dueAt)} 截止 · 发布人 {a.teacherId}</small>
    {course.phase!=='已结束'&&a.teacherId===me.userId&&<ExperimentExtension assignment={a} sync={sync}/>}
   </div>)}
  </details>}
  <div className="rt-results">{data.items.map(r=>{
   const a=assignments.get(r.assignmentId);
   return <div className="rt-item" key={r.id}>
    <div><strong>{a?.title??'课程实验'}</strong><small>{displayTime(a?.dueAt)} 截止</small></div>
    <div>{teacher||admin?r.studentName:'第 '+(r.submissionVersion||1)+' 轮'}
     <small>{teacher||admin?r.studentId:r.submissionVersion?'已提交':'尚未提交'}{r.unanswered?' · '+r.unanswered+' 条待回复':''}</small></div>
    <div><Status status={r.status}/></div>
    <button onClick={()=>navigate({view:'run',runId:r.id,page:data.page})}>查看实验</button>
   </div>;
  })}</div>
  {!data.items.length&&<div className="rt-empty"><FlaskConical/><h3>暂无实验记录</h3>
   {teacher&&<p>选择项目并安排给学生后，可在此查看进度和验收成果。</p>}</div>}
  <Pagination data={data} change={page=>navigate({view:'index',page})}/>
 </section>;
}

function draft(run:ExperimentRun,label:string,questionId?:string):Target{
 return {key:JSON.stringify(['exp',run.courseId,run.id,label,questionId??run.submissionVersion]),
  courseId:run.courseId,label:label+' · '+run.assignment.title,experiment:{view:'run',runId:run.id}};
}
function Discussion({run,sync,questionId}:Pick<Detail,'run'|'sync'>&{questionId?:string}){
 const label=questionId?'教师答复':'实验问题',target=draft(run,label,questionId??'ask');
 const row=sync.rows[target.key],value=row?.fields[label]??'';
 const disabled=!!row?.attempt||sync.busy||!!sync.storageError;
 const step={runId:run.id,expectedRevision:run.revision};
 return <form onSubmit={e=>{
  e.preventDefault();
  if(!value.trim()||disabled)return;
  void sync.send(target,{[label]:value},questionId?
   {kind:'expAnswer',courseId:run.courseId,body:{...step,questionId,answer:value}}:
   {kind:'expAsk',courseId:run.courseId,body:{...step,questionId:crypto.randomUUID(),question:value}});
 }}>
  <label>{label}<textarea maxLength={2000} required value={value} onChange={e=>sync.edit(target,{[label]:e.target.value})}/></label>
  <button disabled={disabled||!value.trim()}>{questionId?'发送答复':'提交提问'}</button>
 </form>;
}

function Decision({me,run,sync,revalidate}:Detail){
 const admin=me.role==='管理端',target=draft(run,admin?'平台终验':'教师初验');
 const row=sync.rows[target.key],f=row?.fields??{结论:'通过',意见:''};
 const passed=f.结论==='通过',locked=sync.busy||!!sync.storageError||!!row?.attempt;
 const current=run.submissions.find(s=>s.version===run.submissionVersion);
 const edit=(意见:string)=>sync.edit(target,{...f,意见});
 return <section className="rt-entry">
  <h3>{admin?'平台终验':'教师初验'} · 第 {run.submissionVersion} 版</h3>
  {!admin&&current&&(current.result.trim()?
   <ExperimentAI key={run.revision} me={me} run={run} submission={current} feedback={f.意见} disabled={locked}
    adopt={edit} revalidate={revalidate}/>:<p>本轮没有成果正文，请人工核对佐证材料和附件。</p>)}
  <form onSubmit={e=>{
   e.preventDefault();
   if(locked||!f.意见.trim()||f.意见.length>2000)return;
   void sync.send(target,f,{courseId:run.courseId,kind:admin?'expFinalize':'expReview',
    body:{runId:run.id,expectedRevision:run.revision,submissionVersion:run.submissionVersion,passed,feedback:f.意见.trim()}});
  }}>
   <label>{admin?'终验结论':'验收结论'}<select aria-label={admin?'终验结论':'验收结论'} value={f.结论} onChange={e=>sync.edit(target,{...f,结论:e.target.value})}>
    <option>通过</option><option>需补充</option>
   </select></label>
   <label>{admin?'终验意见':'验收意见'}<textarea maxLength={2000} required value={f.意见} onChange={e=>edit(e.target.value)}/></label>
   <button className="rt-primary" disabled={locked||!f.意见.trim()}>{passed?admin?'终验通过':'初验通过并提交终验':'退回修改'}</button>
  </form>
 </section>;
}

export function ExperimentDetails(props:Detail&{back:()=>void}){
 const {me,run,sync,back,revalidate}=props,a=run.assignment;
 const student=me.role==='学生端',teacher=me.role==='教师端';
 const start=draft(run,'开始实验'),writing=student&&['进行中','需补充'].includes(run.status);
 const overdue=Date.parse(a.dueAt)<=Date.now(),active=props.course.phase==='进行中';
 const canAsk=student&&run.status!=='已验收';
 const ownerOnly=a.official&&!!(a.rewardPoints||a.teacherRewardPoints)&&a.teacherId!==me.userId;
 return <>
  <button className="rt-back" onClick={back}><ArrowLeft/>返回课程实验</button>
  <section className="rt-panel">
   <div className="rt-row rt-end"><h2>{a.title}</h2><Status status={run.status}/></div>
   <p>{run.studentName} · {run.studentId}　{displayTime(a.dueAt)} 截止{a.rewardPoints?' · 学生奖励 '+a.rewardPoints+' 积分':''}</p>
   <h3>验收标准</h3><p className="rt-copy">{a.acceptance}</p>
   <details open={student&&run.status==='待开始'}><summary>实验指导与参考资料</summary>
    <p className="rt-copy">{a.guide}</p>{a.references&&<p className="rt-copy">{a.references}</p>}
   </details>
   {student&&run.status==='待开始'&&<button className="rt-primary" disabled={!active||!!sync.rows[start.key]?.attempt||sync.busy||!!sync.storageError||overdue}
    onClick={()=>void sync.send(start,{实验:a.title},{kind:'expStart',courseId:run.courseId,body:{runId:run.id,expectedRevision:run.revision}})}>开始实验</button>}
   <ExperimentHistory run={run} me={me} revalidate={revalidate}/>
   {teacher&&run.status==='待验收'&&ownerOnly&&<p>此官方实验带有奖励，由发布教师负责初验。</p>}
   {(teacher&&run.status==='待验收'&&!ownerOnly||me.role==='管理端'&&run.status==='待平台终验')&&<Decision {...props}/>}
   {overdue&&student&&(writing||run.status==='待开始')&&<p role="alert">已过截止时间，请联系教师延期。</p>}
   {student&&!active&&(writing||run.status==='待开始')&&<p>课程进行期间可以开始和提交实验。</p>}
   {writing&&active&&<ExperimentSubmission run={run} sync={sync} target={draft(run,'提交成果')} overdue={overdue}/>}
   {run.rewards.map(r=><div className="rt-feedback" key={r.id}>{r.recipientId===me.userId?'我的奖励':r.recipientId===run.studentId?'学生奖励':'教师奖励'} · {r.points} 积分 · {r.status} {r.creditedAt&&displayTime(r.creditedAt)}</div>)}
   {(run.questions.length>0||canAsk)&&<section className="rt-entry"><h3>实验答疑</h3>
    {run.questions.map(q=><div className="rt-comparison" key={q.id}><small>{displayTime(q.askedAt)} 提问</small>
     <p className="rt-copy">{q.question}</p>
     {q.answer?<div className="rt-feedback"><p className="rt-copy">{q.answer}</p><small>{displayTime(q.answeredAt)} 答复 · {q.answeredBy}</small></div>:
      teacher?<Discussion run={run} sync={sync} questionId={q.id}/>:<small>等待教师答复</small>}
    </div>)}
    {canAsk&&<Discussion run={run} sync={sync}/>}
   </section>}
  </section>
 </>;
}
