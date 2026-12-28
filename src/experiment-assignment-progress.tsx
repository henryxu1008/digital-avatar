import type {Store,User} from './identity';
import {ExperimentPager,useExperimentPage,ExperimentReadStatus} from './experiment-reader';
import {useState} from 'react';
import {CheckCircle2,Search,Users,ArrowUpRight} from 'lucide-react';
import {ProfilePhoto} from './profile-photo-field';

type Participant={id:string;name:string;photo?:string;status:string;canReview:boolean};

export function ExperimentAssignmentProgress({participants:preview,store,user,assignmentId,teacherReward,onOpen,onReview}:{
 participants:Participant[];store:Store;user:User;assignmentId:string;
 teacherReward?:{points:number;paid:boolean};
 onOpen:(id:string)=>void;
 onReview:(id:string)=>void;
}){
 const [query,setQuery]=useState(''),[status,setStatus]=useState('');
 const [page,setPage]=useState(0);
 const read=useExperimentPage(store,user,{view:'detail',jobId:assignmentId,progressPage:page,progressQuery:query,progressStatus:status});
 const totals=read.data?.state.totals.get(assignmentId);
 const people=read.data?.store.users;
 const participants=read.data?.store.experimentRuns?.map(r=>{
  const u=people?.find(u=>u.id===r.studentId);
  return {id:r.id,name:u?.name??r.studentId,photo:u?.profilePhoto,status:r.status,
   canReview:r.status==='待验收'&&read.data?.store.experimentAssignments?.find(a=>a.id===assignmentId)?.teacherId===user.id};
 })??preview;
 const passed=totals?.accepted??participants.filter(p=>p.status==='已验收').length;
 const count=totals?.total??participants.length;
 const percent=count?Math.round(passed/count*100):0;
 const statuses=totals?Object.keys(totals.states):[...new Set(participants.map(p=>p.status))];
 const visible=read.partial?read.loading?[]:participants:participants.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase())&&(!status||p.status===status));
 return <section className="experiment-assignment-progress">
  <div className="experiment-guide-section-heading"><span aria-hidden="true"><Users size={18}/></span><h3>参与学生与进度</h3></div>
  <div className="experiment-progress-summary"><div><strong>{passed}<small> / {count}</small></strong><span>已验收</span></div><b>{percent}%</b></div>
  <div className="experiment-assignment-meter" role="progressbar" aria-label="验收进度" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><i style={{width:percent+'%'}}/></div>
  {(count>6||read.partial)&&<div className="experiment-progress-filters"><label><Search size={16}/><input aria-label="搜索参与学生" placeholder="搜索学生" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
   <select aria-label="筛选验收状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="">全部状态</option>{statuses.map(s=><option key={s}>{s}</option>)}</select></div>}
  <div className="experiment-assignment-participants">
   {visible.map(p=><div className="experiment-assignment-person" key={p.id}>
    <ProfilePhoto className="experiment-person-avatar" photo={p.photo} name={p.name}/>
    <div className="experiment-person-copy"><strong>{p.name}</strong><span className={'experiment-assignment-status'+(p.status==='已验收'?' passed':p.status==='待验收'?' pending':'')}>{p.status}</span></div>
    {p.canReview?<button type="button" className="primary" onClick={()=>onReview(p.id)}>教师初验</button>:
     <button type="button" onClick={()=>onOpen(p.id)}>{p.status==='待开始'?'查看任务':'查看成果'} <ArrowUpRight size={14}/></button>}
   </div>)}
   {!visible.length&&!read.loading&&!read.error&&<p className="experiment-assignment-muted">{count?'没有匹配的学生':'暂无参与学生'}</p>}
  </div>
  <ExperimentReadStatus read={read}/>
  <ExperimentPager page={read.data&&{count:read.data.progressCount,index:read.data.progressPage,size:20}} change={setPage}/>
  {teacherReward&&teacherReward.points>0&&<div className="experiment-assignment-reward"><CheckCircle2 size={16} aria-hidden="true"/><span>教师奖励 {teacherReward.points} 积分 · {teacherReward.paid?'已到账':'全部学生通过后发放'}</span></div>}
 </section>;
}
