import {BookOpen,CalendarDays,Check,Coins,FlaskConical,Search,UsersRound,X} from 'lucide-react';
import {useEffect,useState,type RefObject} from 'react';
import './experiment-arrange-dialog.css';
import {ProfilePhoto} from './profile-photo-field';

type Choice={id:string;label:string;disabled?:boolean};
type Student={id:string;name:string;studentNumber?:string;phone?:string;profilePhoto?:string};
type Group={id:string;label:string;students:Student[]};
type Arrangement={courseId:string;templateId:string;dueDate:string;classIds:string[];studentIds:string[]};
type Props={
 pager?:React.ReactNode;
 minDate:string;dialogRef:RefObject<HTMLDivElement|null>;value:Arrangement;courses:Choice[];projects:Choice[];
 groups:Group[];studentLimit?:number;onCourse:(id:string)=>void;onProject:(id:string)=>void;onDate:(date:string)=>void;
 onClasses:(ids:string[])=>void;onStudents:(ids:string[])=>void;
 reward?:{student:number;teacher:number;platform:boolean;available:number};issue?:string;
 canPublish:boolean;onClose:()=>void;onPublish:()=>void;
};

export function ExperimentArrangeDialog(p:Props){
 const v=p.value,[active,setActive]=useState(''),[query,setQuery]=useState(''),[only,setOnly]=useState(false),[limitRows,setLimitRows]=useState(50);
 const selectedGroups=p.groups.filter(g=>v.classIds.includes(g.id));
 const group=selectedGroups.find(g=>g.id===active)||selectedGroups[0];
 useEffect(()=>{setQuery('');setOnly(false);setLimitRows(50)},[group?.id]);
 const students=(group?.students||[]).filter(u=>(!only||v.studentIds.includes(u.id))&&[u.name,u.id,u.studentNumber,u.phone].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const limit=p.studentLimit||0,groupIds=(group?.students||[]).map(u=>u.id);
 const all=groupIds.length>0&&groupIds.every(id=>v.studentIds.includes(id));
 const canAll=!limit||new Set([...v.studentIds,...groupIds]).size<=limit;
 const missing=!v.templateId?'请选择实验项目':!v.classIds.length?'请选择参与班级':!v.studentIds.length?'请至少选择一名学生':!v.dueDate?'请选择截止日期':'';
 const toggleClass=(id:string,checked:boolean)=>p.onClasses(checked?[...v.classIds,id]:v.classIds.filter(x=>x!==id));
 const toggleStudent=(id:string,checked:boolean)=>p.onStudents(checked?[...new Set([...v.studentIds,id])]:v.studentIds.filter(x=>x!==id));
 const total=Math.round((p.reward?.student||0)*v.studentIds.length*10000)/10000;
 return <div className="overlay" onClick={p.onClose}>
  <div ref={p.dialogRef} className="modal experiment-arrange-dialog" role="dialog" aria-modal="true" aria-label="安排实验" onClick={e=>e.stopPropagation()}>
   <div className="ea-heading"><div className="ea-mark"><FlaskConical size={23}/></div><div className="ea-heading-text"><span>实验安排</span><h2>安排实验</h2><p>设置课程关联，按班级选择参与学生。</p></div><button className="ea-close" aria-label="关闭安排窗口" onClick={p.onClose}><X size={19}/></button></div>
   <div className="ea-scroll"><div className="ea-columns">
    <section className="ea-config"><div className="ea-section-title"><BookOpen size={18}/><h3>实验设置</h3></div>
     <label className="ea-field"><span>关联课程</span><select data-dialog-initial-focus aria-label="课程" value={v.courseId} onChange={e=>p.onCourse(e.target.value)}><option value="">不关联课程</option>{p.courses.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
     <p className="ea-roster-help">{v.courseId?'仅显示该课程下有授权的班级。':'独立实验可从授权班级及学生中选择。'}</p>
     <label className="ea-field"><span>实验项目</span><select aria-label="实验项目" value={v.templateId} onChange={e=>p.onProject(e.target.value)}><option value="">请选择实验项目</option>{p.projects.map(t=><option key={t.id} value={t.id} disabled={t.disabled}>{t.label}</option>)}</select></label>{p.pager}
     <label className="ea-field"><span><CalendarDays size={15}/> 截止日期</span><input aria-label="截止日期" type="date" min={p.minDate} value={v.dueDate} onChange={e=>p.onDate(e.target.value)}/></label>
     {p.reward&&<div className="ea-rewards"><div className="ea-section-title"><Coins size={18}/><h3>积分预览</h3></div>
      {!!p.reward.student&&<><div className="ea-reward-line"><span>每位学生</span><strong>{p.reward.student} 积分</strong></div><div className="ea-reward-line"><span>预计学生奖励</span><strong>{total} 积分</strong></div><p>{p.reward.platform?'由平台在终验通过后发放。':'验收通过后从教师余额扣除。'}</p></>}
      {!!p.reward.teacher&&<p>全部学生通过验收后，平台发放教师奖励 {p.reward.teacher} 积分一次。</p>}
     </div>}
    </section>
    <section className="ea-roster"><div className="ea-section-title"><UsersRound size={19}/><h3>参与范围</h3><span className="ea-count">{v.classIds.length} 个班级 · {v.studentIds.length}{limit?'/'+limit:''} 人</span></div>
     <div className="ea-subhead"><strong>选择班级</strong><small>可多选</small></div>
     <div className="ea-class-list">{p.groups.map(g=><label key={g.id} className={'ea-class-option'+(v.classIds.includes(g.id)?' is-selected':'')}><input type="checkbox" checked={v.classIds.includes(g.id)} onChange={e=>toggleClass(g.id,e.target.checked)}/><span>{g.label}</span><small>{g.students.length} 人</small></label>)}
      {!p.groups.length&&<p className="ea-empty">暂无可选择的授权班级。</p>}</div>
     <div className="ea-subhead"><strong>选择学生</strong><small>按班级分别选择</small></div>
     {group?<><div className="ea-class-tabs" role="tablist" aria-label="参与班级">{selectedGroups.map(g=><button key={g.id} role="tab" aria-selected={group.id===g.id} className={group.id===g.id?'on':''} onClick={()=>setActive(g.id)}>{g.label} · {g.students.filter(u=>v.studentIds.includes(u.id)).length}</button>)}</div>
      <div className="ea-search"><Search size={17}/><input aria-label="搜索参与学生" placeholder="搜索当前班级学生" value={query} onChange={e=>{setQuery(e.target.value);setLimitRows(50)}}/></div>
      <div className="ea-roster-tools"><label><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/> 仅显示已选</label><div>
       <button disabled={all||!groupIds.length||!canAll} onClick={()=>p.onStudents([...new Set([...v.studentIds,...groupIds])])}>全选本班</button>
       <button disabled={!groupIds.some(id=>v.studentIds.includes(id))} onClick={()=>p.onStudents(v.studentIds.filter(id=>!groupIds.includes(id)))}>清空本班</button></div></div>
      <div className="ea-student-list">{students.slice(0,limitRows).map(u=>{const checked=v.studentIds.includes(u.id);return <label key={u.id} className={'ea-student'+(checked?' is-selected':'')}><input type="checkbox" checked={checked} disabled={!checked&&!!limit&&v.studentIds.length>=limit} onChange={e=>toggleStudent(u.id,e.target.checked)}/><ProfilePhoto className="ea-student-avatar" photo={u.profilePhoto} name={u.name}/><span className="ea-student-name"><strong>{u.name}</strong><small>{u.studentNumber||u.id}</small></span>{checked&&<Check size={16} className="ea-check"/>}</label>})}
       {students.length>limitRows&&<button onClick={()=>setLimitRows(n=>n+50)}>显示更多</button>}{!students.length&&<p className="ea-empty">没有匹配的学生。</p>}</div></>:<p className="ea-empty">请先选择班级，再勾选各班参与学生。</p>}
    </section>
   </div></div>
   <div className="ea-footer"><div className={'ea-footer-hint'+(p.issue?' has-issue':'')} role={p.issue?'alert':'status'}>{p.issue||missing||'名单与设置已就绪，可确认发布。'}</div><div className="ea-footer-actions"><button onClick={p.onClose}>取消</button><button className="ea-publish" disabled={!p.canPublish} onClick={p.onPublish}>确认发布</button></div></div>
  </div></div>;
}
