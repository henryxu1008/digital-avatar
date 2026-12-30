import {useState} from 'react';
import {ArrowUpRight,Check,ChevronRight,Clock3,Inbox,MessageSquareText,Search} from 'lucide-react';
import {
 alertPolicy as policy,riskNames,stageNames,type AlertEvidence,type AlertProgress,type AlertsQuery,
 type TeachingAlert,type TeachingAlerts,type RiskSignal,
} from '../../shared/teaching-alerts';
import type {TeachingCourse} from '../../shared/teaching-api';
import {Effect,inbox,type Route} from './Interventions';
import {Pagination} from './Learning';
import type {Sync,Target} from './use-journal';
import './alerts.css';

type Props={
 data:TeachingAlerts;course:TeachingCourse;query:AlertsQuery;change:(query:AlertsQuery)=>void;sync:Sync;online:boolean;
 intervene:(route:Route)=>void;work:(id:number)=>void;experiment:(id:string)=>void;study:(id:string)=>void;
};
type Format=(iso:string)=>string;
type Links=Pick<Props,'intervene'|'work'|'experiment'>;
const stageOrder=['pending','followUp','tracking','watching','review','closed'] as const;
const actions={intervene:'发起干预',watch:'先观察',review:'完成复盘'};
const guidance={
 overdue:'确认学生是否遇到提交困难，必要时在作业详情中延长截止时间。',
 inactive:'先了解近期未参与学习的原因，再约定一项可以完成的学习任务。',
 repeat:'安排对应资料和同版复测，核对学生是否掌握这一知识点。',
 retest:'查看上次复测与学生反馈，换一种讲解方式再跟进。',
 returns:'核对退回意见，和学生逐项确认下一次提交要补充的证据。',
};

function stage(row:TeachingAlert){
 return <span className={'rt-status rt-alert-'+row.stage}>{stageNames[row.stage]}</span>;
}
function describe(s:RiskSignal,when:Format){
 switch(s.kind){
  case 'overdue':return s.count+' 份逾期未交，最早到期的是《'+s.title+'》，截止于 '+when(s.at);
  case 'inactive':return '上次学习在 '+when(s.at)+'，此后已跨过至少 '+policy.inactiveDays+' 个自然日';
  case 'repeat':case 'retest':return s.count+' 道题涉及此问题，最近一次在 '+when(s.at)+' · '+s.quiz.point+
   '（'+s.quiz.id+'，第 '+s.quiz.version+' 版）';
  case 'returns':return '《'+s.title+'》累计退回 '+s.count+' 次，第 '+s.round+' 版于 '+when(s.at)+' 退回';
 }
}
function Rules({data}:{data:TeachingAlerts}){
 return <details className="rt-alert-rules">
  <summary>如何识别风险</summary>
  <ul>
   <li>逾期未交达 {policy.lateCount} 份，或一份作业逾期达 {policy.lateDays} 个自然日。延期后按最新截止时间判断。</li>
   <li>近 {policy.practiceDays} 个自然日，同一有效题目版本最近两次均答错。</li>
   <li>有过学习记录，最近一次学习距今至少 {policy.inactiveDays} 个自然日。收件和教师操作不算学习。</li>
   <li>同版前测答错，最近一次作答为指定复测且仍答错。此题不重复计入连续答错。</li>
   <li>同一实验累计退回至少 {policy.returns} 次，且仍需补充。重新提交后重新评估。</li>
  </ul>
  <small>按学校时区 {data.timeZone} 计算 · 规则第 {data.policyVersion} 版。每名学生只列一次，风险可同时出现。处置记录仅任课教师可见。</small>
 </details>;
}

function Outcomes({data:{effect,studentId}}:{data:TeachingAlerts}){
 if(!effect.sent)return null;
 return <details className="rt-alert-outcomes">
  <summary>{studentId?'个人':'全班'}预警干预效果 · 已反馈 {effect.feedbackCount} / {effect.sent} 份
   {effect.comparable>0&&<> · 由错转对 {effect.improved} / {effect.comparable} 份</>}</summary>
  <small>仅累计预警关联任务，每次跟进单独计一份。{!studentId&&'列表筛选不影响全班汇总。'}</small>
  <Effect effect={effect}/>
 </details>;
}

