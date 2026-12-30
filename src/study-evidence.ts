import {studioAttempt,studioAnswered} from './student-quiz-ai.ts';
import {serviceActivity} from './commerce-index.ts';
import type {Store,User} from './identity.ts';
import {withChatEvidence} from './chat-references.ts';
import {activeUser,courseIds,visibleCourseChats} from './identity.ts';
import {visibleQuizAttempts,quizSummary,studentQuestions} from './course-quiz.ts';
import type {QuizAttempt} from './course-quiz.ts';
import {artifactsFor} from './learning-artifacts.ts';
import {artifactCardCount} from './learning-summary.ts';
import {materialLocation,materialSections} from './course-materials.ts';
import {studyTime} from './study-time.ts';
import {quizActivity,studioRuns} from './quiz-index.ts';
import type {ServiceUsage} from './service-policy.ts';

// Each source has its own turn ID. Two independent questions can share a
// millisecond. A service turn is recorded on completion, even if it costs zero.
function courseQuestionTimes(s:Store,student:User,cid:number,usageRows:ServiceUsage[]){
 const times=new Map<string,string>();
 const record=(key:string,time:number)=>{
  if(!times.has(key)&&Number.isFinite(time))times.set(key,new Date(time).toISOString());
 };
 for(const chat of visibleCourseChats(withChatEvidence(s,student.id,true),student,cid))if(Number.isFinite(chat.time))record('chat:'+chat.time,new Date(chat.time).getTime());
 for(const usage of usageRows){
  if(usage.buyerId!==student.id||usage.courseId!==cid||typeof usage.id!=='string'||!usage.id.trim())continue;
  record('service:'+usage.id,studyTime(usage.time));
 }
 // Older home-page questions had only a ledger entry. Current service
 // charges and AI course-chat charges are already covered above.
 for(const row of s.personal[student.id]?.ledger||[]){
  if(row.courseId===cid&&row.amount<0&&row.reason.startsWith('智能体对话：')&&row.id>1000000000000)
   record('legacy:'+row.id,new Date(row.id).getTime());
 }
 return [...times.values()];
}
function studentScope(s:Store,viewer:User,studentId:string,cid:number){const v=activeUser(s,viewer.id),student=activeUser(s,studentId);if(!v||student?.role!=='学生端'||!courseIds(s,v).includes(cid)||!courseIds(s,student).includes(cid)||!(v.role==='教师端'||v.role==='学生端'&&v.id===studentId))return undefined;return student}
type StudyInputs={attempts:QuizAttempt[];usage:ServiceUsage[]};
export function studyEvidence(s:Store,viewer:User,studentId:string,cid:number,grouped?:StudyInputs){
 const actor=studentScope(s,viewer,studentId,cid),c=s.courses.find(c=>c.id===cid);
 if(!actor||!c)return {attempts:[] as QuizAttempt[],points:[] as {point:string;material?:string;kind?:'章节'|'知识点'}[],events:[] as {time:string;count?:number;kind:'提问'|'自测'|'资源完成'}[],questions:0,completed:0};
 const artifacts=artifactsFor(s,actor).filter(a=>a.courseId===cid&&a.studio);
 const attempts=grouped?grouped.attempts.filter(a=>a.courseId===cid&&a.studentId===studentId):visibleQuizAttempts(s,actor,cid);
 const points:{point:string;material?:string;kind?:'章节'|'知识点'}[]=grouped?[]:studentQuestions(s,actor,cid).map(q=>({point:q.point,material:q.material,kind:'知识点'}));
 const events:{time:string;count?:number;kind:'提问'|'自测'|'资源完成'}[]=[];
 const questions=courseQuestionTimes(s,actor,cid,grouped?.usage??s.serviceUsage??[]);
 for(const time of questions)events.push({time,kind:'提问'});
 const activity=serviceActivity(s,actor.id,cid);
 for(const {time,count} of activity)events.push({time,kind:'提问',...(count>1?{count}:{})});

 let completed=0;
 for(const item of artifacts){const p=item.studyProgress,o=item.studio!;const quizzes=o.quiz||[];if(o.kind==='自测题')for(const q of quizzes)points.push({point:materialLocation(c,q.source)?.chapter||q.source,material:q.source,kind:'章节'});if(!p)continue;const time=p.updatedAt||'';
  if(o.kind==='自测题')for(const {run,counts} of studioRuns(p))quizzes.forEach((q,i)=>{
   const point=o.focus||materialLocation(c,q.source)?.chapter||q.source;
   const result=studioAttempt(q,run.answers[i]);
   if(!result)return;
   const stats=counts?.get(i);
   attempts.push({id:item.id+':'+run.id+':'+i,studentId:actor.id,courseId:cid,questionId:'studio:'+item.id+':'+i,
    version:1,point,material:q.source,question:q.question,options:q.options,...result,
    explanation:'原文答案：'+q.answer+' · '+q.label,createdAt:run.createdAt,...(stats?{__quizStats:stats}:{})});
  });
  const cards=o.kind==='记忆闪卡'?artifactCardCount(item):0;
  const done=o.kind==='自测题'&&quizzes.length>0&&quizzes.every((q,i)=>studioAnswered(q,p.answers[i]))||
   cards>0&&new Set(p.mastered.filter(i=>Number.isInteger(i)&&i>=0&&i<cards)).size===cards;
  if(done){completed++;if(time)events.push({time,kind:'资源完成'})}
 }
 if(!grouped){const outline=materialSections(c);for(const book of outline.books)for(const chapter of book.chapters)if(!points.some(p=>p.material&&chapter.files.includes(p.material)))points.push({point:chapter.chapter,material:chapter.files[0],kind:'章节'});for(const material of outline.unassigned)if(!points.some(p=>p.material===material))points.push({point:material,material,kind:'章节'})}
 for(const a of attempts)for(const {time,count} of quizActivity(a)){
  if(time)events.push({time,kind:'自测',...(count>1?{count}:{})});
 }
 return {attempts,points,events,questions:questions.length+activity.reduce((n,d)=>n+d.count,0),completed}
}
export function studentLearningSummary(s:Store,u:User,cids:number[]){
 const evidence=cids.map(cid=>({cid,...studyEvidence(s,u,u.id,cid)}));
 const attempts=evidence.flatMap(e=>e.attempts),quiz=quizSummary(attempts);
 const knowledge=evidence.flatMap(e=>{
  const points=new Map<string,{point:string;material?:string;kind?:'章节'|'知识点'}>();
  const key=(p:{point:string;material?:string})=>JSON.stringify([p.point,p.material||'']);
  const groups=new Map<string,QuizAttempt[]>();
  for(const p of e.points)if(!points.has(key(p)))points.set(key(p),p);
  for(const a of e.attempts){
   const k=key(a);
   if(!points.has(k))points.set(k,a);
   const items=groups.get(k);if(items)items.push(a);else groups.set(k,[a]);
  }
  return Array.from(points,([k,p])=>{
   const q=quizSummary(groups.get(k)??[]);
   return {courseId:e.cid,point:p.point,kind:p.kind||'知识点',material:p.material,total:q.answered,correct:q.correct};
  });
 });
 return {quiz,knowledge,events:evidence.flatMap(e=>e.events),questions:evidence.reduce((n,e)=>n+e.questions,0),completed:evidence.reduce((n,e)=>n+e.completed,0)};
}
