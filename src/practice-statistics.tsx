import {activityPartial} from './activity-records.ts';
import {useMemo,useState} from 'react';
import {BarChart3,BookOpen,ClipboardCheck,Layers3,Search,ShieldCheck,Users} from 'lucide-react';
import type {Classroom,Course,Store,User} from './identity';
import type {ExperimentAssignment,ExperimentRun} from './experiments';
import {buildPracticeGroups,countPractice} from './practice-statistics-data';
import {translate} from './i18n';
import {directoryState} from './directory-state';
import {useRead} from './artifact-reader';
import {readPracticePage,practicePageSize as size,type View} from './practice-statistics-query';
import './practice-statistics.css';

type Props={store:Store;user:User;courses:Course[];classes:Classroom[];assignments:ExperimentAssignment[];runs:ExperimentRun[];canReview:boolean;selfReviewCount:number;reviewQueue:React.ReactNode;onOpenRun:(id:string)=>void;onFinalize:(id:string)=>void};
const statuses=['待开始','进行中','待验收','待平台终验','需补充','已验收'] as const;
export function PracticeStatistics({store,user,courses,classes,assignments,runs,canReview,selfReviewCount,reviewQueue,onOpenRun,onFinalize}:Props){
 const [view,setView]=useState<View>('overview'),[year,setYear]=useState(''),[groupKey,setGroupKey]=useState(''),[query,setQuery]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(0);
 const [classPage,setClassPage]=useState(0),[openClasses,setOpenClasses]=useState(false);
 const partial=directoryState(store)?.partial||activityPartial(store,'experimentRuns');
 const request=useRead(useMemo(()=>partial?(signal:AbortSignal)=>readPracticePage(store,user,{view,year,groupKey,query,status,page,classPage},signal):undefined,[partial,store,user.id,view,year,groupKey,query,status,page,classPage]));
 const data=request.data;
 const groups=useMemo(()=>partial?[]:buildPracticeGroups(courses,classes,assignments,runs,!!store.school),[partial,courses,classes,assignments,runs,store.school]);
 const years=data?.years??[...new Set(groups.filter(g=>g.key!=='__independent').map(g=>g.year))].sort((a,b)=>b.localeCompare(a));
 const yearGroups=groups.filter(g=>!year||g.key!=='__independent'&&(g.year||'__unknown')===year);
 const selected=yearGroups.find(g=>g.key===groupKey);
 const visibleGroups=selected?[selected]:yearGroups;
 const records=visibleGroups.flatMap(g=>g.records),jobs=partial?(data?.assignments??assignments):visibleGroups.flatMap(g=>g.assignments);
 const totals=data?.totals??countPractice(jobs,records);
 const q=query.trim().toLocaleLowerCase();
 const userName=data?.userName??((id:string)=>store.users.find(u=>u.id===id)?.name||id);
 const matches=(...values:(string|undefined)[])=>values.some(v=>v?.toLocaleLowerCase().includes(q));
 const groupFor=(id:number|undefined)=>id===undefined?groups.find(g=>g.key==='__independent'):groups.find(g=>g.classes.some(c=>c.course.id===id));
 const title=(id:number|undefined)=>data?.titles.get(id)??groupFor(id)?.name;
 const className=data?.className??((id:number|undefined)=>{if(id===undefined)return '—';const c=courses.find(c=>c.id===id);return classes.find(x=>x.id===c?.classId)?.name||c?.classId||'—'});
 const matchingGroups=visibleGroups.filter(g=>!q||matches(g.name,g.year,...g.classes.map(c=>c.classroom?.name||c.course.classId),...g.assignments.flatMap(a=>[a.title,userName(a.teacherId)]),...g.records.flatMap(r=>[userName(r.studentId),r.studentId])));
 const matchingRecords=records.filter(r=>{const assignment=jobs.find(a=>a.id===r.assignmentId);return(!status||r.status===status)&&(!q||matches(userName(r.studentId),r.studentId,assignment?.title,userName(assignment?.teacherId||''),groupFor(r.courseId)?.name,className(r.courseId))) });
 const reviewRuns=runs.filter(r=>r.status==='待平台终验');
 const resetPage=()=>{setPage(0);setClassPage(0)};
 const changeView=(next:View)=>{setView(next);setQuery('');setStatus('');resetPage()};
 const drill=(key:string)=>{setGroupKey(key);changeView('details')};
 const filteredGroups=view==='resources'?matchingGroups.filter(g=>g.key!=='__independent'):matchingGroups;
 const scopedCount=data?.count??(view==='details'?matchingRecords.length:view==='reviews'?reviewRuns.length:filteredGroups.length);
 const pageCount=Math.max(1,Math.ceil(scopedCount/size)),safePage=Math.min(page,pageCount-1);
 const choices=data?.groups??yearGroups.map(g=>({...g,courses:g.classes.length}));
 const pageGroups=data?.groups??filteredGroups.slice(safePage*size,(safePage+1)*size).map(g=>({...g,classes:new Set(g.classes.map(c=>c.course.classId)).size}));
 const pageRows=data?.pageRows??(view==='reviews'?reviewRuns:matchingRecords).slice(safePage*size,(safePage+1)*size);
 const breakdown=data?.breakdown??selected?.classes.map(c=>({id:c.course.id,name:c.classroom?.name||c.course.classId,counts:c.counts}))??[];
 const classPages=Math.ceil((data?.selected?.courses??0)/size),classIndex=data?.classPage??0;
 const progress=request.error?<p role="alert">{request.error} <button onClick={request.retry}>重试</button></p>:request.loading?<p role="status">正在读取目录…</p>:null;
 const paging=<div className="practice-paging"><span>{scopedCount} · {safePage+1} / {pageCount}</span>{pageCount>1&&<><button disabled={safePage===0} onClick={()=>setPage(safePage-1)}>上一页</button><button disabled={safePage>=pageCount-1} onClick={()=>setPage(safePage+1)}>下一页</button></>}</div>;
 const empty=<div className="practice-empty"><BookOpen size={22}/><strong>暂无匹配的实训记录</strong><span>调整筛选条件，或由教师安排实验。</span>{(q||status||groupKey||year)&&<button onClick={()=>{setQuery('');setStatus('');setGroupKey('');setYear('');resetPage()}}>清除筛选</button>}</div>;
 return <section className="practice-statistics">
  <div className="practice-heading"><div className="practice-heading-icon"><BarChart3 size={22}/></div><div><h2>实训统计</h2><p>查看课程及独立实验的进展与验收记录。</p></div></div>
  <div className="practice-tabs" role="tablist" aria-label="实训统计视图">
   {([['overview','课程总览'],['details','学生任务'],['resources','覆盖评估'],...(canReview?[['reviews','待终验']]:[])] as [View,string][]).map(([id,label])=><button key={id} role="tab" aria-selected={view===id} className={view===id?'active':''} onClick={()=>changeView(id)}>{translate(label)}{id==='reviews'&&(data?.reviewCount??reviewRuns.length)+selfReviewCount>0&&<span>{(data?.reviewCount??reviewRuns.length)+selfReviewCount}</span>}</button>)}
  </div>
  <p className="practice-view-help">{translate(view==='overview'?'按课程查看实验安排、参与人数和验收进度。':view==='details'?'逐条查看学生任务状态和提交记录，可按状态筛选。':view==='resources'?'对照年度覆盖目标查看各课程参与和验收情况；并发能力需另行压测。':'集中处理教师初验通过的课程成果和师生自主实验申请。')}</p>
  {view==='reviews'?<div className="practice-review">
   <section className="practice-surface practice-review-card"><div className="practice-review-heading"><div className="practice-review-icon"><ClipboardCheck size={19}/></div><div><h3>课程成果终验</h3><p>复核教师初验通过的成果，通过后按规则结算奖励。</p></div><span className="practice-review-count">{data?.reviewCount??reviewRuns.length} 项</span></div>
    {progress??(pageRows.length?<><div className="practice-review-list" tabIndex={0} aria-label="待终验成果">{pageRows.map(r=><div className="practice-review-row" key={r.id}><div><strong>{jobs.find(a=>a.id===r.assignmentId)?.title||'课程实验成果'}</strong><small>{userName(r.studentId)} · {title(r.courseId)||'未关联课程'}</small></div><button className="primary" onClick={()=>onFinalize(r.id)}>开始终验</button></div>)}</div>{paging}</>:<div className="practice-review-empty"><span><ClipboardCheck size={19}/></span><div><strong>当前没有待终验成果</strong><small>教师完成初验后，提交记录会显示在这里。</small></div></div>)}
   </section>{reviewQueue}
  </div>:<>
   <div className="practice-filters">
    <label>学年<select value={year} onChange={e=>{setYear(e.target.value);setGroupKey('');resetPage()}}><option value="">全部学年</option>{years.map(y=><option key={y} value={y||'__unknown'}>{y||'未设置学年'}</option>)}</select></label>
    <label>课程<select value={groupKey} onChange={e=>{setGroupKey(e.target.value);resetPage()}}><option value="">全部课程</option>{choices.map(g=><option key={g.key} value={g.key}>{g.name} · {g.year||translate('未设置学年')} · {g.courses} 个班级</option>)}</select></label>
    <label className="practice-search"><span>搜索</span><span className="practice-search-control"><Search size={16}/><input aria-label="搜索实训记录" placeholder="搜索课程、班级、实验项目或师生" value={query} onChange={e=>{setQuery(e.target.value);resetPage()}}/></span></label>
    {view==='details'&&<label>状态<select value={status} onChange={e=>{setStatus(e.target.value);resetPage()}}><option value="">全部状态</option>{statuses.map(s=><option key={s} value={s}>{translate(s)}</option>)}</select></label>}
   </div>
   {progress??<>{view==='details'&&<div className="practice-metrics">
    {([['参与学生',totals.participants,Users],['已验收人次',totals.accepted,ClipboardCheck],['至少两次验收人数',totals.twice,Layers3],['待验收人次',totals.pending,BookOpen]] as const).map(([label,value,Icon])=><div className="practice-metric" key={label}><Icon size={18}/><span>{translate(label)}</span><strong>{value}</strong></div>)}
   </div>}
   {(view==='overview'||view==='details')&&<p className="practice-note">人数按账号去重；同一实验多次提交只计一次。统计不含教师教学记录与自主练习记录。</p>}
   {view==='overview'&&<section className="practice-surface"><div className="practice-section-title"><h3>{translate('课程实验汇总')}</h3><span>{scopedCount}</span></div>
    {pageGroups.length?<><div className="practice-table"><table><thead><tr><th>课程</th><th>学年</th><th>班级</th><th>实验安排</th><th>参与学生</th><th>已验收</th><th>至少两次验收</th><th>操作</th></tr></thead>
     <tbody>{pageGroups.map(g=><tr key={g.key}><td><strong>{g.name}</strong></td><td>{g.key==='__independent'?'—':g.year||'未设置学年'}</td><td>{g.key==='__independent'?'—':g.classes}</td><td>{g.counts.assignments}</td><td>{g.counts.participants}</td><td>{g.counts.accepted}</td><td>{g.counts.twice}</td><td><button onClick={()=>drill(g.key)}>查看明细</button></td></tr>)}</tbody></table></div>{paging}</>:empty}
   </section>}
   {view==='details'&&breakdown.length>0&&<details className="practice-surface practice-breakdown" open={openClasses} onToggle={e=>setOpenClasses(e.currentTarget.open)}><summary>班级统计</summary><div className="practice-table"><table><thead><tr><th>班级</th><th>实验安排</th><th>参与学生</th><th>已验收</th><th>至少两次验收人数</th></tr></thead><tbody>{breakdown.map(c=><tr key={c.id}><td>{c.name}</td><td>{c.counts.assignments}</td><td>{c.counts.participants}</td><td>{c.counts.accepted}</td><td>{c.counts.twice}</td></tr>)}</tbody></table></div>{classPages>1&&<div className="practice-paging"><span>{classIndex+1} / {classPages}</span><button disabled={classIndex===0} onClick={()=>setClassPage(classIndex-1)}>上一页</button><button disabled={classIndex>=classPages-1} onClick={()=>setClassPage(classIndex+1)}>下一页</button></div>}</details>}{view==='details'&&<section className="practice-surface"><div className="practice-section-title"><h3>学生任务明细</h3><span>{scopedCount}</span></div>
    {pageRows.length?<><div className="practice-table"><table><thead><tr><th>实验项目</th><th>课程</th><th>班级</th><th>发布教师</th><th>学生</th><th>状态</th><th>操作</th></tr></thead>
     <tbody>{pageRows.map(r=><tr key={r.id}><td>{jobs.find(a=>a.id===r.assignmentId)?.title||'—'}</td><td>{title(r.courseId)||'未关联课程'}</td><td>{className(r.courseId)}</td><td>{userName(jobs.find(a=>a.id===r.assignmentId)?.teacherId||'')}</td><td>{userName(r.studentId)}</td><td><span className="practice-status">{translate(r.status)}</span></td><td><button onClick={()=>onOpenRun(r.id)}>查看记录</button></td></tr>)}</tbody></table></div>{paging}</>:empty}
   </section>}
   {view==='resources'&&<section className="practice-surface"><div className="practice-section-title"><h3>{translate('课程覆盖评估')}</h3><ShieldCheck size={19}/></div>
    <p>年度覆盖参考每门课程至少 70 人、每人至少两次验收。并发能力需要独立压测验证。</p>
    {pageGroups.length?<><div className="practice-table"><table><thead><tr><th>课程</th><th>参与学生</th><th>至少两次验收</th><th>有附件的任务</th><th>实验提问数</th><th>覆盖目标</th></tr></thead>
     <tbody>{pageGroups.map(g=><tr key={g.key}><td>{g.name} · {g.year||translate('未设置学年')}</td><td>{g.counts.participants}</td><td>{g.counts.twice}</td><td>{g.counts.attachments}</td><td>{g.counts.questions}</td><td>{g.year?(g.counts.twice>=70?translate("覆盖已达标"):translate("覆盖未达标")):translate("未设置学年")}</td></tr>)}</tbody></table></div>{paging}</>:empty}
    <p className="practice-note">课程参与数据不代表平台并发承载能力；该能力需要单独压测。</p>
   </section>}</>}
  </>}
 </section>
}
