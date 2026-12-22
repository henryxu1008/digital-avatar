import {useState} from 'react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {canFinalizeExperiment,experimentAssignmentsFor,experimentRewardReceipt,type ExperimentTemplate} from './experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ExperimentDialogHeader} from './experiment-dialog-header';

export function ExperimentProjectActivity({store,user,project,onClose,onReview}:{store:Store;user:User;project:ExperimentTemplate;onClose:()=>void;onReview:(id:string)=>void}){
 const [filter,setFilter]=useState('全部');
 const ref=useDialogKeyboard(true,onClose);
 const permitted=canManageAdminPage(store,user,'实训统计');
 const assignments=permitted?experimentAssignmentsFor(store,user).filter(a=>a.templateId===project.id&&!a.demo):[];
 const runs=(store.experimentRuns||[]).filter(r=>assignments.some(a=>a.id===r.assignmentId));
 const name=(id:string)=>store.users.find(u=>u.id===id)?.name||'已注销用户';
 const paidStudents=runs.filter(r=>!!experimentRewardReceipt(store,r)).length;
 const paidTeachers=assignments.filter(a=>store.personal[a.teacherId]?.ledger.some(l=>l.grantId==='exp-teacher-reward:'+a.id)).length;
 const stats=[['教师领取',String(assignments.length)],['待平台终验',String(runs.filter(r=>r.status==='待平台终验').length)],['已通过',String(runs.filter(r=>r.status==='已验收').length)],['奖励到账',paidStudents+' 学生 · '+paidTeachers+' 教师']];
 return <div className="overlay" onClick={onClose}><div className="modal experiment-modal experiment-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="进度与奖励" onClick={e=>e.stopPropagation()}>
  <ExperimentDialogHeader title="进度与奖励" subtitle={project.title} onClose={onClose}/>
  {!permitted?<div className="experiment-dialog-body"><p role="alert">当前角色没有实训统计权限，请联系管理员查看。</p></div>:<div className="experiment-dialog-body experiment-dialog-grid">
   <main className="experiment-dialog-main">
    <div className="experiment-dialog-section-title"><h3>领取与验收记录</h3><span>{runs.filter(r=>filter==='全部'||r.status===filter).length} 条</span></div>
    <div className="project-activity-list">{assignments.map(a=>{
     const rows=runs.filter(r=>r.assignmentId===a.id&&(filter==='全部'||r.status===filter));
     if(!rows.length)return null;
     const teacherPaid=store.personal[a.teacherId]?.ledger.some(l=>l.grantId==='exp-teacher-reward:'+a.id);
     return <section key={a.id}><h3>{name(a.teacherId)} · {store.courses.find(c=>c.id===a.courseId)?.name||'课程'}</h3>
      <p className="muted">截止 {a.dueDate} · 教师奖励 {a.teacherRewardPoints||0} 积分 · {a.teacherRewardPoints?(teacherPaid?'已到账':'待全部通过'):'无奖励'}</p>
      {rows.map(r=><div className="experiment-participant-row" key={r.id}><span>{name(r.studentId)} · {r.status}</span><div className="project-row-actions"><small>{a.rewardPoints?(experimentRewardReceipt(store,r)?'奖励已到账':r.status==='已验收'?'奖励待核对':'奖励待终验'):'无奖励'}</small>{r.status==='待平台终验'&&canFinalizeExperiment(store,user)&&<button className="primary" onClick={()=>onReview(r.id)}>平台终验</button>}</div></div>)}
     </section>
    })}</div>
    {!runs.some(r=>filter==='全部'||r.status===filter)&&<div className="experiment-dialog-empty"><strong>{assignments.length?'暂无符合筛选条件的记录':'暂无教师领取'}</strong><p>{assignments.length?'切换验收状态查看其他记录。':'教师领取并安排学生后，记录会显示在这里。'}</p>{filter!=='全部'&&<button onClick={()=>setFilter('全部')}>查看全部</button>}</div>}
   </main>
   <aside className="experiment-dialog-aside">
    <h3>项目概览</h3><div className="project-activity-stats">{stats.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <label className="field">验收状态<select aria-label="验收状态" value={filter} onChange={e=>setFilter(e.target.value)}>{['全部','待开始','进行中','待验收','待平台终验','需补充','已验收'].map(v=><option key={v}>{v}</option>)}</select></label>
    <p className="experiment-dialog-note">教师初验后由平台终验。学生终验通过后发放奖励，全部参与学生通过后向领取教师发放一次。</p>
   </aside>
  </div>}
  <div className="modal-actions experiment-dialog-actions"><button onClick={onClose}>关闭</button></div>
 </div></div>;
}
