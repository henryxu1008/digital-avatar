import type {Course,Store,User,Work} from './identity.ts';
import {activeClassStudentIds,activeUser,isLinkedStudyCourse,scopedState} from './identity.ts';
import {latestQuizAttempts,quizSummary,teacherQuestions} from './course-quiz.ts';
import type {QuizAttempt} from './course-quiz.ts';
import {studyEvidence} from './study-evidence.ts';
import {reviewRows} from './study-review.ts';

export const classStudyWindows=[7,14,30] as const;
export type ClassStudyDays=typeof classStudyWindows[number];

// Re-resolve the current teacher and use the same course owner as the
// individual view. A class assignment alone is not a course assignment.
export function classStudyScope(store:Store,viewer:User){
 const teacher=activeUser(store,viewer.id);
 if(teacher?.role!=='教师端')return {teacher:undefined,courses:[] as Course[],classes:[] as Store['classes']};
 const courses=scopedState(store,teacher).courses.filter(isLinkedStudyCourse);
 const classes=store.classes.filter(c=>courses.some(course=>course.classId===c.id));
 return {teacher,courses,classes};
}

const rate=(n:number,d:number)=>d?Math.round(n/d*100):null;
const dayKey=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
function validAttempt(a:QuizAttempt,id:string,cid:number,now:Date){
 const time=Date.parse(a.createdAt);
 return a.studentId===id&&a.courseId===cid&&Number.isFinite(time)&&time<=now.getTime()&&Array.isArray(a.options)&&a.options.length>=2&&a.options.every(o=>typeof o==='string'&&!!o.trim())&&Number.isInteger(a.selected)&&Number.isInteger(a.correct)&&a.selected>=0&&a.correct>=0&&a.selected<a.options.length&&a.correct<a.options.length;
}
function submitted(work:Work){return work.status==='待批阅'||work.status==='待发布'||work.status==='已发布'}

/** Read-only, single-course snapshot. Only the behavior window is time
 * filtered; the assignment, latest quiz answer and published-score
 * denominators describe all visible records for this course. */
