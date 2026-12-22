import {CheckCircle2,Users} from 'lucide-react';

type Participant={id:string;name:string;status:string;canReview:boolean};

export function ExperimentAssignmentProgress({participants,teacherReward,onOpen,onReview}:{
 participants:Participant[];
 teacherReward?:{points:number;paid:boolean};
 onOpen:(id:string)=>void;
 onReview:(id:string)=>void;
}){
 const passed=participants.filter(p=>p.status==='已验收').length;
 const percent=participants.length?Math.round(passed/participants.length*100):0;
 return <section className="experiment-assignment-progress">
  <div className="experiment-guide-section-heading"><span aria-hidden="true"><Users size={18}/></span><h3>参与学生与进度</h3></div>
  <div className="experiment-assignment-count"><strong>{passed}<small> / {participants.length}</small></strong><span>已验收</span></div>
  <div className="experiment-assignment-meter" role="progressbar" aria-label="验收进度" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><i style={{width:percent+'%'}}/></div>
  <div className="experiment-assignment-participants">
   {participants.length?participants.map(p=><div className="experiment-assignment-person" key={p.id}>
    <div><strong>{p.name}</strong><span className={'experiment-assignment-status'+(p.status==='已验收'?' passed':'')}>{p.status}</span></div>
    <div className="experiment-assignment-person-actions"><button type="button" onClick={()=>onOpen(p.id)}>{p.status==='待开始'?'查看任务':'查看成果'}</button>{p.canReview&&<button type="button" className="primary" onClick={()=>onReview(p.id)}>教师初验</button>}</div>
   </div>):<p className="experiment-assignment-muted">暂无参与学生</p>}
  </div>
  {teacherReward&&teacherReward.points>0&&<div className="experiment-assignment-reward"><CheckCircle2 size={16} aria-hidden="true"/><span>教师奖励 {teacherReward.points} 积分 · {teacherReward.paid?'已到账':'全部学生通过后发放'}</span></div>}
 </section>;
}
