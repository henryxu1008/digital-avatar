import {courseDisplayLabel} from './course-display';
import {submissionIssue,studentWorkStatus} from './course-lifecycle';
import {useEffect,useState} from 'react';
import {assignmentCourseKey as courseKey} from './assignment-items';
import type {Course,Store,User,Work} from './identity';
type Props={store:Store;user:User;courses:Course[];works:Work[];courseFilter:string;onCourse:(s:string)=>void;statusFilter:string;onStatus:(s:string)=>void;onSubmit:(w:Work)=>void;onReview:(w:Work)=>void;onPublish:(w:Work)=>void;onDetail:(w:Work)=>void;onTutor:(w:Work)=>void};
const date=(value?:string)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'—';
export function AssignmentList(p:Props){
 const [kind,setKind]=useState('全部'),[query,setQuery]=useState(''),[page,setPage]=useState(1),teacher=p.user.role==='教师端';
 const selectedCourse=p.courses.find(c=>String(c.id)===p.courseFilter),selectedKey=selectedCourse?courseKey(selectedCourse):'全部';
 const courseChoices=[...new Map(p.courses.map(c=>[courseKey(c),c] as const)).values()];
 const scopedCourses=p.courseFilter==='全部'?p.courses:p.courses.filter(c=>courseKey(c)===selectedKey);
 const availableClassIds=[...new Set(scopedCourses.map(c=>c.classId))];
 const availableClasses=availableClassIds.map(id=>p.store.classes.find(cls=>cls.id===id)).filter((cls):cls is NonNullable<typeof cls>=>!!cls);
 const availableClassKey=availableClasses.map(c=>c.id).join('|');
 const [selectedClassIds,setSelectedClassIds]=useState<string[]>(availableClasses.map(c=>c.id));
 useEffect(()=>setSelectedClassIds(availableClasses.map(c=>c.id)),[p.courseFilter,availableClassKey]);
 const label=(w:Work)=>teacher?w.status:studentWorkStatus(w,p.courses.find(c=>c.id===w.courseId));
 const actionButton=(label:string,onClick:()=>void,primary=false)=><button type="button" className={'assignment-row-action'+(primary?' primary':'')} onClick={onClick}>{label}</button>;
 const actions=(w:Work)=>{const issue=submissionIssue(p.courses.find(c=>c.id===w.courseId),w.dueAt);if(!teacher&&w.status==='待提交')return <div className="assignment-row-actions">{issue?actionButton('查看任务',()=>p.onDetail(w)):actionButton('去作答',()=>p.onSubmit(w),true)}{actionButton('AI 辅导',()=>p.onTutor(w))}{issue&&<small className="assignment-action-note">{issue}</small>}</div>;if(teacher&&w.status==='待批阅')return <div className="assignment-row-actions">{actionButton('教师批阅',()=>p.onReview(w),true)}</div>;if(teacher&&w.status==='待发布')return <div className="assignment-row-actions">{actionButton('查看详情',()=>p.onDetail(w))}{actionButton('发布成绩',()=>p.onPublish(w),true)}</div>;return <div className="assignment-row-actions">{actionButton(teacher?'查看详情':w.status==='已发布'?'查看成绩':'查看提交',()=>p.onDetail(w),!teacher&&w.status==='已发布')}{!teacher&&['待批阅','待发布','已发布'].includes(w.status)&&actionButton('AI 辅导',()=>p.onTutor(w))}</div>};
 const rows=p.works.filter(w=>{const course=p.courses.find(c=>c.id===w.courseId);const inScope=p.courseFilter==='全部'?(!teacher||selectedClassIds.includes(course?.classId||'')):!!course&&courseKey(course)===selectedKey&&(!teacher||selectedClassIds.includes(course.classId));return inScope&&(kind==='全部'||(w.kind||'作业')===kind)&&[w.title,w.course,teacher?p.store.users.find(u=>u.id===w.studentId)?.name:''].join(' ').toLowerCase().includes(query.trim().toLowerCase())});
 rows.sort((a,b)=>b.id-a.id);
 const cards=teacher?['全部','待提交','待批阅','待发布','已发布']:['全部','待提交','待批阅',...['待出成绩'].filter(s=>rows.some(w=>label(w)===s)),'已出成绩',...['待开课','已截止','已关闭','授权失效'].filter(s=>rows.some(w=>label(w)===s))],visible=rows.filter(w=>p.statusFilter==='全部'||label(w)===p.statusFilter),total=Math.max(1,Math.ceil(visible.length/15)),current=Math.min(page,total);
 return <div className="assignment-workspace"><div className="assignment-metrics" style={{gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))'}}>{cards.map(s=><button key={s} className={'assignment-metric '+(p.statusFilter===s?'selected':'')} aria-pressed={p.statusFilter===s} onClick={()=>{p.onStatus(s);setPage(1)}}><span>{s==='全部'?'全部任务':s}</span><strong>{s==='全部'?rows.length:rows.filter(w=>label(w)===s).length}</strong></button>)}</div>
 <section className="assignment-table"><div className="course-list-toolbar"><h2>任务列表</h2><div className="course-filters">{teacher?<select aria-label="选择课程" value={selectedKey} onChange={e=>{const next=p.courses.find(c=>courseKey(c)===e.target.value);p.onCourse(next?String(next.id):'全部');setPage(1)}}><option value="全部">全部课程</option>{courseChoices.map(c=><option key={courseKey(c)} value={courseKey(c)}>{c.name}{c.academicYear?' · '+c.academicYear:''}{c.semester?' · '+c.semester:''}</option>)}</select>:<select aria-label="作业所属课程" value={p.courseFilter} onChange={e=>{p.onCourse(e.target.value);setPage(1)}}><option value="全部">全部课程</option>{p.courses.map(c=><option key={c.id} value={String(c.id)}>{courseDisplayLabel(p.store,c)}</option>)}</select>}<select aria-label="任务类型" value={kind} onChange={e=>{setKind(e.target.value);setPage(1)}}><option value="全部">全部类型</option><option>作业</option><option>测验</option></select><input aria-label="搜索任务" placeholder={teacher?'搜索任务或学生':'搜索任务'} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></div></div>
 {teacher&&<fieldset className="assignment-class-filter"><legend>选择班级 <small>已选 {selectedClassIds.filter(id=>availableClasses.some(c=>c.id===id)).length} / {availableClasses.length}</small></legend><div>{availableClasses.map(cls=><label key={cls.id} className={selectedClassIds.includes(cls.id)?'selected':''}><input type="checkbox" checked={selectedClassIds.includes(cls.id)} onChange={e=>{setSelectedClassIds(ids=>e.target.checked?[...ids,cls.id]:ids.filter(id=>id!==cls.id));setPage(1)}}/><span>{cls.name}<small>{cls.id}</small></span></label>)}</div></fieldset>}
 <AssignmentTable rows={visible.slice((current-1)*15,current*15)} teacher={teacher} label={label}
  course={w=>w.course} kind={w=>w.kind||'作业'} student={w=>p.store.users.find(u=>u.id===w.studentId)?.name||w.studentId}
  actions={actions}/>
 <div className="points-pagination"><span>共 {visible.length} 条 · 第 {current}/{total} 页</span><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current>=total} onClick={()=>setPage(current+1)}>下一页</button></div></section>
 </div>
}

