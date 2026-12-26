import {useState} from 'react';
import {ChevronLeft} from 'lucide-react';
import {experimentInputs} from '../../shared/experiment-api';
import type {ExperimentAssignment,Experiments,ExperimentTemplate} from '../../shared/experiment-api';
import type {Me,TeachingCourse} from '../../shared/teaching-api';
import {courseLabel,displayTime} from './Forms';
import type {Fields,Sync,Target} from './use-journal';

type Props={
 me:Me;course:TeachingCourse;data:Experiments;sync:Sync;back:()=>void;
 view:'project'|'plan';projectId?:string;
};

// Reject normalized dates, including a missing hour at a daylight-saving transition.
function futureDeadline(value:string){
 const date=new Date(value);
 if(!(date.getTime()>Date.now())||date.getUTCFullYear()>9999)return;
 const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);
 if(local.toISOString().slice(0,16)!==value)return;
 return date.toISOString();
}

function useDraft(sync:Sync,target:Target,initial:Fields){
 const [warning,warn]=useState('');
 const row=sync.rows[target.key],fields=row?.fields??initial;
 function edit(patch:Fields){
  warn('');
  sync.edit(target,{...fields,...patch});
 }
 return {fields,edit,warning,warn,busy:sync.busy||!!row?.attempt||!!sync.storageError};
}

export function ExperimentPlan({me,course,data,sync,back,view,projectId}:Props){
 const official=me.role==='管理端';
 const title=view==='plan'?'安排实验':(projectId?'编辑':'新建')+(official?'官方项目':'实验项目');
 const target:Target={
  key:JSON.stringify(['experiment',course.id,view,projectId]),courseId:course.id,
  label:title+' · '+course.className,experiment:{view,projectId},
 };
 const project=data.templates.find(t=>t.id===projectId);
 return <section className="rt-panel">
  <button type="button" className="rt-back" onClick={back}><ChevronLeft/>{official?'返回实验终验':'返回课程实验'}</button>
  <div className="rt-row rt-end"><h2>{title}</h2><small>{courseLabel(course)}</small></div>
  {data.courseId!==course.id?<p role="alert">实验数据与当前教学班不一致，请刷新后重试。</p>:
   me.role==='学生端'||official&&view!=='project'?<p role="alert">当前身份无法执行此操作。</p>:
   view==='plan'&&course.phase==='已结束'?<p role="alert">本班已结课，不能再发布实验。</p>:
   view==='plan'?<Arrangement key={target.key} target={target} course={course} data={data} sync={sync} project={project}/>:
   projectId&&(!project||project.ownerId!==me.userId||project.official!==official)?<p role="alert">当前项目不可编辑，请返回项目列表。</p>:
   <Project key={target.key} target={target} sync={sync} project={project} official={official}/>}
 </section>;
}

