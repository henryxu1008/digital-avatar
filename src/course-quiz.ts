import BigNumber from 'bignumber.js';
import {quizAttemptIsCorrect} from './quiz-attempt.ts';
import {normalizeUpstreamQuestion,upstreamPracticeEnabled} from '../shared/upstream-questions.ts';
import {gradeStructuredAnswer,isCalculationAnswer,responseParts,type BankQuestion} from '../shared/question-types.ts';
import {studyTime} from './study-time.ts';
import {prependQuizAttempt} from './quiz-index.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,audit} from './identity.ts';
export {quizAttemptIsCorrect,quizAttemptAnswer,quizAttemptExpectedAnswer} from './quiz-attempt.ts';
export {quizTypes,quizIsAutoGradable} from '../shared/question-types.ts';
export {upstreamPracticeEnabled as quizSelfTestEnabled,upstreamAssignmentEnabled as quizAssignmentEnabled} from '../shared/upstream-questions.ts';
export type QuizType=BankQuestion['type'];
export function quizType(q:Pick<QuizQuestion,'type'>):QuizType{return q.type??'单选题'}
export type QuizQuestion=Partial<BankQuestion>&{schoolPractice?:{revision:number;structured:boolean;blankCount?:number};id:string;courseId:number;courseGroupId?:string;point:string;material?:string;question:string;options:string[];correct:number;explanation:string;enabled:boolean;version:number};
export type QuizAttempt=Pick<QuizQuestion,'type'|'matchingLeft'|'matchingRight'|'blankAnswers'|'correctAnswers'>&{schoolFeedback?:{blankCount?:number};submittedAnswer?:string;expectedAnswer?:string;isCorrect?:boolean;id:string;studentId:string;courseId:number;questionId:string;version:number;point:string;material?:string;question:string;options:string[];selected:number;correct:number;explanation:string;createdAt:string};
export type QuizInput=Omit<QuizQuestion,'id'|'version'|'courseId'>&{id?:string};
function authorized(s:Store,u:User,courseId:number,role:User['role']){const actor=activeUser(s,u.id);return actor?.role===role&&courseIds(s,actor).includes(courseId)?actor:undefined}
function quizCourseGroup(s:Store,courseId:number){const course=s.courses.find(c=>c.id===courseId);return course?.courseGroupId?s.courses.filter(c=>c.courseGroupId===course.courseGroupId&&(!s.school||c.semester===course.semester)&&!c.teachingCancellation):course?[course]:[]}
function quizApplies(s:Store,q:QuizQuestion,courseId:number){const course=s.courses.find(c=>c.id===courseId),source=s.courses.find(c=>c.id===q.courseId);if(!course||course.teachingCancellation)return false;if(q.courseGroupId)return course.courseGroupId===q.courseGroupId;return q.courseId===courseId||!!course.courseGroupId&&source?.courseGroupId===course.courseGroupId}
function canManageQuizGroup(s:Store,u:User,courseId:number){const actor=activeUser(s,u.id),allowed=new Set(actor?courseIds(s,actor):[]),group=quizCourseGroup(s,courseId);return actor?.role==='教师端'&&!!group.length&&group.every(c=>allowed.has(c.id))}
export function sharedQuizMaterials(s:Store,courseId:number){const group=quizCourseGroup(s,courseId),course=s.courses.find(c=>c.id===courseId);return course?course.materials.filter(name=>group.every(c=>c.materials.includes(name))):[]}
export function quizQuestionsForCourse(s:Store,courseId:number){
 const course=s.courses.find(c=>c.id===courseId);
 if(!course||!quizCourseGroup(s,courseId).length)return [];
 // School practice is authorized per course, even for sections in the same group.
 if(s.school)return (s.quizQuestions??[]).filter(q=>q.courseId===courseId&&(s.school?.role==='教师端'||q.schoolPractice));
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
   q.blankAnswers,q.matchingLeft,q.matchingRight,q.tolerance,q.materialText,q.enabled,q.selfTestEnabled,q.assignmentEnabled]);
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
 // Match teaching.practice_events. Keep historical answers in totals, but
 // only a current, available self-test can identify their knowledge point.
 const labels=new Map(questions.filter(q=>upstreamPracticeEnabled(q)&&q.point.trim())
  .map(({id,version,point,material})=>[JSON.stringify([id,version]),{point,material}]));
 return (attempt:QuizAttempt)=>labels.get(JSON.stringify([attempt.questionId,attempt.version]));
}
export function saveQuestion(s:Store,u:User,courseId:number,input:QuizInput):Store{
 const actor=authorized(s,u,courseId,'教师端'),course=s.courses.find(c=>c.id===courseId),group=quizCourseGroup(s,courseId);
 if(!actor||!course||!canManageQuizGroup(s,actor,courseId))return s;
 const all=s.quizQuestions??[],questions=quizQuestionsForCourse(s,courseId);
 const old=input.id?questions.find(x=>x.id===input.id):undefined;
 if(input.id&&!old||input.material&&!sharedQuizMaterials(s,courseId).includes(input.material))return s;
 const id=old?.id??crypto.randomUUID(),type=input.type??old?.type??'单选题';
 const choice=type==='单选题'||type==='判断题';
 let bank:BankQuestion,previous:BankQuestion|undefined;
 try{
  // The local editor keeps draft controls for several types. Persist only the
  // fields for this type and validate through the same schema as imports.
  bank=normalizeUpstreamQuestion({
   id,version:old?.version??1,type,question:input.question,point:input.point,material:input.material||undefined,
   explanation:input.explanation.trim(),enabled:input.enabled,
   selfTestEnabled:input.selfTestEnabled??old?.selfTestEnabled,assignmentEnabled:input.assignmentEnabled??old?.assignmentEnabled,
   ...(choice||type==='多选题'||type==='排序题'?{options:input.options}:{}),
   ...(choice||type==='多选题'&&old&&input.correctAnswers===undefined?{correct:input.correct}:{}),
   ...(type==='多选题'||type==='排序题'||type==='连线题'?{correctAnswers:input.correctAnswers}:{}),
   ...(type==='连线题'?{matchingLeft:input.matchingLeft,matchingRight:input.matchingRight}:{}),
   ...(type==='填空题'?{blankAnswers:input.blankAnswers}:{}),
   ...(type==='计算题'?{tolerance:input.tolerance}:{}),
   ...(type==='材料分析题'?{materialText:input.materialText||undefined}:{}),
   ...(!choice&&!['多选题','排序题','连线题'].includes(type)?{answer:input.answer?.trim()}:{}),
  });
 }catch{return s}
 if(!bank.explanation||bank.question.length>(type==='材料分析题'?6000:500)||bank.point.length>100||
  questions.some(x=>x.id!==id&&x.question.trim()===bank.question))return s;
 if(old){
  try{previous=normalizeUpstreamQuestion({...old,enabled:input.enabled})}catch{/* Permit repairing a legacy row. */}
 }
 const contentChanged=!!old&&JSON.stringify(previous)!==JSON.stringify(bank);
 const version=bank.version+Number(contentChanged);
 const rows:QuizQuestion[]=group.map(c=>({...bank,version,courseId:c.id,courseGroupId:course.courseGroupId,
  options:bank.options??[],correct:bank.correct??bank.correctAnswers?.[0]??0}));
 const action=!old?'新增课程题库题目':contentChanged?'编辑课程题库题目':old.enabled!==input.enabled?(input.enabled?'启用':'停用')+'课程题目':'保存课程题目设置';
 return audit({...s,quizQuestions:[...all.filter(q=>q.id!==id),...rows]},actor,action);
}
export function removeQuestion(s:Store,u:User,courseId:number,id:string):Store{
 const actor=authorized(s,u,courseId,'教师端');
 if(!actor||!canManageQuizGroup(s,actor,courseId)||!quizQuestionsForCourse(s,courseId).some(q=>q.id===id))return s;
 return audit({...s,quizQuestions:(s.quizQuestions||[]).filter(q=>q.id!==id)},actor,'删除课程题库题目');
}
export function studentQuestions(s:Store,u:User,courseId:number){
 if(!authorized(s,u,courseId,'学生端'))return [];
 return quizQuestionsForCourse(s,courseId).filter(upstreamPracticeEnabled)
  .map(({correct,correctAnswers,explanation,blankAnswers,answer,tolerance,...q})=>({...q,blankCount:q.schoolPractice?.blankCount||blankAnswers?.length||(q.type==='填空题'?1:undefined)}));
}
export function submitQuiz(s:Store,u:User,courseId:number,questionId:string,version:number,selected:number|string|number[]|string[],attemptId:string):Store{
 if(s.school)return s;
 const actor=authorized(s,u,courseId,'学生端');
 if(!actor||!attemptId.trim()||attemptId.length>100)return s;
 const q=quizQuestionsForCourse(s,courseId).find(x=>x.id===questionId&&upstreamPracticeEnabled(x)&&x.version===version);
 if(!q||(s.quizAttempts||[]).some(a=>a.id===attemptId))return s;
 if(q.type&&q.type!=='单选题'&&q.type!=='判断题'){
  let bank:BankQuestion;
  try{bank=normalizeUpstreamQuestion(q)}catch{return s}
  const options=bank.type==='连线题'?bank.matchingRight:bank.options;
  // Upstream callers send indexes. The shared question controls send text keys.
  if(bank.type==='多选题'&&typeof selected==='string'){
   try{
    const entries:unknown=JSON.parse(selected);
    if(Array.isArray(entries)&&entries.every(Number.isInteger))selected=entries;
   }catch{return s}
  }
  if(Array.isArray(selected)){
   if(options)selected=JSON.stringify(selected.map(i=>typeof i==='number'&&Number.isInteger(i)?options[i]:null));
   else if(bank.type==='填空题')selected=JSON.stringify(selected);
   else return s;
  }else if(typeof selected!=='string')return s;
  else if(bank.type==='填空题'&&!bank.blankAnswers&&!responseParts(selected).length)selected=JSON.stringify([selected]);
  // Keep the upstream on-disk response shape for imported exercises.
  const grade=bank.type==='计算题'?(isCalculationAnswer(selected)?{
   answer:selected.trim(),isCorrect:new BigNumber(selected.trim()).minus(bank.answer!).abs().lte(bank.tolerance??0)
  }:undefined):gradeStructuredAnswer(bank,selected);
  if(!grade)return s;
  const submittedAnswer=options?JSON.stringify(responseParts(grade.answer).map(v=>options.indexOf(v))):
   bank.type==='填空题'&&!bank.blankAnswers?responseParts(grade.answer)[0]:grade.answer;
  return prependQuizAttempt(s,{id:attemptId,studentId:actor.id,courseId,questionId:q.id,version,point:q.point,material:q.material,
   question:q.question,type:q.type,options:q.options,matchingLeft:q.matchingLeft,matchingRight:q.matchingRight,
   blankAnswers:bank.blankAnswers,submittedAnswer,expectedAnswer:bank.answer,correctAnswers:bank.correctAnswers,
   selected:-1,correct:q.correct,isCorrect:grade.isCorrect,explanation:q.explanation,createdAt:new Date().toISOString()});
 }
 if(typeof selected!=='number'||!Number.isInteger(selected)||selected<0||selected>=q.options.length)return s;
 const attempt:QuizAttempt={id:attemptId,studentId:actor.id,courseId,questionId:q.id,version:q.version,point:q.point,material:q.material,question:q.question,type:q.type,options:[...q.options],selected,correct:q.correct,explanation:q.explanation,createdAt:new Date().toISOString()};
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
  const key=JSON.stringify([attempt.studentId,attempt.courseId,attempt.questionId]);
  if(time>(latest.get(key)?.time??-Infinity))latest.set(key,{attempt,time});
 }
 return [...latest.values()].sort((a,b)=>b.time-a.time).map(row=>row.attempt);
}
export function quizSummary(attempts:QuizAttempt[]){
 const records=latestQuizAttempts(attempts),groups=new Map<string,QuizAttempt[]>();
 for(const a of records){const rows=groups.get(a.point)||[];rows.push(a);groups.set(a.point,rows)}
 return {answered:records.length,correct:records.filter(quizAttemptIsCorrect).length,wrong:records.filter(a=>!quizAttemptIsCorrect(a)),points:[...groups].map(([point,rows])=>({point,total:rows.length,correct:rows.filter(quizAttemptIsCorrect).length}))};
}
