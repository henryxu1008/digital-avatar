import type {ReactNode} from 'react';
import type {ExperimentTemplate} from './experiments';

export function ExperimentProjectCard({project,used,children}:{project:ExperimentTemplate;used:number;children:ReactNode}){
 const official=!project.ownerId&&project.courseId===undefined;
 return <article className="experiment-library-card experiment-project-card">
  <div className="project-card-top">
   <span className="project-card-kind"><span className="project-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5.5c3-1 5.5-.6 8 1.2 2.5-1.8 5-2.2 8-1.2v13c-3-1-5.5-.6-8 1.2-2.5-1.8-5-2.2-8-1.2z"/><path d="M12 7v12"/></svg></span>{official?'官方项目':project.ownerId?'个人项目':'课程项目'}</span>
   <span className={'status experiment-status '+(project.enabled?'complete':'neutral')}>{project.enabled?'启用中':'已停用'}</span>
  </div>
  <div className="project-card-intro"><h3>{project.title}</h3><p title={project.references}><span>参考资料</span> {project.references}</p></div>
  <div className="project-card-facts">
   <div><span>参与范围</span><strong>{official?(project.teacherOnly?'仅教师安排':'师生均可使用'):'教师安排'}</strong></div>
   {official&&<><div><span>教师领取</span><strong>{used} / {project.claimLimit||'不限'} 次</strong></div><div><span>每师人数</span><strong>{project.studentsPerTeacher?project.studentsPerTeacher+' 人':'不限'}</strong></div></>}
  </div>
  <div className="project-card-rewards">
   <div><span>学生奖励</span><strong>{project.rewardPoints||0} <small>积分</small></strong></div>
   {official&&<div><span>教师奖励</span><strong>{project.teacherRewardPoints||0} <small>积分</small></strong></div>}
  </div>
  <div className="actions experiment-card-actions project-card-actions">{children}</div>
 </article>;
}
