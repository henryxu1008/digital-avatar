import type {Course,Store} from './identity';
import {courseDisplayLabel} from './course-display';
import './student-workbench.css';
import './student-workspace-layout.css';

const paths={
 book:'M4 5.5c3-1 5.5-.5 8 1.5 2.5-2 5-2.5 8-1.5v13c-3-1-5.5-.5-8 1.5-2.5-2-5-2.5-8-1.5z M12 7v13',
 source:'M5 4h11l3 3v13H5z M15 4v4h4 M8 12h8 M8 16h6',
 chat:'M5 5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M7 10h10 M7 14h6',
 studio:'M12 3l2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3z',
} as const;
export function StudentWorkbenchIcon({name}:{name:keyof typeof paths}){
 return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
export function StudentWorkbenchHeading({store,course,courses,onCourse}:{store:Store;course:Course;courses:Course[];onCourse:(c:Course)=>void}){
 return <header className="study-workbench-heading">
  <div className="study-workbench-title"><span className="study-heading-icon"><StudentWorkbenchIcon name="book"/></span>
   <div><span className="study-heading-kicker">课程学习</span><h1>AI学习工作台</h1><p>结合课程原文开展预习、答疑与复习。</p></div>
  </div>
  <label className="study-course-select"><span>当前课程</span><select aria-label="工作台当前课程" value={course.id} onChange={e=>{const next=courses.find(c=>c.id===Number(e.target.value));if(next)onCourse(next)}}>
   {courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}
  </select></label>
 </header>;
}
