import type {Store,User} from './identity.ts';
import {activeUser,courseIds,audit} from './identity.ts';
export const quizTypes=['单选题','多选题','判断题','填空题','简答题','论述题','案例分析题','排序题','连线题','计算题','材料分析题'] as const;
export type QuizType=typeof quizTypes[number];
export type QuizQuestion={id:string;courseId:number;courseGroupId?:string;point:string;material?:string;question:string;type?:QuizType;options?:string[];matchingLeft?:string[];matchingRight?:string[];blankAnswers?:string[][];blankCount?:number;tolerance?:number;correct:number;correctAnswers?:number[];answer?:string;explanation:string;enabled:boolean;selfTestEnabled?:boolean;assignmentEnabled?:boolean;version:number};
export type QuizAttempt={id:string;studentId:string;courseId:number;questionId:string;version:number;point:string;material?:string;question:string;type?:QuizType;options:string[];matchingLeft?:string[];matchingRight?:string[];blankAnswers?:string[][];selected:number;correct:number;submittedAnswer?:string;correctAnswers?:number[];expectedAnswer?:string;isCorrect?:boolean;explanation:string;createdAt:string};
export type QuizInput=Omit<QuizQuestion,'id'|'version'|'courseId'>&{id?:string};
export function quizType(q:Pick<QuizQuestion,'type'>):QuizType{return q.type||'单选题'}
export function quizIsAutoGradable(type:QuizType){return ['单选题','多选题','判断题','填空题','排序题','连线题','计算题'].includes(type)}
export function quizSelfTestEnabled(q:Pick<QuizQuestion,'type'|'enabled'|'selfTestEnabled'>){return q.enabled&&quizIsAutoGradable(quizType(q))&&(q.selfTestEnabled??true)}
export function quizAssignmentEnabled(q:Pick<QuizQuestion,'enabled'|'assignmentEnabled'>){return q.enabled&&(q.assignmentEnabled??true)}
function authorized(s:Store,u:User,courseId:number,role:User['role']){const actor=activeUser(s,u.id);return actor?.role===role&&courseIds(s,actor).includes(courseId)?actor:undefined}
function quizCourseGroup(s:Store,courseId:number){const course=s.courses.find(c=>c.id===courseId);return course?.courseGroupId?s.courses.filter(c=>c.courseGroupId===course.courseGroupId&&!c.teachingCancellation):course?[course]:[]}
function quizApplies(s:Store,q:QuizQuestion,courseId:number){const course=s.courses.find(c=>c.id===courseId),source=s.courses.find(c=>c.id===q.courseId);if(!course||course.teachingCancellation)return false;if(q.courseGroupId)return course.courseGroupId===q.courseGroupId;return q.courseId===courseId||!!course.courseGroupId&&source?.courseGroupId===course.courseGroupId}
function canManageQuizGroup(s:Store,u:User,courseId:number){const actor=activeUser(s,u.id),allowed=new Set(actor?courseIds(s,actor):[]),group=quizCourseGroup(s,courseId);return actor?.role==='教师端'&&!!group.length&&group.every(c=>allowed.has(c.id))}
export function sharedQuizMaterials(s:Store,courseId:number){const group=quizCourseGroup(s,courseId),course=s.courses.find(c=>c.id===courseId);return course?course.materials.filter(name=>group.every(c=>c.materials.includes(name))):[]}
export function quizQuestionsForCourse(s:Store,courseId:number){const course=s.courses.find(c=>c.id===courseId),group=quizCourseGroup(s,courseId);if(!course||!group.length)return [];const seen=new Set<string>(),rows=(s.quizQuestions||[]).filter(q=>quizApplies(s,q,courseId)).sort((a,b)=>Number(b.courseId===courseId)-Number(a.courseId===courseId));return rows.filter(q=>{const key=JSON.stringify([q.question.trim().replace(/\s+/g,' ').toLocaleLowerCase(),quizType(q),q.point.trim().toLocaleLowerCase(),q.material||'',q.options||[],q.matchingLeft||[],q.matchingRight||[],q.blankAnswers||[],q.correct,q.correctAnswers||[],q.answer||'',q.tolerance||0,q.explanation.trim()]);if(seen.has(key))return false;seen.add(key);return true}).map(q=>({...q,courseId,courseGroupId:course.courseGroupId,material:q.material&&sharedQuizMaterials(s,courseId).includes(q.material)?q.material:undefined}))}
export function teacherQuestions(s:Store,u:User,courseId:number){return authorized(s,u,courseId,'教师端')&&canManageQuizGroup(s,u,courseId)?quizQuestionsForCourse(s,courseId):[]}
function validInput(input:QuizInput,commonMaterials:string[]){
 const type=quizType(input),question=input.question.trim(),point=input.point.trim(),explanation=input.explanation.trim(),options=(input.options||[]).map(x=>x.trim()),rawCorrectAnswers=input.correctAnswers||[],correctAnswers=type==='多选题'?[...new Set(rawCorrectAnswers)].sort((a,b)=>a-b):[...rawCorrectAnswers],answer=(input.answer||'').trim(),blankAnswers=(input.blankAnswers||[]).map(row=>row.map(x=>x.trim())),matchingLeft=(input.matchingLeft||[]).map(x=>x.trim()),matchingRight=(input.matchingRight||[]).map(x=>x.trim());
 const selfTestEnabled=input.enabled&&input.selfTestEnabled===false?false:input.selfTestEnabled??(input.enabled&&quizIsAutoGradable(type)),assignmentEnabled=input.assignmentEnabled??input.enabled;
 if(!quizTypes.includes(type)||!question||question.length>(['案例分析题','材料分析题'].includes(type)?6000:500)||!point||point.length>100||!explanation||explanation.length>2000||input.material&&!commonMaterials.includes(input.material))return false;
 if(selfTestEnabled&&!quizIsAutoGradable(type))return false;
 if(type==='单选题')return options.length>=2&&options.length<=6&&options.every(Boolean)&&new Set(options).size===options.length&&Number.isInteger(input.correct)&&input.correct>=0&&input.correct<options.length;
 if(type==='多选题')return options.length>=2&&options.length<=6&&options.every(Boolean)&&new Set(options).size===options.length&&correctAnswers.length>=1&&correctAnswers.every(i=>Number.isInteger(i)&&i>=0&&i<options.length);
 if(type==='判断题')return options.length===2&&options[0]==='正确'&&options[1]==='错误'&&(input.correct===0||input.correct===1);
 if(type==='填空题')return blankAnswers.length?blankAnswers.length<=10&&blankAnswers.every(row=>row.length>0&&row.length<=10&&row.every(x=>!!x&&x.length<=200)):!!answer&&answer.length<=1000&&answer.split(/\r?\n/).every(x=>!!x.trim());
 if(type==='排序题')return options.length>=2&&options.length<=10&&options.every(Boolean)&&new Set(options).size===options.length&&correctAnswers.length===options.length&&new Set(correctAnswers).size===options.length&&correctAnswers.every(i=>Number.isInteger(i)&&i>=0&&i<options.length);
 if(type==='连线题')return matchingLeft.length>=2&&matchingLeft.length<=10&&matchingRight.length===matchingLeft.length&&matchingLeft.every(Boolean)&&matchingRight.every(Boolean)&&new Set(matchingLeft).size===matchingLeft.length&&new Set(matchingRight).size===matchingRight.length&&correctAnswers.length===matchingLeft.length&&correctAnswers.every(i=>Number.isInteger(i)&&i>=0&&i<matchingRight.length);
 if(type==='计算题')return !!answer&&answer.length<=1000&&Number.isFinite(input.tolerance||0)&&(input.tolerance||0)>=0&&(input.tolerance||0)<=1000000;
 return !!answer&&answer.length<=6000;
}
export function saveQuestion(s:Store,u:User,courseId:number,input:QuizInput):Store{
 const actor=authorized(s,u,courseId,'教师端'),course=s.courses.find(c=>c.id===courseId),group=quizCourseGroup(s,courseId);
 if(!actor||!course||!canManageQuizGroup(s,actor,courseId)||!validInput(input,sharedQuizMaterials(s,courseId)))return s;
 const type=quizType(input),options=type==='判断题'?['正确','错误']:(input.options||[]).map(x=>x.trim()),correctAnswers=['多选题','排序题','连线题'].includes(type)?[...(input.correctAnswers||[])]:undefined,matchingLeft=type==='连线题'?(input.matchingLeft||[]).map(x=>x.trim()):undefined,matchingRight=type==='连线题'?(input.matchingRight||[]).map(x=>x.trim()):undefined,blankAnswers=type==='填空题'&&input.blankAnswers?.length?input.blankAnswers.map(row=>row.map(x=>x.trim())):undefined,tolerance=type==='计算题'?input.tolerance||0:undefined,answer=['填空题','简答题','论述题','案例分析题','计算题','材料分析题'].includes(type)?input.answer?.trim():undefined;
 const question=input.question.trim(),point=input.point.trim(),explanation=input.explanation.trim(),all=s.quizQuestions||[],old=input.id?quizQuestionsForCourse(s,courseId).find(x=>x.id===input.id):undefined;
 if(input.id&&!old||quizQuestionsForCourse(s,courseId).some(x=>x.id!==input.id&&x.question.trim()===question))return s;
 const material=input.material||undefined;
 const selfTestEnabled=input.enabled&&!old?.enabled&&input.selfTestEnabled===false?quizIsAutoGradable(type):input.selfTestEnabled??(input.enabled&&quizIsAutoGradable(type)),assignmentEnabled=input.assignmentEnabled??input.enabled;
 const oldSelfTestEnabled=old?(old.selfTestEnabled??(old.enabled&&quizIsAutoGradable(quizType(old)))):selfTestEnabled,oldAssignmentEnabled=old?(old.assignmentEnabled??old.enabled):assignmentEnabled;
 const contentChanged=!!old&&(quizType(old)!==type||old.point!==point||old.material!==material||old.question!==question||old.correct!==input.correct||JSON.stringify(old.correctAnswers||[])!==JSON.stringify(correctAnswers||[])||JSON.stringify(old.blankAnswers||[])!==JSON.stringify(blankAnswers||[])||old.answer!==answer||old.explanation!==explanation||old.tolerance!==tolerance||oldSelfTestEnabled!==selfTestEnabled||oldAssignmentEnabled!==assignmentEnabled||JSON.stringify(old.matchingLeft||[])!==JSON.stringify(matchingLeft||[])||JSON.stringify(old.matchingRight||[])!==JSON.stringify(matchingRight||[])||JSON.stringify(old.options||[])!==JSON.stringify(options));
 const id=old?.id||crypto.randomUUID(),version=old?old.version+(contentChanged?1:0):1;
 const rows:QuizQuestion[]=group.map(c=>({id,courseId:c.id,courseGroupId:course.courseGroupId,point,material:material&&c.materials.includes(material)?material:undefined,question,type,options,matchingLeft,matchingRight,blankAnswers,tolerance,correct:['多选题','排序题','连线题'].includes(type)?(correctAnswers?.[0]??0):input.correct,correctAnswers,answer,explanation,enabled:input.enabled,selfTestEnabled:selfTestEnabled&&quizIsAutoGradable(type),assignmentEnabled,version}));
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
 return quizQuestionsForCourse(s,courseId).filter(quizSelfTestEnabled).map(({correct,correctAnswers,answer,explanation,blankAnswers,...q})=>({...q,blankCount:blankAnswers?.length||0}));
}
const normalize=(value:string)=>value.trim().toLocaleLowerCase().replace(/[\s，。；;、,.!?！？：:]+/g,'');
export function quizAttemptIsCorrect(a:QuizAttempt){return a.isCorrect??(a.selected===a.correct)}
export function quizAttemptAnswer(a:QuizAttempt){const type=a.type||'单选题';if(['多选题','排序题'].includes(type)){try{return (JSON.parse(a.submittedAnswer||'[]') as number[]).map(i=>a.options[i]).filter(Boolean).join(type==='排序题'?' → ':'、')}catch{return ''}}if(type==='连线题'){try{return (JSON.parse(a.submittedAnswer||'[]') as number[]).map((i,index)=>(a.matchingLeft||[])[index]+' → '+(a.matchingRight||[])[i]).join('；')}catch{return ''}}if(type==='填空题'&&a.blankAnswers?.length){try{return (JSON.parse(a.submittedAnswer||'[]') as string[]).join('；')}catch{return ''}}if(['填空题','计算题'].includes(type))return a.submittedAnswer||'';return a.options[a.selected]||a.submittedAnswer||''}
export function quizAttemptExpectedAnswer(a:QuizAttempt){const type=a.type||'单选题';if(type==='多选题')return (a.correctAnswers||[a.correct]).map(i=>a.options[i]).filter(Boolean).join('、');if(type==='排序题')return (a.correctAnswers||[]).map(i=>a.options[i]).filter(Boolean).join(' → ');if(type==='连线题')return (a.correctAnswers||[]).map((i,index)=>(a.matchingLeft||[])[index]+' → '+(a.matchingRight||[])[i]).join('；');if(type==='填空题'&&a.blankAnswers?.length)return a.blankAnswers.map(row=>row.join(' / ')).join('；');if(['填空题','计算题'].includes(type))return a.expectedAnswer||'';return a.options[a.correct]||a.expectedAnswer||''}
export function submitQuiz(s:Store,u:User,courseId:number,questionId:string,version:number,response:number|string|number[]|string[],attemptId:string):Store{
 const actor=authorized(s,u,courseId,'学生端');
 if(!actor||!attemptId.trim()||attemptId.length>100||(s.quizAttempts||[]).some(a=>a.id===attemptId))return s;
 const q=quizQuestionsForCourse(s,courseId).find(x=>x.id===questionId&&x.version===version);if(!q||!quizSelfTestEnabled(q)||!quizIsAutoGradable(quizType(q)))return s;
  const type=quizType(q),optionList=q.options||[];let selected=-1,submittedAnswer='',correct=q.correct,isCorrect=false,correctAnswers=q.correctAnswers;
 if(type==='单选题'||type==='判断题'){
  if(!Number.isInteger(response)||Number(response)<0||Number(response)>=optionList.length)return s;
  selected=Number(response);submittedAnswer=String(selected);isCorrect=selected===q.correct;
 }else if(type==='多选题'){
  let chosen:unknown=Array.isArray(response)?response:undefined;if(typeof response==='string'){try{chosen=JSON.parse(response) as unknown}catch{return s}}
  if(!Array.isArray(chosen)||!chosen.length||chosen.some(i=>!Number.isInteger(i)||i<0||i>=optionList.length)||new Set(chosen).size!==chosen.length)return s;
  const normalized=[...chosen].sort((a,b)=>a-b);correctAnswers=q.correctAnswers||[q.correct];submittedAnswer=JSON.stringify(normalized);isCorrect=JSON.stringify(normalized)===JSON.stringify([...correctAnswers].sort((a,b)=>a-b));
 }else if(type==='排序题'||type==='连线题'){
  const count=type==='排序题'?optionList.length:(q.matchingLeft||[]).length,choices=type==='排序题'?optionList.length:(q.matchingRight||[]).length;
  if(!Array.isArray(response))return s;const values=response as number[];if(values.length!==count||values.some(i=>!Number.isInteger(i)||i<0||i>=choices)||type==='排序题'&&new Set(values).size!==values.length)return s;
  const expected=q.correctAnswers||[];submittedAnswer=JSON.stringify(values);correctAnswers=expected;isCorrect=JSON.stringify(values)===JSON.stringify(expected);
 }else{
  if(type==='填空题'&&q.blankAnswers?.length){let values:unknown=Array.isArray(response)?response:undefined;if(typeof response==='string'){try{values=JSON.parse(response) as unknown}catch{return s}}if(!Array.isArray(values)||values.length!==q.blankAnswers.length||values.some(x=>typeof x!=='string'||!x.trim()||x.length>200))return s;const answers=values as string[];submittedAnswer=JSON.stringify(answers);isCorrect=answers.every((value,i)=>q.blankAnswers![i].some(expected=>normalize(expected)===normalize(value)))}
  else{if(typeof response!=='string'||!response.trim()||response.length>1000)return s;submittedAnswer=response.trim();const accepted=(q.answer||'').split(/\r?\n/).map(normalize).filter(Boolean);isCorrect=accepted.includes(normalize(submittedAnswer));if(type==='计算题'){const n=Number(submittedAnswer),expected=Number((q.answer||'').split(/\r?\n/)[0]);if(Number.isFinite(n)&&Number.isFinite(expected))isCorrect=Math.abs(n-expected)<=(q.tolerance||0)}}
 }
 const attempt:QuizAttempt={id:attemptId,studentId:actor.id,courseId,questionId:q.id,version:q.version,point:q.point,material:q.material,question:q.question,type,options:optionList.slice(),matchingLeft:q.matchingLeft,matchingRight:q.matchingRight,blankAnswers:q.blankAnswers,selected,correct,submittedAnswer,correctAnswers,expectedAnswer:q.answer,isCorrect,explanation:q.explanation,createdAt:new Date().toISOString()};
 return {...s,quizAttempts:[attempt,...(s.quizAttempts||[])]};
}
export function visibleQuizAttempts(s:Store,u:User,courseId:number){
 const actor=activeUser(s,u.id);if(!actor||!courseIds(s,actor).includes(courseId))return [];
 const course=s.courses.find(c=>c.id===courseId),cls=s.classes.find(c=>c.id===course?.classId);
 if(!cls)return [];
 return (s.quizAttempts||[]).filter(a=>a.courseId===courseId&&(actor.role==='学生端'?a.studentId===actor.id:actor.role==='教师端'&&cls.studentIds.includes(a.studentId)));
}
export function latestQuizAttempts(attempts:QuizAttempt[]){
 const latest=new Map<string,QuizAttempt>();
 for(const a of [...attempts].sort((x,y)=>y.createdAt.localeCompare(x.createdAt)))if(!latest.has(a.studentId+':'+a.questionId))latest.set(a.studentId+':'+a.questionId,a);
 return [...latest.values()];
}
export function quizSummary(attempts:QuizAttempt[]){
 const records=latestQuizAttempts(attempts),groups=new Map<string,QuizAttempt[]>();
 for(const a of records){const rows=groups.get(a.point)||[];rows.push(a);groups.set(a.point,rows)}
 const correct=quizAttemptIsCorrect;
 return {answered:records.length,correct:records.filter(correct).length,wrong:records.filter(a=>!correct(a)),points:[...groups].map(([point,rows])=>({point,total:rows.length,correct:rows.filter(correct).length}))};
}
