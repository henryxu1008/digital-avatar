import type {ReactNode} from 'react';
import {BookOpen,Layers3} from 'lucide-react';
import {openExperimentReward} from './experiments';
import type {ExperimentTemplate} from './experiments';

export function ExperimentProjectCard({project,used,openUsed,status,courseLabel,children}:{project:ExperimentTemplate;used:number;openUsed:number;status:string;courseLabel?:string;children:ReactNode}){
 const official=!project.ownerId&&project.courseId===undefined;
 const rewards=official&&!project.teacherOnly?[['完成奖励',openExperimentReward(project)]]:[
  ['安排学生',project.rewardPoints||0],['教师指导',project.teacherRewardPoints||0]
 ].filter(([,points])=>Number(points)>0);
 return <article className="experiment-library-card experiment-project-card">
  <div className="project-card-top">
   <span className="project-card-kind"><span className="project-card-icon" aria-hidden="true">{official?<Layers3 size={19}/>:<BookOpen size={19}/>}</span>{official?'官方项目':project.ownerId?'个人项目':'课程项目'}</span>
   <span className={'status experiment-status '+(project.enabled?'complete':'neutral')}>{status}</span>
  </div>
  <div className="project-card-intro"><h3>{project.title}</h3><p title={project.references}>{project.references||'暂无参考资料'}</p></div>
  <div className="project-card-facts">
   <div><span>参与范围</span><strong>{official?(project.teacherOnly?'仅教师安排':'师生均可使用'):'教师安排'}</strong></div>
   {official?project.teacherOnly?<><div><span>教师领取</span><strong>{used} / {project.claimLimit||'不限'}</strong></div><div><span>每师人数</span><strong>{project.studentsPerTeacher?project.studentsPerTeacher+' 人':'不限'}</strong></div></>:<div><span>总领取次数</span><strong>{openUsed} / {project.openClaimLimit||'不限'}</strong></div>:<div><span>项目归属</span><strong>{courseLabel||'本人实验库'}</strong></div>}
  </div>
  {!!rewards.length&&<div className="project-card-rewards" aria-label="积分奖励">
   {rewards.map(([label,points])=><div key={label}><span>{label}</span><strong>{points} <small>积分</small></strong></div>)}
  </div>}
  <div className="actions experiment-card-actions project-card-actions">{children}</div>
 </article>;
}
