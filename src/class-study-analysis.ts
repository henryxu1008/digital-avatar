import {quizAttemptIsCorrect} from './quiz-attempt.ts';
import type {Course,Store,User,Work} from './identity.ts';
import {activeClassStudentIds,activeUser,courseIds,isLinkedStudyCourse,scopedState} from './identity.ts';
import {latestQuizAttempts,quizQuestionsForCourse,studyQuestionLabels} from './course-quiz.ts';
import type {QuizAttempt} from './course-quiz.ts';
import type {ServiceUsage} from './service-policy.ts';
import {studyEvidence} from './study-evidence.ts';
import {studyTime} from './study-time.ts';
import {quizActivity,validAnswer} from './quiz-index.ts';
import {localDay as dayKey} from './course-lifecycle.ts';
import {reviewRowsForStudy} from './study-review.ts';
import {enoughClassAnswers,publishedBands} from '../shared/study-policy.ts';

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
function submitted(work:Pick<Work,'status'>){return work.status==='待批阅'||work.status==='待发布'||work.status==='已发布'}

type ActivityEvent={time:number;count?:number;kind:'questions'|'quizzes'|'resources'|'submissions'};
type ResultByPoint={studentId:string;point:string;material?:string;recognized:boolean;correct:boolean};
type StudentActivity={
 id:string;name:string;works:Pick<Work,'id'|'title'|'status'|'score'>[];latest:ResultByPoint[];
 reviews:ReturnType<typeof reviewRowsForStudy>;events:ActivityEvent[];questions:number;
 last:number|null;hasRecord:boolean;submitted:number;completedResources:number;
};

// Both teacher views use one authorized roster, one point lookup and one
// timeline. An assignment status is historical evidence even when its exact
// submission time is unknown. Only verifiable instants count as activity.
export function teacherCourseActivity(store:Store,viewer:User,courseId:number,works:Work[],now:Date){
 const rows=new Map<string,StudentActivity>(),teacher=activeUser(store,viewer.id),course=store.courses.find(c=>c.id===courseId);
 const cutoff=now.getTime();
 if(!Number.isFinite(cutoff)||teacher?.role!=='教师端'||!course||!isLinkedStudyCourse(course)||!courseIds(store,teacher).includes(courseId))return rows;
 const grouped=new Map<string,{works:Work[];attempts:QuizAttempt[];usage:ServiceUsage[]}>();
 for(const id of activeClassStudentIds(store,course.classId))grouped.set(id,{works:[],attempts:[],usage:[]});
 for(const work of works)if(work.courseId===courseId)grouped.get(work.studentId)?.works.push(work);
 for(const attempt of store.quizAttempts||[])if(attempt.courseId===courseId)grouped.get(attempt.studentId)?.attempts.push(attempt);
 for(const usage of store.serviceUsage||[])if(usage.courseId===courseId)grouped.get(usage.buyerId)?.usage.push(usage);
 const bank=quizQuestionsForCourse(store,courseId),labelFor=studyQuestionLabels(bank);
 for(const [id,inputs] of grouped){
  const evidence=studyEvidence(store,teacher,id,courseId,inputs);
  const events:ActivityEvent[]=[],attempts:QuizAttempt[]=[];
  let last:number|null=null,questions=0,submissionCount=0;
  function record(value:string|undefined,kind:ActivityEvent['kind'],count=1){
   const time=studyTime(value);
   if(!Number.isFinite(time)||time>cutoff)return;
   events.push({time,kind,...(count>1?{count}:{})});
   if(last===null||time>last)last=time;
   if(kind==='questions')questions++;
   return time;
  }
  for(const e of evidence.events)if(e.kind!=='自测')record(e.time,e.kind==='提问'?'questions':'resources');
  for(const a of evidence.attempts){
   if(!validAnswer(a))continue;
   for(const day of quizActivity(a))record(day.time,'quizzes',day.count);
   const time=studyTime(a.createdAt);
   if(Number.isFinite(time)&&time<=cutoff)attempts.push(a);
  }
  for(const work of inputs.works)if(submitted(work)){
   submissionCount++;
   record(work.submittedAt,'submissions');
  }
  const reviews=reviewRowsForStudy(store,teacher,id,courseId,attempts,inputs.works,bank);
  // The views only receive correctness and current course labels, never a
  // Studio focus, the student's answer or an out-of-date point snapshot.
  const latest=latestQuizAttempts(attempts).map(a=>{
   const label=labelFor(a);
   return {studentId:id,recognized:!!label,point:label?.point||'其他自测（未关联课程题库）',
    material:label?.material,correct:quizAttemptIsCorrect(a)};
  });
  const workSummary=inputs.works.map(({id,title,status,score})=>({id,title,status,score:status==='已发布'?score:0}));
  rows.set(id,{id,name:activeUser(store,id)!.name,works:workSummary,latest,reviews,events,questions,
   last,completedResources:evidence.completed,hasRecord:events.length>0||submissionCount>0,submitted:submissionCount});
 }
 return rows;
}