export function classStudyReport(store:Store,viewer:User,classId:string,courseId:number,days:ClassStudyDays=7,now=new Date()){
 const {teacher,courses,classes}=classStudyScope(store,viewer),course=courses.find(c=>c.id===courseId&&c.classId===classId),cls=classes.find(c=>c.id===classId);
 if(!teacher||!course||!cls||!classStudyWindows.includes(days)||!Number.isFinite(now.getTime()))return null;
 const roster=activeClassStudentIds(store,cls.id).map(id=>activeUser(store,id)!).filter(u=>u.role==='学生端');
 const studentIds=new Set(roster.map(u=>u.id));
 const works=scopedState(store,teacher).works.filter(w=>w.courseId===course.id&&studentIds.has(w.studentId));
 const byStudent=new Map<string,Work[]>();
 for(const w of works){const rows=byStudent.get(w.studentId)||[];rows.push(w);byStudent.set(w.studentId,rows)}
 const from=new Date(now);from.setHours(0,0,0,0);from.setDate(from.getDate()-(days-1));
 const dates=Array.from({length:days},(_,i)=>{const d=new Date(from);d.setDate(d.getDate()+i);return {date:dayKey(d),active:new Set<string>(),questions:0,quizzes:0,resources:0,submissions:0}});
 const byDay=new Map(dates.map(d=>[d.date,d]));
 const active=new Set<string>();
 const students=roster.map(student=>{
  const evidence=studyEvidence(store,teacher,student.id,course.id);
  const attempts=evidence.attempts.filter(a=>validAttempt(a,student.id,course.id,now));
  const studentWorks=byStudent.get(student.id)||[];
  const record=(time:string,kind:'questions'|'quizzes'|'resources'|'submissions')=>{
   const t=Date.parse(time);if(!Number.isFinite(t)||t<from.getTime()||t>now.getTime())return;
   const d=byDay.get(dayKey(new Date(t)));if(!d)return;
   d[kind]++;d.active.add(student.id);active.add(student.id);
  };
  for(const event of evidence.events)if(event.kind!=='自测')record(event.time,event.kind==='提问'?'questions':'resources');
  for(const attempt of attempts)record(attempt.createdAt,'quizzes');
  for(const w of studentWorks)if(submitted(w)&&w.submittedAt)record(w.submittedAt,'submissions');
  const reviews=reviewRows(store,teacher,student.id,[course.id],a=>validAttempt(a,student.id,course.id,now));
  return {id:student.id,name:student.name,attempts,active:active.has(student.id),submitted:studentWorks.filter(submitted).length,assigned:studentWorks.length,
   pending:reviews.filter(r=>r.status==='待复习'||r.status==='复习中').length};
 });
 const attempts=students.flatMap(s=>s.attempts),latest=latestQuizAttempts(attempts),quiz=quizSummary(attempts);
 const participants=new Set(latest.map(a=>a.studentId)).size;
 // Only current course-owned point labels are eligible for named class
 // statistics or AI. Student-created studio focus/answers/questions stay local
 // and are represented by an unclassified aggregate, never raw private text.
 const points=teacherQuestions(store,teacher,course.id);
 const known=new Map(points.map(p=>[JSON.stringify([p.id,p.version]),p]));
 const groups=new Map<string,{point:string;material?:string;recognized:boolean;answered:number;correct:number;students:Set<string>}>();
 for(const a of latest){
  const p=known.get(JSON.stringify([a.questionId,a.version]));
  const material=p?.material&&course.materials.includes(p.material)?p.material:undefined;
  const point=p?.point||'其他自测（未关联课程题库）';
  const key=JSON.stringify([!!p,point,material||'']);
  const g=groups.get(key)||{point,material,recognized:!!p,answered:0,correct:0,students:new Set<string>()};
  g.answered++;if(a.selected===a.correct)g.correct++;g.students.add(a.studentId);groups.set(key,g);
 }
 const knowledge=[...groups.values()].map(({students:coverage,...g})=>({...g,studentCoverage:coverage.size,accuracy:rate(g.correct,g.answered)!,
  enough:g.recognized&&g.answered>=3&&coverage.size>=2}))
  .sort((a,b)=>Number(b.enough)-Number(a.enough)||Number(b.recognized)-Number(a.recognized)||a.accuracy-b.accuracy||b.answered-a.answered||a.point.localeCompare(b.point,'zh-CN'));
 const published=works.filter(w=>w.status==='已发布'),scores=published.filter(w=>Number.isFinite(w.score)&&w.score>=0&&w.score<=100);
 const bands=[{label:'<60',min:0,max:60},{label:'60–<70',min:60,max:70},{label:'70–<80',min:70,max:80},{label:'80–<90',min:80,max:90},{label:'90–100',min:90,max:101}]
  .map(b=>({label:b.label,count:scores.filter(w=>w.score>=b.min&&w.score<b.max).length}));
 const submittedCount=works.filter(submitted).length;
 const pending=students.reduce((n,s)=>n+s.pending,0);
 const trend=dates.map(({active:seen,...day})=>({...day,active:seen.size}));
 return {course,cls,total:students.length,active:active.size,days,from:dayKey(from),to:dayKey(now),trend,
  submission:{assigned:works.length,submitted:submittedCount,rate:rate(submittedCount,works.length)},
  quiz:{answered:quiz.answered,correct:quiz.correct,accuracy:rate(quiz.correct,quiz.answered),participants,notParticipated:students.length-participants},
  grades:{published:published.length,valid:scores.length,average:scores.length?scores.reduce((n,w)=>n+w.score,0)/scores.length:null,bands},
  pending,knowledge,students:students.map(({attempts,...s})=>({...s,quizAnswered:quizSummary(attempts).answered})),
  hasData:works.length>0||quiz.answered>0||active.size>0||pending>0};
}