// Both data sources render the same table. Only the demo adapter knows about
// Store, local user lookups, or the complete collection of assignments.
type Row=Pick<Work,'id'|'title'|'submittedAt'|'dueAt'|'status'>&{score?:number};
export function AssignmentTable<T extends Row>({rows,teacher,course,student,label,kind,actions}:{
 rows:T[];teacher:boolean;course:(w:T)=>string;student:(w:T)=>string;label:(w:T)=>string;
 kind?:(w:T)=>string;actions:(w:T)=>React.ReactNode;
}){
 return <div className="assignment-table-scroll">
  <table><thead><tr><th>任务名称</th>{kind&&<th>类型</th>}<th>所属课程</th>{teacher&&<th>学生</th>}<th>截止时间</th><th>提交时间</th><th>状态</th><th>成绩</th><th>操作</th></tr></thead>
   <tbody>{rows.map(w=><tr key={w.id}>
    <td>{w.title}</td>{kind&&<td>{kind(w)}</td>}<td>{course(w)}</td>{teacher&&<td>{student(w)}</td>}
    <td>{!kind&&<small hidden>截止时间</small>}{date(w.dueAt)}</td>
    <td>{!kind&&<small hidden>提交时间</small>}{date(w.submittedAt)}</td>
    <td><span className={'status '+(w.status==='已发布'?'green':'')}>{label(w)}</span></td>
    <td>{!kind&&<small hidden>成绩</small>}{w.status==='已发布'&&w.score!==undefined?w.score+'/100':'—'}</td>
    <td>{actions(w)}</td>
   </tr>)}</tbody>
  </table>
  {!rows.length&&<p className="empty">暂无符合条件的任务</p>}
 </div>
}