export function teacherQuizSummary(latest:ResultByPoint[]){
 const groups=new Map<string,{point:string;material?:string;recognized:boolean;answered:number;correct:number;students:Set<string>}>();
 let correct=0;
 for(const {point,material,recognized,correct:ok,studentId} of latest){
  const key=JSON.stringify([recognized,point,material||'']);
  const g=groups.get(key)||{point,material,recognized,answered:0,correct:0,students:new Set<string>()};
  g.answered++;if(ok){g.correct++;correct++}g.students.add(studentId);groups.set(key,g);
 }
 const points=[...groups.values()].map(({students,...g})=>({...g,studentCoverage:students.size,accuracy:rate(g.correct,g.answered)!,
  enough:enoughClassAnswers({...g,studentCoverage:students.size})}))
  .sort((a,b)=>Number(b.enough)-Number(a.enough)||Number(b.recognized)-Number(a.recognized)||a.accuracy-b.accuracy||b.answered-a.answered||a.point.localeCompare(b.point,'zh-CN'));
 return {answered:latest.length,correct,points};
}

export function publishedGradeSummary(works:StudentActivity['works']){
 const published=works.filter(w=>w.status==='已发布');
 const scores=published.filter(w=>Number.isFinite(w.score)&&w.score>=0&&w.score<=100);
 return {published,scores,average:scores.length?scores.reduce((n,w)=>n+w.score,0)/scores.length:null};
}

/** Read-only, single-course snapshot. Only the behavior window is time
 * filtered; the assignment, latest quiz answer and published-score
 * denominators describe all visible records for this course. */
export function classStudyReport(store:Store,viewer:User,classId:string,courseId:number,days:ClassStudyDays=7,now=new Date()){
 const {teacher,courses,classes}=classStudyScope(store,viewer),course=courses.find(c=>c.id===courseId&&c.classId===classId),cls=classes.find(c=>c.id===classId);
 if(!teacher||!course||!cls||!classStudyWindows.includes(days)||!Number.isFinite(now.getTime()))return null;
 const roster=[...teacherCourseActivity(store,teacher,course.id,store.works,now).values()];
 const works=roster.flatMap(r=>r.works);
 const from=new Date(now);from.setHours(0,0,0,0);from.setDate(from.getDate()-(days-1));
 const dates=Array.from({length:days},(_,i)=>{const d=new Date(from);d.setDate(d.getDate()+i);return {date:dayKey(d),active:new Set<string>(),questions:0,quizzes:0,resources:0,submissions:0}});
 const byDay=new Map(dates.map(d=>[d.date,d]));
 const active=new Set<string>();
 const students=roster.map(({id,name,latest,works,submitted,events,reviews})=>{
  for(const {time,kind,count=1} of events){
   if(time<from.getTime())continue;
   const d=byDay.get(dayKey(new Date(time)));if(!d)continue;
   d[kind]+=count;d.active.add(id);active.add(id);
  }
  return {id,name,quizAnswered:latest.length,active:active.has(id),submitted,assigned:works.length,
   pending:reviews.filter(r=>r.status==='待复习'||r.status==='复习中').length};
 });
 const quiz=teacherQuizSummary(roster.flatMap(s=>s.latest));
 const participants=students.filter(s=>s.quizAnswered>0).length;
 const {published,scores,average}=publishedGradeSummary(works);
 const bands=publishedBands(scores);
 const submittedCount=works.filter(submitted).length;
 const pending=students.reduce((n,s)=>n+s.pending,0);
 const trend=dates.map(({active:seen,...day})=>({...day,active:seen.size}));
 const official=store.schoolStudy?.reports[courseId];
 if(official&&official.days===days&&official.trend.length){
  const byStudent=new Map(official.students.map(s=>[s.studentId,s]));
  const participating=official.students.filter(s=>s.quizAnswered>0).length;
  return {course,cls,total:official.students.length,active:official.active,days,
   from:official.trend[0].date,to:official.trend.at(-1)!.date,trend:official.trend,
   submission:{assigned:official.assigned,submitted:official.submitted,rate:rate(official.submitted,official.assigned)},
   quiz:{answered:official.quizAnswered,correct:official.quizCorrect,accuracy:rate(official.quizCorrect,official.quizAnswered),
    participants:participating,notParticipated:official.students.length-participating},
   grades:{published:official.published,valid:official.published,average:official.average,bands},
   pending,knowledge:official.knowledge.map(p=>({...p,accuracy:rate(p.correct,p.answered)!,enough:enoughClassAnswers(p)})),
   students:students.flatMap(s=>{
    const row=byStudent.get(s.id);
    if(!row)return [];
    const date=row.lastActivityAt?new Intl.DateTimeFormat('sv-SE',{timeZone:official.timeZone}).format(new Date(row.lastActivityAt)):'';
    return [{...s,active:date>=official.trend[0].date,quizAnswered:row.quizAnswered,submitted:row.submitted,assigned:row.assigned}];
   }),hasData:official.assigned>0||official.quizAnswered>0||official.active>0||pending>0};
 }
 return {course,cls,total:students.length,active:active.size,days,from:dayKey(from),to:dayKey(now),trend,
  submission:{assigned:works.length,submitted:submittedCount,rate:rate(submittedCount,works.length)},
  quiz:{answered:quiz.answered,correct:quiz.correct,accuracy:rate(quiz.correct,quiz.answered),participants,notParticipated:students.length-participants},
  grades:{published:published.length,valid:scores.length,average,bands},
  pending,knowledge:quiz.points,students,
  hasData:works.length>0||quiz.answered>0||active.size>0||pending>0};
}