function AlertList({data,query,change,online,when}:Pick<Props,'data'|'query'|'change'|'online'>&{when:Format}){
 const [search,setSearch]=useState(query.search??'');
 const filter=(next:Partial<AlertsQuery>)=>change({...query,search:search.trim(),...next,page:1});
 return <>
  <div className="rt-alert-counts">
   <div><small>当前风险人数</small><strong>{data.active}</strong> / {data.population} 人</div>
   <div><small>待干预、跟进或复盘</small><strong>{data.actionable}</strong> 人</div>
   <div><small>干预进行中</small><strong>{data.tracking}</strong> 人</div>
  </div>
  <Outcomes data={data}/>
  <form className="rt-alert-filters" onSubmit={e=>{e.preventDefault();filter({})}}>
   <label>查找学生<input type="search" maxLength={128} placeholder="姓名或学号" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   <label>风险类型<select aria-label="风险类型" value={query.rule??''} disabled={!online} onChange={e=>filter({rule:e.target.value as AlertsQuery['rule']||undefined})}>
    <option value="">全部风险类型</option>{Object.entries(riskNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </select></label>
   <label>处置阶段<select aria-label="处置阶段" value={query.stage??''} disabled={!online} onChange={e=>filter({stage:e.target.value as AlertsQuery['stage']||undefined})}>
    <option value="">全部阶段</option>{stageOrder.map(k=><option key={k} value={k}>{stageNames[k]}</option>)}
   </select></label>
   <div className="rt-row"><button disabled={!online}><Search/>查询</button>
    {(query.search||query.rule||query.stage)&&<button type="button" disabled={!online} onClick={()=>{setSearch('');change({page:1})}}>重置</button>}
   </div>
  </form>
  <div className="rt-results">
   <small>共 {data.total} 人 · 优先展示需要跟进和干预的学生</small>
   {data.items.map(row=><button key={row.studentId} className="rt-item rt-alert-person" disabled={!online}
    onClick={()=>change({...query,studentId:row.studentId,page:1})}>
    <span><strong>{row.studentName}</strong><small>{row.studentId}</small></span>
    <span>{row.evidence.signals.map(s=>riskNames[s.kind]).join(' · ')||'当前无风险信号'}
     <small>{row.evidence.lastActivityAt?'最近学习 '+when(row.evidence.lastActivityAt):'暂无学习记录'}</small>
    </span>
    <span>{stage(row)}{row.watchUntil&&<small>{row.watchUntil} 重新评估</small>}</span>
    <ChevronRight/>
   </button>)}
   {!data.total&&<p className="rt-empty">{query.search||query.rule||query.stage?'没有符合筛选条件的记录。':'本班暂无预警或处置记录。'}</p>}
  </div>
  <Pagination data={data} change={page=>change({...query,page})}/>
 </>;
}

function Signal({signal:s,when,links}:{signal:RiskSignal;when:Format;links?:Links}){
 return <div className="rt-alert-signal">
  <div><strong>{riskNames[s.kind]}</strong><div>{describe(s,when)}</div>
   {links&&<small>{guidance[s.kind]}</small>}</div>
  {links&&(s.kind==='overdue'?<button onClick={()=>links.work(s.workId)}>查看作业<ArrowUpRight/></button>:
   s.kind==='returns'?<button onClick={()=>links.experiment(s.runId)}>查看实验<ArrowUpRight/></button>:
   s.kind==='retest'?<button onClick={()=>links.intervene({view:'detail',itemId:s.itemId,from:inbox})}>查看复测<ArrowUpRight/></button>:null)}
 </div>;
}

function Progress({item,when,open}:{item:AlertProgress;when:Format;open:()=>void}){
 const steps=[['发送',item.sentAt],['收件',item.receivedAt],['学习',item.learnedAt],
  ...item.hasQuiz?[['复测',item.retestedAt]]:[],['反馈',item.feedbackAt]];
 return <div className="rt-alert-progress">
  <ol>{steps.map(([name,time])=><li key={name} className={time?'done':''}>
   <div>{time?<Check/>:<Clock3/>}{time?'已':'待'}{name}</div><small>{time?when(time):'—'}</small>
  </li>)}</ol>
  <div className="rt-row rt-end">
   <span>{item.hasQuiz?<>{item.baselineCorrect===undefined?'无同版前测':item.baselineCorrect?'前测正确':'前测错误'}
    {' · '}{item.retestCorrect===undefined?'等待指定复测':item.retestCorrect?'复测正确':'复测错误'}
    {item.baselineCorrect===false&&item.retestCorrect&&<strong className="rt-alert-improved">由错转对</strong>}</>:'未指定复测'}</span>
   <button onClick={open}><MessageSquareText/>{item.feedbackAt?'查看学习反馈':'查看干预详情'}</button>
  </div>
 </div>;
}

function Decide({row,course,sync,online,intervene}:Pick<Props,'course'|'sync'|'online'|'intervene'>&{row:TeachingAlert}){
 const review=row.stage==='review',watching=row.stage==='watching';
 const action=review?'review':'watch';
 const target:Target={
  key:JSON.stringify(['alert',course.id,row.studentId,row.alertVersion,action]),courseId:course.id,alertStudent:row.studentId,
  label:(review?'复盘':'观察')+' · '+row.studentName,
 };
 const draft=sync.rows[target.key];
 const [writing,setWriting]=useState(false);
 const note=draft?.fields.处置说明??'';
 const locked=!online||sync.busy||!!draft?.attempt||!!sync.storageError;
 function send(){
  if(locked||!note.trim())return;
  void sync.send(target,{处置说明:note},{kind:'alertDecision',courseId:course.id,body:{
   decisionId:crypto.randomUUID(),studentId:row.studentId,rosterVersion:course.rosterVersion,
   expectedRevision:row.revision,alertVersion:row.alertVersion,action,note:note.trim(),
  }});
 }
 function start(){
  const signal=row.evidence.signals.find(s=>s.kind==='retest'||s.kind==='repeat');
  const quiz=signal?.quiz;
  intervene({view:'compose',student:row.studentId,parentId:row.progress?.itemId,
   focus:quiz?{point:quiz.point,material:quiz.material}:undefined,
   alert:{version:row.alertVersion,quiz:quiz?{id:quiz.id,version:quiz.version}:undefined}});
 }
 if(course.phase!=='进行中'||row.stage==='clear'||row.stage==='closed')return null;
 if(row.stage==='tracking')return <p>学生反馈后可继续跟进。新的学习记录会更新上方风险依据。</p>;
 return <div className="rt-alert-action">
  {watching&&<p>观察至 {row.watchUntil}。出现新的风险依据时将提前重新评估。</p>}
  {!review&&<div className="rt-row">
   <button className="rt-primary" disabled={locked} onClick={start}><Inbox/>{row.progress?'发起跟进':'发起干预'}</button>
   {!watching&&!writing&&!draft&&<button disabled={locked} onClick={()=>setWriting(true)}><Clock3/>先观察</button>}
  </div>}
  {(review||!watching&&(writing||draft))&&<form onSubmit={e=>{e.preventDefault();send()}}>
   <label>{review?'复盘说明':'观察原因'}
    <textarea aria-label={review?'复盘说明':'观察原因'} maxLength={500} required disabled={!!draft?.attempt}
     value={note} onChange={e=>sync.edit(target,{处置说明:e.target.value})}
     placeholder={review?'记录哪些现象已消失、后续还需关注什么':'记录暂缓干预的原因和准备核对的情况'}/>
   </label>
   <div className="rt-row rt-end">
    <small>{review?'复盘后保留历史，风险再次出现会重新提示。':'观察 '+policy.watchDays+' 个自然日，期限内可随时发起干预。'}仅任课教师可见。</small>
    <button className="rt-primary" disabled={locked||!note.trim()}>{review?'确认复盘':'确认观察'}</button>
   </div>
  </form>}
 </div>;
}

function Snapshot({evidence,when}:{evidence:AlertEvidence;when:Format}){
 return <details><summary>当时依据 · {evidence.signals.map(s=>riskNames[s.kind]).join('、')||'无风险信号'}</summary>
  <small>规则第 {evidence.policyVersion} 版 · {evidence.lastActivityAt?'最近学习 '+when(evidence.lastActivityAt):'暂无学习记录'}</small>
  {evidence.signals.map(s=><Signal key={s.kind} signal={s} when={when}/>)}
 </details>;
}

function Student(props:Props&{when:Format}){
 const {data,change,query,study,intervene,when,online}=props;
 const row=data.items[0];
 const show=(item:AlertProgress)=>intervene({view:'detail',itemId:item.itemId,from:inbox});
 return <>
  <div className="rt-row rt-end">
   <div className="rt-row"><h2>{row.studentName} · {row.studentId}</h2>{stage(row)}</div>
   <button onClick={()=>study(row.studentId)} disabled={!online}>查看个人学情<ArrowUpRight/></button>
  </div>
  <section className="rt-alert-section" aria-label="当前风险">
   <h3>当前风险</h3>
   {!row.evidence.signals.length&&<p>当前无风险信号。请结合学生反馈和实际学习表现判断效果。</p>}
   {row.evidence.signals.map(s=><Signal key={s.kind} signal={s} when={when} links={props}/>)}
  </section>
  {row.progress&&<section className="rt-alert-section" aria-label="最近干预">
   <h3>最近干预 · {row.progress.teacherName}</h3>
   <Progress item={row.progress} when={when} open={()=>show(row.progress!)}/>
   <small>仅比较发送时的同版前测与该次指定复测，后续自主练习不改变这组结果。</small>
  </section>}
  <Decide {...props} row={row} key={row.alertVersion}/>
  <section className="rt-alert-section" aria-label="处置记录">
   <h3>处置记录 · {data.total} 次</h3>
   <Outcomes data={data}/>
   {!data.total&&<p>还没有教师处置记录。</p>}
   <ol className="rt-alert-history">{data.history.map(h=><li key={h.id}>
    <div className="rt-row rt-end">
     <strong>{actions[h.action]} · {h.teacherName}</strong><small>{when(h.createdAt)}</small>
    </div>
    {h.note&&<p className="rt-copy">{h.note}</p>}
    {h.watchUntil&&<small>计划于 {h.watchUntil} 重新评估</small>}
    <Snapshot evidence={h.evidence} when={when}/>
    {h.progress&&h.progress.itemId!==row.progress?.itemId&&<Progress item={h.progress} when={when} open={()=>show(h.progress!)}/>}
   </li>)}</ol>
   <Pagination data={data} change={page=>change({...query,page})}/>
  </section>
 </>;
}

export function AlertsPage(props:Props){
 const {data,query,change,online,course}=props;
 const format=new Intl.DateTimeFormat('zh-CN',{timeZone:data.timeZone,dateStyle:'short',timeStyle:'short',hour12:false});
 const when=(iso:string)=>format.format(new Date(iso));
 return <section className="rt-panel rt-alerts">
  <div className="rt-row rt-end">
   {data.studentId?<button className="rt-back" onClick={()=>change({...query,studentId:undefined,page:1})}>返回预警列表</button>:<h2>学情预警</h2>}
   <small>截至 {when(data.asOf)} · {data.timeZone}</small>
  </div>
  {!online&&<p role="alert">连接中断，当前显示上次确认的数据。恢复连接后再提交处置。</p>}
  {course.phase!=='进行中'&&<p>本课程{course.phase}，仅可查阅记录。</p>}
  {data.studentId?<Student {...props} when={when}/>:<AlertList {...props} when={when}/>}
  <Rules data={data}/>
 </section>;
}
