import {BookOpen,CalendarDays,Check,Coins,FlaskConical,Search,UsersRound,X} from 'lucide-react';
import {useEffect,useState,type RefObject} from 'react';
import './experiment-arrange-dialog.css';

type Choice={id:string;label:string;disabled?:boolean};
type Student={id:string;name:string;studentNumber?:string};
type Arrangement={courseId:string;templateId:string;dueDate:string;studentIds:string[]};
type Props={
 minDate:string;dialogRef:RefObject<HTMLDivElement|null>;value:Arrangement;courses:Choice[];projects:Choice[];
 students:Student[];visibleStudents:Student[];studentLimit?:number;query:string;selectedOnly:boolean;
 onCourse:(id:string)=>void;onProject:(id:string)=>void;onDate:(date:string)=>void;
 onStudents:(ids:string[])=>void;onQuery:(query:string)=>void;onSelectedOnly:(v:boolean)=>void;
 reward?:{student:number;teacher:number;platform:boolean;available:number};issue?:string;
 canPublish:boolean;onClose:()=>void;onPublish:()=>void;
};

export function ExperimentArrangeDialog(p:Props){
 const {value:v}=p;
 const [visibleLimit,setVisibleLimit]=useState(50);
 useEffect(()=>setVisibleLimit(50),[p.query,p.selectedOnly,v.courseId,v.templateId]);
 const limit=p.studentLimit||0;
 const missing=!v.templateId?'请选择实验项目':!v.studentIds.length?'请至少选择一名学生':!v.dueDate?'请选择截止日期':'';
 const selectable=v.courseId?p.students:p.visibleStudents;const allSelected=selectable.length>0&&selectable.every(u=>v.studentIds.includes(u.id));const combinedCount=new Set([...v.studentIds,...selectable.map(u=>u.id)]).size;
 const total=Math.round((p.reward?.student||0)*v.studentIds.length*10000)/10000;
 return <div className="overlay" onClick={p.onClose}>
  <div ref={p.dialogRef} className="modal experiment-arrange-dialog" role="dialog" aria-modal="true" aria-label="安排实验" onClick={e=>e.stopPropagation()}>
   <div className="ea-heading">
    <div className="ea-mark" aria-hidden="true"><FlaskConical size={23}/></div>
    <div className="ea-heading-text"><span>实验安排</span><h2>安排实验</h2><p>选择实验与参与学生，确认后发布任务。</p></div>
    <button type="button" className="ea-close" aria-label="关闭安排窗口" onClick={p.onClose}><X size={19}/></button>
   </div>
   <div className="ea-scroll">
    <div className="ea-columns">
     <section className="ea-config">
      <div className="ea-section-title"><BookOpen size={18}/><h3>实验设置</h3></div>
      <label className="ea-field"><span>关联课程（选填）</span><select data-dialog-initial-focus aria-label="课程" value={v.courseId} onChange={e=>p.onCourse(e.target.value)}>
       <option value="">不关联课程</option>{p.courses.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
      </select></label>
      <label className="ea-field"><span>实验项目</span><select aria-label="实验项目" value={v.templateId} onChange={e=>p.onProject(e.target.value)}>
       <option value="">请选择实验项目</option>{p.projects.map(t=><option key={t.id} value={t.id} disabled={t.disabled}>{t.label}</option>)}
      </select></label>
      <label className="ea-field"><span><CalendarDays size={15}/> 截止日期</span><input aria-label="截止日期" type="date" min={p.minDate} value={v.dueDate} onChange={e=>p.onDate(e.target.value)}/></label>
      {p.reward&&<div className="ea-rewards">
       <div className="ea-section-title"><Coins size={18}/><h3>积分预览</h3></div>
       {!!p.reward.student&&<><div className="ea-reward-line"><span>每位学生</span><strong>{p.reward.student} 积分</strong></div>
        <div className="ea-reward-line"><span>预计学生奖励</span><strong>{total} 积分</strong></div>
        <p>{p.reward.platform?'由平台发放，验收通过后到账。':'验收通过后从发布教师余额扣除。可用余额 '+p.reward.available+' 积分。'}</p></>}
       {!!p.reward.teacher&&<p>全部所选学生通过验收后，平台向领取教师发放 {p.reward.teacher} 积分一次。</p>}
      </div>}
     </section>
     <section className="ea-roster">
      <div className="ea-section-title"><UsersRound size={19}/><h3>参与学生</h3><span className="ea-count">已选 {v.studentIds.length}{limit?'/'+limit:''} 人</span></div>
      <p className="ea-roster-help">{!v.templateId?'请选择实验项目后确认参与名单。':limit?'每位教师最多选择 '+limit+' 人，发布后仅所选学生收到任务。':v.courseId?'从当前课程授权班级中选择，发布后仅所选学生收到任务。':'直接选择授权范围内的学生，无需关联课程或班级。'}</p>
      {v.templateId&&<>
       <div className="ea-search"><Search size={17} aria-hidden="true"/><input aria-label="搜索参与学生" placeholder="搜索姓名、学号、账号或手机号" value={p.query} onChange={e=>p.onQuery(e.target.value)}/>{p.query&&<button type="button" aria-label="清除学生搜索" onClick={()=>p.onQuery('')}><X size={14}/></button>}</div>
       <div className="ea-roster-tools">
        <label><input type="checkbox" checked={p.selectedOnly} onChange={e=>p.onSelectedOnly(e.target.checked)}/> 仅显示已选</label>
        <div><button type="button" disabled={!selectable.length||!!limit&&combinedCount>limit||allSelected} title={limit&&combinedCount>limit?'所选人数将超过上限':'选择全部可选学生'} onClick={()=>{if(selectable.length>50&&!window.confirm('将选择 '+selectable.length+' 名学生，确定继续？'))return;p.onStudents([...new Set([...v.studentIds,...selectable.map(u=>u.id)])])}}>{v.courseId?'全选班级':'全选筛选结果'}</button>
         <button type="button" disabled={!v.studentIds.length} onClick={()=>p.onStudents([])}>清空</button></div>
       </div>
       <div className="ea-student-list">
        {p.visibleStudents.slice(0,visibleLimit).map(u=>{const checked=v.studentIds.includes(u.id);return <label key={u.id} className={'ea-student'+(checked?' is-selected':'')}>
         <input type="checkbox" checked={checked} disabled={!checked&&!!limit&&v.studentIds.length>=limit} onChange={e=>p.onStudents(e.target.checked?[...v.studentIds,u.id]:v.studentIds.filter(id=>id!==u.id))}/>
         <span className="ea-student-avatar" aria-hidden="true">{u.name.slice(0,1)}</span>
         <span className="ea-student-name"><strong>{u.name}</strong><small>{u.studentNumber||u.id}</small></span>
         {checked&&<Check size={16} className="ea-check" aria-hidden="true"/>}
        </label>})}
        {p.visibleStudents.length>visibleLimit&&<button type="button" onClick={()=>setVisibleLimit(n=>n+50)}>显示更多（{visibleLimit}/{p.visibleStudents.length}）</button>}
        {!p.visibleStudents.length&&<p className="ea-empty">{!p.students.length?'暂无启用的授权学生。':p.selectedOnly?'暂无匹配的已选学生。':'没有匹配的学生。'}</p>}
       </div>
      </>}
     </section>
    </div>
   </div>
   <div className="ea-footer">
    <div className={'ea-footer-hint'+(p.issue?' has-issue':'')} role={p.issue?'alert':'status'}>{p.issue||missing||'名单与设置已就绪，可确认发布。'}</div>
    <div className="ea-footer-actions"><button type="button" onClick={p.onClose}>取消</button><button type="button" className="ea-publish" disabled={!p.canPublish} onClick={p.onPublish}>确认发布</button></div>
   </div>
  </div>
 </div>;
}
