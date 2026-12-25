import {CalendarDays,BookOpen,ClipboardCheck,FileStack} from 'lucide-react';
import type {ExperimentAssignment} from './experiments';

export function ExperimentAssignmentSummary({assignment,course}:{assignment:ExperimentAssignment;course:string}){
 return <div className="experiment-assignment-summary">
  <section><div className="experiment-guide-section-heading"><span aria-hidden="true"><CalendarDays size={18}/></span><h3>安排信息</h3></div>
   <dl><div><dt>关联课程</dt><dd>{course}</dd></div><div><dt>截止日期</dt><dd>{assignment.dueDate}</dd></div>
   <div><dt>实验奖励</dt><dd>{assignment.rewardPoints?assignment.rewardPoints+' 积分 / 人':'无学生奖励'}</dd></div></dl>
  </section>
  <details><summary><BookOpen size={17}/> 实验要求</summary>
   <h4><FileStack size={15}/> 参考资料</h4><p>{assignment.references||'暂无参考资料'}</p>
   <h4><ClipboardCheck size={15}/> 验收标准</h4><p>{assignment.acceptance||'尚未填写'}</p>
   <h4>实验步骤</h4><p>{assignment.guide||'尚未填写'}</p>
  </details>
 </div>;
}