type FormProps={target:Target;sync:Sync;project?:ExperimentTemplate};
function Project({target,sync,project,official}:FormProps & {official:boolean}){
 const version=project?.version??0;
 const {fields:f,edit,warning,warn,busy}=useDraft(sync,target,{
  项目版本:String(version),项目名称:project?.title??'',实验指导:project?.guide??'',
  参考资料:project?.references??'',验收标准:project?.acceptance??'',启用项目:project?.enabled===false?'否':'是',
  学生奖励:String(project?.rewardPoints??0),教师奖励:official?String(project?.teacherRewardPoints??0):'',
 });
 const stale=String(version)!==f.项目版本;
 function save(){
  if(stale||busy)return;
  if(!f.项目名称.trim()||!f.实验指导.trim()||!f.验收标准.trim())return warn('请填写项目名称、实验指导和验收标准。');
  const result=experimentInputs.expTemplate.safeParse({
   templateId:project?.id??crypto.randomUUID(),expectedRevision:version,
   title:f.项目名称,guide:f.实验指导,references:f.参考资料,acceptance:f.验收标准,enabled:f.启用项目==='是',
   rewardPoints:Number(f.学生奖励),teacherRewardPoints:official?Number(f.教师奖励):0,
  });
  if(!result.success)return warn('请检查项目内容、文本长度及奖励积分。');
  void sync.send(target,f,{kind:'expTemplate',courseId:target.courseId,body:result.data});
 }
 return <form onSubmit={e=>{e.preventDefault();save()}}>
  <label>项目名称<input required maxLength={200} value={f.项目名称} onChange={e=>edit({项目名称:e.target.value})}/></label>
  <label>实验指导<textarea required maxLength={8000} rows={5} value={f.实验指导}
   placeholder="列出操作步骤和需要记录的实验结果" onChange={e=>edit({实验指导:e.target.value})}/></label>
  <div className="rt-pair">
   <label>参考资料（可选）<textarea aria-label="参考资料" maxLength={4000} value={f.参考资料}
    placeholder="提供数据来源、阅读材料或样例" onChange={e=>edit({参考资料:e.target.value})}/></label>
   <label>验收标准<textarea required maxLength={4000} value={f.验收标准}
    placeholder="逐项说明需要提交的证据和核验方法" onChange={e=>edit({验收标准:e.target.value})}/></label>
  </div>
  <div className="rt-pair">
   <label>每位学生奖励（积分）<input aria-label="学生奖励" type="number" min={0} max={1000000} step={1} required
    value={f.学生奖励} onChange={e=>edit({学生奖励:e.target.value})}/></label>
   {official&&<label>教师奖励（积分）<input aria-label="教师奖励" type="number" min={0} max={1000000} step={1} required
    value={f.教师奖励} onChange={e=>edit({教师奖励:e.target.value})}/></label>}
  </div>
  {stale&&project&&<div role="alert">
   <p>项目已更新。请对照最新内容，确认是否继续使用当前草稿。</p>
   <details><summary>查看最新项目</summary><ProjectInfo project={project}/></details>
   <button type="button" onClick={()=>edit({项目版本:String(version)})}>已核对，保留当前草稿</button>
  </div>}
  {warning&&<p role="alert">{warning}</p>}
  <div className="rt-row rt-end">
   <label className="rt-choice"><input type="checkbox" checked={f.启用项目==='是'}
    onChange={e=>edit({启用项目:e.target.checked?'是':'否'})}/>启用项目</label>
   <button className="rt-primary" disabled={busy||stale}>保存实验项目</button>
  </div>
 </form>;
}

function ProjectInfo({project}:{project:ExperimentTemplate}){
 return <>
  <strong>{project.title} · 第 {project.version} 版</strong>
  <p className="rt-copy">验收标准　{project.acceptance}</p>
  <details><summary>实验指导和参考资料</summary>
   <p className="rt-copy">{project.guide}</p>
   {project.references&&<p className="rt-copy">参考资料　{project.references}</p>}
  </details>
  <small>学生奖励 {project.rewardPoints} 积分 / 人{project.official&&' · 教师奖励 '+project.teacherRewardPoints+' 积分'}</small>
 </>;
}

