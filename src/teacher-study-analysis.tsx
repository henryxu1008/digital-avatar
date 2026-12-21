import {useMemo,useState} from 'react';
import type {Store,User} from './identity';
import {scopedState} from './identity';
import {studyEvidence} from './study-evidence';
import {reviewRows} from './study-review';
import {quizSummary} from './course-quiz';
import {courseDisplayLabel} from './course-display';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './teacher-study-analysis.css';

export function TeacherStudyAnalysis({store,user,initialCourse,onIntervention}:{store:Store;user:User;initialCourse?:number;onIntervention:(courseId:number,studentId:string,context?:{material?:string;point:string})=>void}){
 const data=scopedState(store,user);
 const [courseId,setCourseId]=useState(initialCourse?String(initialCourse):'全部');
 const [query,setQuery]=useState(''),[view,setView]=useState<'全部'|'待复习'|'有记录'>('全部');
 const [sort,setSort]=useState<'待复习优先'|'最近活动'|'姓名'>('待复习优先');
 const [selected,setSelected]=useState<string|null>(null),[page,setPage]=useState(1);
 const dialog=useDialogKeyboard(!!selected,()=>setSelected(null));
 const courses=data.courses.filter(c=>courseId==='全部'||String(c.id)===courseId);
 const rows=useMemo(()=>courses.flatMap(c=>(store.classes.find(b=>b.id===c.classId)?.studentIds||[])
  .filter(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'))
  .map(id=>{
   const evidence=studyEvidence(store,user,id,c.id),quiz=quizSummary(evidence.attempts);
   const reviews=reviewRows(store,user,id,[c.id]),pending=reviews.filter(r=>r.status==='待复习'||r.status==='复习中').length;
   const passed=reviews.filter(r=>r.status==='已通过自测').length;
   const reviewed=reviews.filter(r=>r.status==='已复习').length;
   const works=data.works.filter(w=>w.courseId===c.id&&w.studentId===id),published=works.filter(w=>w.status==='已发布');
   const last=Math.max(0,...evidence.events.map(e=>Date.parse(e.time)).filter(Number.isFinite));
   return {key:c.id+':'+id,c,id,name:store.users.find(u=>u.id===id)?.name||id,evidence,quiz,reviews,pending,passed,reviewed,published,
    last,waiting:works.filter(w=>w.status==='待提交').length};
  })),[store,user.id,courseId]);
 const filtered=rows.filter(r=>(r.name+' '+r.id+' '+r.c.name).toLowerCase().includes(query.trim().toLowerCase())&&
  (view==='全部'||view==='待复习'&&r.pending>0||view==='有记录'&&(r.last>0||r.published.length>0)))
  .sort((a,b)=>sort==='姓名'?a.name.localeCompare(b.name,'zh-CN'):sort==='最近活动'?b.last-a.last:b.pending-a.pending||b.last-a.last);
 const pages=Math.max(1,Math.ceil(filtered.length/10)),current=Math.min(page,pages);
 const detail=rows.find(r=>r.key===selected);
 const published=rows.flatMap(r=>r.published),avg=published.length?published.reduce((n,w)=>n+w.score,0)/published.length:null;
 const date=(t:number)=>t?new Date(t).toLocaleString('zh-CN',{hour12:false,...(new Date(t).getFullYear()!==new Date().getFullYear()?{year:'numeric' as const}:{}),month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'暂无记录';
 const percent=(r:typeof rows[number])=>r.quiz.answered?Math.round(r.quiz.correct/r.quiz.answered*100)+'%':'—';
 const reset=()=>{setQuery('');setView('全部');setSort('待复习优先');setPage(1)};
 return <div className="tsa">
  <div className="tsa-toolbar"><div><span className="tsa-eyebrow">教学分析</span><h2>学习数据概览</h2><p>基于授权课程的已发布成绩、提问和自测记录。</p></div>
   <label>授课课程<select value={courseId} onChange={e=>{setCourseId(e.target.value);setPage(1);setSelected(null)}}><option value="全部">全部课程</option>{data.courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select></label>
  </div>
  <div className="tsa-metrics">
   {[['授课学生',new Set(rows.map(r=>r.id)).size,'当前课程范围'],['已发布成绩',published.length,'按已发布记录统计'],['平均作业分',avg===null?'—':avg.toFixed(1),'不代表知识点掌握率'],['待复习',rows.reduce((n,r)=>n+r.pending,0),'错题与复习任务']].map(([label,value,caption])=>
    <div key={label}><span>{label}</span><strong>{value}</strong><small>{caption}</small></div>)}
  </div>
  <section className="tsa-panel"><div className="tsa-panel-head"><div><h2>学生学习概况</h2><p>查看记录后，可向对应学生发起定向干预。</p></div>
   <div className="tsa-filters"><input aria-label="搜索学生学情" placeholder="搜索姓名、账号或课程" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
    <select aria-label="学情排序" value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setPage(1)}}>{['待复习优先','最近活动','姓名'].map(s=><option key={s}>{s}</option>)}</select></div></div>
   <div className="tsa-tabs">{(['全部','待复习','有记录'] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>{setView(v);setPage(1)}}>{v}</button>)}<span>共 {filtered.length} 条</span></div>
   {filtered.length?<div className="tsa-table"><table><thead><tr><th>学生</th><th>课程 / 班级</th><th>提问</th><th>已发布成绩</th><th>自测正确率</th><th>待复习</th><th>最近活动</th><th>操作</th></tr></thead>
    <tbody>{filtered.slice((current-1)*10,current*10).map(r=><tr key={r.key}><td><b>{r.name}</b><small>{r.id}</small></td><td>{r.c.name}<small>{courseDisplayLabel(store,r.c)}</small></td>
     <td>{r.evidence.questions}</td><td>{r.published.length}</td><td>{percent(r)}</td><td>{r.pending?<span className="tsa-pending">{r.pending} 项</span>:'—'}</td><td>{date(r.last)}</td>
     <td><div className="tsa-actions"><button onClick={()=>setSelected(r.key)}>查看学情</button><button onClick={()=>onIntervention(r.c.id,r.id)}>定向干预</button></div></td></tr>)}</tbody></table></div>:
    <div className="tsa-empty">{data.courses.length?'暂无匹配的学生学情。':'暂无授权课程，请联系管理员分配课程。'}{(query||view!=='全部')&&<button onClick={reset}>清除筛选</button>}</div>}
   {pages>1&&<div className="tsa-pagination"><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pages}</span><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}
  </section>
  {detail&&<div className="overlay" onClick={()=>setSelected(null)}><div className="modal tsa-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="学生学情详情" onClick={e=>e.stopPropagation()}>
   <div className="modal-head"><h2>{detail.name} · 学情详情</h2><button aria-label="关闭学情详情" onClick={()=>setSelected(null)}>×</button></div>
   <p className="muted">{courseDisplayLabel(store,detail.c)} · {detail.id}</p>
   <h3>知识点自测</h3>{detail.quiz.points.length?<div className="tsa-detail-list">{detail.quiz.points.map(p=><div key={p.point}><span>{p.point}</span><b>{p.correct}/{p.total} 正确</b>
    {p.correct<p.total&&<button onClick={()=>{setSelected(null);onIntervention(detail.c.id,detail.id,{point:p.point,material:detail.evidence.attempts.find(a=>a.point===p.point&&!!a.material&&detail.c.materials.includes(a.material))?.material})}}>定向复习</button>}</div>)}</div>:<p className="muted">暂无自测记录。</p>}
   <h3>已发布成绩</h3>{detail.published.length?<div className="tsa-detail-list">{detail.published.map(w=><div key={w.id}><span>{w.title}</span><b>{w.score} 分</b></div>)}</div>:<p className="muted">暂无已发布成绩。</p>}
   <h3>复习进展</h3><p>待复习或复习中 {detail.pending} 项 · 已复习 {detail.reviewed} 项 · 已通过自测 {detail.passed} 项</p>
   <p className="muted">自测正确率仅反映已答题目。教师无法在此查看学生私人对话。</p>
   <div className="modal-actions"><button onClick={()=>setSelected(null)}>关闭</button><button className="primary" onClick={()=>{setSelected(null);onIntervention(detail.c.id,detail.id)}}>定向干预</button></div>
  </div></div>}
 </div>;
}
