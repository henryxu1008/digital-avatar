import {useExperimentPage,ExperimentReadStatus,ExperimentPager} from './experiment-reader';
import {useState} from 'react';
import {Award, ClipboardCheck, Clock3, UsersRound} from 'lucide-react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {canFinalizeExperiment,experimentAssignmentsFor,experimentRewardReceipt,type ExperimentTemplate} from './experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import './experiment-project-activity.css';

const reviewStates=['全部','待开始','进行中','待验收','待平台终验','需补充','已验收'];

export function ExperimentProjectActivity({store:base,user,project,onClose,onReview}:{store:Store;user:User;project:ExperimentTemplate;onClose:()=>void;onReview:(id:string)=>void}){
 const [filter,setFilter]=useState('全部');
 const ref=useDialogKeyboard(true,onClose);
 const permitted=canManageAdminPage(base,user,'实训统计');
 const [page,setPage]=useState(0);
 const read=useExperimentPage(base,user,{view:'project',page,projectId:project.id,status:filter},permitted);
 const data=read.data,store=data?.store??base;
 const assignments=permitted?experimentAssignmentsFor(store,user).filter(a=>a.templateId===project.id&&!a.demo):[];
 const runs=(store.experimentRuns||[]).filter(r=>assignments.some(a=>a.id===r.assignmentId));
 const name=(id:string)=>store.users.find(u=>u.id===id)?.name||'已注销用户';
 const paidStudents=data?.paidStudents??runs.filter(r=>!!experimentRewardReceipt(store,r)).length;
 const paidTeachers=data?.paidTeachers??assignments.filter(a=>store.personal[a.teacherId]?.ledger.some(l=>l.grantId==='exp-teacher-reward:'+a.id)).length;
 const stats=[
  {label:'教师领取',value:String(data?.totals.assignments??assignments.length),icon:UsersRound},
  {label:'待平台终验',value:String(data?(data.totals.states['待平台终验']??0):runs.filter(r=>r.status==='待平台终验').length),icon:Clock3},
  {label:'已通过',value:String(data?.totals.accepted??runs.filter(r=>r.status==='已验收').length),icon:ClipboardCheck},
  {label:'奖励到账',value:paidStudents+' 学生 · '+paidTeachers+' 教师',icon:Award}
 ];
 const visible=assignments.map(a=>({assignment:a,rows:runs.filter(r=>r.assignmentId===a.id&&(filter==='全部'||r.status===filter))})).filter(({rows})=>filter==='全部'||rows.length>0);
 const recordCount=data?.count??runs.filter(r=>filter==='全部'||r.status===filter).length;
 return <div className="overlay" onClick={onClose}><div className="modal experiment-modal experiment-dialog project-progress-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="进度与奖励" onClick={e=>e.stopPropagation()}>
  <ExperimentDialogHeader title="进度与奖励" subtitle={project.title} onClose={onClose}/>
  {!permitted?<div className="experiment-dialog-body"><p role="alert">当前角色没有实训统计权限，请联系管理员查看。</p></div>:<div className="experiment-dialog-body project-progress-body">
   <section aria-label="项目概览" className="project-progress-overview">
    <h3>项目概览</h3>
    <div className="project-progress-stats">{stats.map(({label,value,icon:Icon})=><div key={label} className="project-progress-stat">
     <span className="project-progress-icon"><Icon size={19} aria-hidden="true"/></span>
     <div><span>{label}</span><strong>{value}</strong></div>
    </div>)}</div>
   </section>
   <section className="project-progress-records">
    <div className="project-progress-toolbar">
     <div><h3>领取与验收记录 <span>{recordCount} 条</span></h3></div>
     <label className="project-progress-filter">验收状态<select value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}>{reviewStates.map(v=><option key={v}>{v}</option>)}</select></label>
    </div>
    {visible.length?<div className="project-progress-list">{visible.map(({assignment:a,rows})=>{
     const teacherPaid=data?.paid.has('teacher:'+a.id)??store.personal[a.teacherId]?.ledger.some(l=>l.grantId==='exp-teacher-reward:'+a.id);
     return <article className="project-progress-card" key={a.id}>
      <div className="project-progress-card-heading">
       <div><h4>{name(a.teacherId)} <span>·</span> {store.courses.find(c=>c.id===a.courseId)?.name||(a.courseId===undefined?'未关联课程':'课程')}</h4>
        <p>截止 {a.dueDate} <span>·</span> 教师奖励 {a.teacherRewardPoints||0} 积分</p></div>
       <span className="project-progress-reward">{a.teacherRewardPoints?(teacherPaid?'教师奖励已到账':'教师奖励待全部通过'):'无教师奖励'}</span>
      </div>
      {rows.length?rows.map(r=><div className="project-progress-row" key={r.id}>
       <div><strong>{name(r.studentId)}</strong><span className={'project-progress-status'+(r.status==='已验收'?' is-complete':r.status==='待平台终验'?' is-pending':'')}>{r.status}</span></div>
       <div className="project-progress-row-actions"><small>{a.rewardPoints?((data?.paid.has('student:'+r.id)??experimentRewardReceipt(store,r))?'奖励已到账':r.status==='已验收'?'奖励待核对':'奖励待终验'):'无奖励'}</small>
       {r.status==='待平台终验'&&canFinalizeExperiment(store,user)&&<button className="primary" onClick={()=>onReview(r.id)}>平台终验</button>}</div>
      </div>):<p className="project-progress-no-runs">暂无学生记录</p>}
     </article>
    })}</div>:<div className="project-progress-empty">
     <ClipboardCheck size={26} aria-hidden="true"/><strong>{(data?.totals.assignments??assignments.length)?'暂无符合筛选条件的记录':'暂无教师领取'}</strong>
     <p>{filter!=='全部'?'切换验收状态查看其他记录。':'教师领取并安排学生后，记录会显示在这里。'}</p>
     {filter!=='全部'&&<button onClick={()=>setFilter('全部')}>查看全部</button>}
    </div>}
    <ExperimentReadStatus read={read}/>
    <ExperimentPager page={data} change={setPage}/>
   </section>
   <p className="project-progress-note">教师初验后由平台终验。学生终验通过后发放奖励，全部参与学生通过后向领取教师发放一次。</p>
  </div>}
  <div className="modal-actions experiment-dialog-actions"><button onClick={onClose}>关闭</button></div>
 </div></div>;
}