function Arrangement({target,sync,project,data,course}:FormProps & Pick<Props,'data'|'course'>){
 const {fields:f,edit,warning,warn,busy}=useDraft(sync,target,{
  实验项目:project?.id??'',项目版本:String(project?.version??0),名单版本:String(course.rosterVersion),
  参与范围:'全班',截止时间:'',
 });
 const templates=data.templates.filter(t=>t.enabled);
 const selected=templates.find(t=>t.id===f.实验项目);
 const changedProject=!!selected&&String(selected.version)!==f.项目版本;
 const wholeClass=f.参与范围==='全班';
 const participants=data.students.filter(s=>wholeClass||f['学生 '+s.id]==='1');
 const chosen=Object.keys(f).filter(key=>key.startsWith('学生 ')&&f[key]==='1');
 const changedRoster=String(course.rosterVersion)!==f.名单版本||!wholeClass&&participants.length!==chosen.length;
 const blocked=busy||!selected||changedProject||changedRoster||!participants.length||!wholeClass&&participants.length>1000;
 function confirmRoster(){
  const active=new Set(data.students.map(s=>'学生 '+s.id));
  const cleared=Object.fromEntries(chosen.filter(key=>!active.has(key)).map(key=>[key,'']));
  edit({...cleared,名单版本:String(course.rosterVersion)});
 }
 function assign(){
  if(blocked||!selected)return;
  const dueAt=futureDeadline(f.截止时间);
  if(!dueAt)return warn('请选择晚于当前时间的有效截止时间。');
  const result=experimentInputs.expAssign.safeParse({
   assignmentId:crypto.randomUUID(),templateId:selected.id,templateVersion:selected.version,
   rosterVersion:course.rosterVersion,dueAt,...(wholeClass?{wholeClass:true}:{studentIds:participants.map(s=>s.id)}),
  });
  if(!result.success)return warn('请核对实验项目、截止时间和参与名单。');
  void sync.send(target,f,{kind:'expAssign',courseId:course.id,body:result.data});
 }
 return <form onSubmit={e=>{e.preventDefault();assign()}}>
  <div className="rt-pair">
   <label>实验项目<select aria-label="实验项目" required value={f.实验项目} onChange={e=>{
    const choice=templates.find(t=>t.id===e.target.value);
    edit({实验项目:e.target.value,项目版本:String(choice?.version??0)});
   }}>
    <option value="">请选择实验项目</option>
    {f.实验项目&&!selected&&<option disabled value={f.实验项目}>原项目已不可用，请重新选择</option>}
    {templates.map(t=><option key={t.id} value={t.id}>{t.title} · {t.official?'官方':'课程'} · 第 {t.version} 版</option>)}
   </select></label>
   <label>截止时间（本地时间）<input type="datetime-local" aria-label="截止时间" required value={f.截止时间}
    onChange={e=>edit({截止时间:e.target.value})}/></label>
  </div>
  {!templates.length&&<p>暂无可用项目，请先新建或启用实验项目。</p>}
  {selected&&<div className="rt-feedback"><ProjectInfo project={selected}/></div>}
  {selected&&changedProject&&<div role="alert">项目已更新，请先核对上方最新内容。
   <button type="button" onClick={()=>edit({项目版本:String(selected.version)})}>使用最新版本</button>
  </div>}
  <fieldset>
   <legend>参与学生</legend>
   <div className="rt-row">
    {['全班','指定学生'].map(scope=><label key={scope} className="rt-choice">
     <input type="radio" name="参与范围" checked={scope===f.参与范围}
      onChange={()=>edit({参与范围:scope,...(scope==='全班'?Object.fromEntries(chosen.map(key=>[key,''])):{})})}/>{scope}
    </label>)}
   </div>
   {!data.students.length?<p>当前班级暂无可安排实验的学生。</p>:!wholeClass&&
    <div className="rt-row rt-article">{data.students.map(s=><label className="rt-choice" key={s.id}>
     <input type="checkbox" checked={f['学生 '+s.id]==='1'}
      onChange={e=>edit({['学生 '+s.id]:e.target.checked?'1':''})}/>{s.name} · {s.id}
    </label>)}</div>}
   {!wholeClass&&participants.length>1000&&<p role="alert">一次最多指定 1000 名学生。</p>}
   {changedRoster&&<div role="alert">教学班名单已更新，请核对参与学生。
    <button type="button" onClick={confirmRoster}>已核对新名单</button>
   </div>}
  </fieldset>
  {warning&&<p role="alert">{warning}</p>}
  <div className="rt-row rt-end">
   <strong>{course.className} · 共 {participants.length} 人</strong>
   <button className="rt-primary" disabled={blocked}>发布实验</button>
  </div>
 </form>;
}

export function ExperimentExtension({assignment,sync}:{assignment:ExperimentAssignment;sync:Sync}){
 const {id,courseId,revision,dueAt}=assignment;
 const target:Target={
  key:JSON.stringify(['experiment-extend',courseId,id]),courseId,label:'实验延期 · '+assignment.title,
  experiment:{view:'index',assignmentId:id},
 };
 const {fields:f,edit,warning,warn,busy}=useDraft(sync,target,{安排版本:String(revision),新截止时间:''});
 const stale=f.安排版本!==String(revision);
 function extend(){
  if(busy||stale)return;
  const next=futureDeadline(f.新截止时间);
  if(!next||Date.parse(next)<=Date.parse(dueAt))return warn('新截止时间应晚于当前时间和原截止时间。');
  void sync.send(target,f,{kind:'expExtend',courseId,body:{assignmentId:id,expectedRevision:revision,dueAt:next}});
 }
 return <details>
  <summary>延长实验截止时间</summary>
  <p>当前截止时间　{displayTime(dueAt)}</p>
  <form className="rt-row" onSubmit={e=>{e.preventDefault();extend()}}>
   <label>新截止时间（本地时间）<input type="datetime-local" aria-label="新截止时间" required value={f.新截止时间}
    onChange={e=>edit({新截止时间:e.target.value})}/></label>
   <button disabled={busy||stale}>确认延期</button>
  </form>
  {stale&&<div role="alert">安排已更新，请核对当前截止时间。
   <button type="button" onClick={()=>edit({安排版本:String(revision)})}>已核对截止时间</button>
  </div>}
  {warning&&<p role="alert">{warning}</p>}
 </details>;
}
