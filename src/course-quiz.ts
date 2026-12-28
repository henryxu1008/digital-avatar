import BigNumber from 'bignumber.js';
import {quizAttemptIsCorrect} from './quiz-attempt.ts';
import {normalizeUpstreamQuestion,upstreamPracticeEnabled} from '../shared/upstream-questions.ts';
import {gradeStructuredAnswer,isCalculationAnswer,responseParts,type BankQuestion} from '../shared/question-types.ts';
import {studyTime} from './study-time.ts';
import {prependQuizAttempt} from './quiz-index.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,audit} from './identity.ts';
export type QuizQuestion=Partial<BankQuestion>&{id:string;courseId:number;courseGroupId?:string;point:string;material?:string;question:string;options:string[];correct:number;explanation:string;enabled:boolean;version:number};
export type QuizAttempt=Pick<QuizQuestion,'type'|'matchingLeft'|'matchingRight'|'blankAnswers'|'correctAnswers'>&{submittedAnswer?:string;expectedAnswer?:string;isCorrect?:boolean;id:string;studentId:string;courseId:number;questionId:string;version:number;point:string;material?:string;question:string;options:string[];selected:number;correct:number;explanation:string;createdAt:string};
export type QuizInput=Omit<QuizQuestion,'id'|'version'|'courseId'>&{id?:string};
function authorized(s:Store,u:User,courseId:number,role:User['role']){const actor=activeUser(s,u.id);return actor?.role===role&&courseIds(s,actor).includes(courseId)?actor:undefined}
function quizCourseGroup(s:Store,courseId:number){const course=s.courses.find(c=>c.id===courseId);return course?.courseGroupId?s.courses.filter(c=>c.courseGroupId===course.courseGroupId&&!c.teachingCancellation):course?[course]:[]}
function quizApplies(s:Store,q:QuizQuestion,courseId:number){const course=s.courses.find(c=>c.id===courseId),source=s.courses.find(c=>c.id===q.courseId);if(!course||course.teachingCancellation)return false;if(q.courseGroupId)return course.courseGroupId===q.courseGroupId;return q.courseId===courseId||!!course.courseGroupId&&source?.courseGroupId===course.courseGroupId}
function canManageQuizGroup(s:Store,u:User,courseId:number){const actor=activeUser(s,u.id),allowed=new Set(actor?courseIds(s,actor):[]),group=quizCourseGroup(s,courseId);return actor?.role==='教师端'&&!!group.length&&group.every(c=>allowed.has(c.id))}
export function sharedQuizMaterials(s:Store,courseId:number){const group=quizCourseGroup(s,courseId),course=s.courses.find(c=>c.id===courseId);return course?course.materials.filter(name=>group.every(c=>c.materials.includes(name))):[]}
export function quizQuestionsForCourse(s:Store,courseId:number){
 const course=s.courses.find(c=>c.id===courseId);
 if(!course||!quizCourseGroup(s,courseId).length)return [];
 const materials=sharedQuizMaterials(s,courseId),seen=new Set<string>(),ids=new Set<string>();
 const rows=(s.quizQuestions??[]).filter(q=>quizApplies(s,q,courseId))
  .sort((a,b)=>Number(b.courseId===courseId)-Number(a.courseId===courseId));
 return rows.filter(q=>{
  // Prefer this section's version and switches even if a sibling still has
  // an enabled copy under the same source ID.
  if(ids.has(q.id))return false;
  ids.add(q.id);
  const key=JSON.stringify([q.question.trim().replace(/\s+/g,' ').toLocaleLowerCase(),q.point.trim().toLocaleLowerCase(),
   q.material??'',(q.options??[]).map(x=>x.trim()),q.correct,q.explanation.trim(),q.type,q.correctAnswers,q.answer,
   q.blankAnswers,q.matchingLeft,q.matchingRight,q.tolerance,q.selfTestEnabled,q.assignmentEnabled]);
  if(seen.has(key))return false;
  seen.add(key);
  return true;
 }).map(q=>({...q,options:q.options??[],courseId,courseGroupId:course.courseGroupId,
  material:q.material&&materials.includes(q.material)?q.material:undefined}));
}
export function teacherQuestions(s:Store,u:User,courseId:number){return authorized(s,u,courseId,'教师端')&&canManageQuizGroup(s,u,courseId)?quizQuestionsForCourse(s,courseId):[]}
// A teacher may report on the points assessed in their class without
// acquiring the right to edit the bank for all linked classes.
export function studyQuestionLabels(questions:QuizQuestion[]){
 const labels=new Map(questions.map(({id,version,point,material})=>[JSON.stringify([id,version]),{point,material}]));
 return (attempt:QuizAttempt)=>labels.get(JSON.stringify([attempt.questionId,attempt.version]));
}
export function saveQuestion(s:Store,u:User,courseId:number,input:QuizInput):Store{
 const actor=authorized(s,u,courseId,'教师端'),course=s.courses.find(c=>c.id===courseId),group=quizCourseGroup(s,courseId);
 if(!actor||!course||!canManageQuizGroup(s,actor,courseId))return s;
 const question=input.question.trim(),point=input.point.trim(),explanation=input.explanation.trim(),options=(input.options??[]).map(x=>x.trim());
 const commonMaterials=sharedQuizMaterials(s,courseId);
 if(!question||question.length>500||!point||point.length>100||!explanation||explanation.length>1000||options.length<2||options.length>6||options.some(x=>!x||x.length>200)||new Set(options).size!==options.length||!Number.isInteger(input.correct)||input.correct<0||input.correct>=options.length||input.material&&!commonMaterials.includes(input.material))return s;
 const all=s.quizQuestions||[],old=input.id?quizQuestionsForCourse(s,courseId).find(x=>x.id===input.id):undefined;
 if(input.id&&!old||quizQuestionsForCourse(s,courseId).some(x=>x.id!==input.id&&x.question.trim()===question))return s;
 const material=input.material||undefined;
 // The legacy editor can change single-choice questions only.
 if((input.type&&input.type!=='单选题')||(old?.type&&old.type!=='单选题'))return s;
 const selfTestEnabled=input.selfTestEnabled??old?.selfTestEnabled,assignmentEnabled=input.assignmentEnabled??old?.assignmentEnabled;
 const contentChanged=!!old&&((selfTestEnabled??true)!==(old.selfTestEnabled??true)||(assignmentEnabled??true)!==(old.assignmentEnabled??true)||old.point!==point||old.material!==material||old.question!==question||old.correct!==input.correct||old.explanation!==explanation||old.options.length!==options.length||old.options.some((option,index)=>option!==options[index]));
 const id=old?.id||crypto.randomUUID(),version=old?old.version+(contentChanged?1:0):1;
 const rows:QuizQuestion[]=group.map(c=>({id,courseId:c.id,courseGroupId:course.courseGroupId,point,material:material&&c.materials.includes(material)?material:undefined,question,options,correct:input.correct,explanation,enabled:input.enabled,version,type:input.type??old?.type,selfTestEnabled,assignmentEnabled}));
 const action=!old?'新增课程自测题':contentChanged?'编辑课程自测题':old.enabled!==input.enabled?(input.enabled?'发布':'停用')+'课程自测题':'保存课程自测题设置';
 return audit({...s,quizQuestions:[...all.filter(q=>q.id!==id),...rows]},actor,action);
}
export function removeQuestion(s:Store,u:User,courseId:number,id:string):Store{
 const actor=authorized(s,u,courseId,'教师端');
 if(!actor||!canManageQuizGroup(s,actor,courseId)||!quizQuestionsForCourse(s,courseId).some(q=>q.id===id))return s;
 return audit({...s,quizQuestions:(s.quizQuestions||[]).filter(q=>q.id!==id)},actor,'删除课程自测题');
}
export function studentQuestions(s:Store,u:User,courseId:number){
 if(!authorized(s,u,courseId,'学生端'))return [];
 return quizQuestionsForCourse(s,courseId).filter(upstreamPracticeEnabled)
  .map(({correct,correctAnswers,explanation,blankAnswers,answer,tolerance,...q})=>({...q,blankCount:blankAnswers?.length||(q.type==='填空题'?1:undefined)}));
}
export function submitQuiz(s:Store,u:User,courseId:number,questionId:string,version:number,selected:number|string,attemptId:string):Store{
 const actor=authorized(s,u,courseId,'学生端');
 if(!actor||!attemptId.trim()||attemptId.length>100)return s;
 const q=quizQuestionsForCourse(s,courseId).find(x=>x.id===questionId&&upstreamPracticeEnabled(x)&&x.version===version);
 if(!q||(s.quizAttempts||[]).some(a=>a.id===attemptId))return s;
 if(q.type&&q.type!=='单选题'&&q.type!=='判断题'){
  if(typeof selected!=='string')return s;
  let bank:BankQuestion;
  try{bank=normalizeUpstreamQuestion(q)}catch{return s}
  // Keep the upstream on-disk response shape for imported exercises.
  const grade=bank.type==='计算题'?(isCalculationAnswer(selected)?{
   answer:selected.trim(),isCorrect:new BigNumber(selected.trim()).minus(bank.answer!).abs().lte(bank.tolerance??0)
  }:undefined):gradeStructuredAnswer(bank,selected);
  if(!grade)return s;
  const options=bank.type==='连线题'?bank.matchingRight:bank.options;
  const submittedAnswer=options?JSON.stringify(responseParts(grade.answer).map(v=>options.indexOf(v))):
   bank.type==='填空题'&&!bank.blankAnswers?responseParts(grade.answer)[0]:grade.answer;
  return prependQuizAttempt(s,{id:attemptId,studentId:actor.id,courseId,questionId:q.id,version,point:q.point,material:q.material,
   question:q.question,type:q.type,options:q.options,matchingLeft:q.matchingLeft,matchingRight:q.matchingRight,
   blankAnswers:bank.blankAnswers,submittedAnswer,expectedAnswer:bank.answer,correctAnswers:bank.correctAnswers,
   selected:-1,correct:q.correct,isCorrect:grade.isCorrect,explanation:q.explanation,createdAt:new Date().toISOString()});
 }
 if(typeof selected!=='number'||!Number.isInteger(selected)||selected<0||selected>=q.options.length)return s;
 const attempt:QuizAttempt={id:attemptId,studentId:actor.id,courseId,questionId:q.id,version:q.version,point:q.point,material:q.material,question:q.question,options:[...q.options],selected,correct:q.correct,explanation:q.explanation,createdAt:new Date().toISOString()};
 return prependQuizAttempt(s,attempt);
}
export function visibleQuizAttempts(s:Store,u:User,courseId:number){
 const actor=activeUser(s,u.id);if(!actor||!courseIds(s,actor).includes(courseId))return [];
 const course=s.courses.find(c=>c.id===courseId),cls=s.classes.find(c=>c.id===course?.classId);
 if(!cls)return [];
 return (s.quizAttempts||[]).filter(a=>a.courseId===courseId&&(actor.role==='学生端'?a.studentId===actor.id:actor.role==='教师端'&&cls.studentIds.includes(a.studentId)));
}
export function latestQuizAttempts(attempts:QuizAttempt[]){
 const latest=new Map<string,{attempt:QuizAttempt;time:number}>();
 for(const attempt of attempts){
  const time=studyTime(attempt.createdAt);
  if(!Number.isFinite(time))continue;
  const key=attempt.studentId+':'+attempt.questionId;
  if(time>(latest.get(key)?.time??-Infinity))latest.set(key,{attempt,time});
 }
 return [...latest.values()].sort((a,b)=>b.time-a.time).map(row=>row.attempt);
}
export function quizSummary(attempts:QuizAttempt[]){
 const records=latestQuizAttempts(attempts),groups=new Map<string,QuizAttempt[]>();
 for(const a of records){const rows=groups.get(a.point)||[];rows.push(a);groups.set(a.point,rows)}
 return {answered:records.length,correct:records.filter(quizAttemptIsCorrect).length,wrong:records.filter(a=>!quizAttemptIsCorrect(a)),points:[...groups].map(([point,rows])=>({point,total:rows.length,correct:rows.filter(quizAttemptIsCorrect).length}))};
}
