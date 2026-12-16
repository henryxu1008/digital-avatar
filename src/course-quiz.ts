import type {Store,User} from './identity.ts';
import {activeUser,courseIds,audit} from './identity.ts';
export type QuizQuestion={id:string;courseId:number;point:string;material?:string;question:string;options:string[];correct:number;explanation:string;enabled:boolean;version:number};
export type QuizAttempt={id:string;studentId:string;courseId:number;questionId:string;version:number;point:string;material?:string;question:string;options:string[];selected:number;correct:number;explanation:string;createdAt:string};
export type QuizInput=Omit<QuizQuestion,'id'|'version'|'courseId'>&{id?:string};
function authorized(s:Store,u:User,courseId:number,role:User['role']){const actor=activeUser(s,u.id);return actor?.role===role&&courseIds(s,actor).includes(courseId)?actor:undefined}
export function teacherQuestions(s:Store,u:User,courseId:number){return authorized(s,u,courseId,'教师端')?(s.quizQuestions||[]).filter(q=>q.courseId===courseId):[]}
export function saveQuestion(s:Store,u:User,courseId:number,input:QuizInput):Store{
 const actor=authorized(s,u,courseId,'教师端'),course=s.courses.find(c=>c.id===courseId);
 if(!actor||!course)return s;
 const question=input.question.trim(),point=input.point.trim(),explanation=input.explanation.trim(),options=input.options.map(x=>x.trim());
 if(!question||question.length>500||!point||point.length>100||!explanation||explanation.length>1000||options.length<2||options.length>6||options.some(x=>!x||x.length>200)||new Set(options).size!==options.length||!Number.isInteger(input.correct)||input.correct<0||input.correct>=options.length||input.material&&!course.materials.includes(input.material))return s;
 const all=s.quizQuestions||[],old=all.find(x=>x.id===input.id&&x.courseId===courseId);
 if(input.id&&!old||all.some(x=>x.courseId===courseId&&x.id!==input.id&&x.question===question))return s;
 const row:QuizQuestion={id:old?.id||crypto.randomUUID(),courseId,point,material:input.material||undefined,question,options,correct:input.correct,explanation,enabled:input.enabled,version:(old?.version||0)+1};
 return audit({...s,quizQuestions:old?all.map(q=>q.id===row.id?row:q):[row,...all]},actor,(old?'编辑':'新增')+'课程自测题');
}
export function studentQuestions(s:Store,u:User,courseId:number){
 if(!authorized(s,u,courseId,'学生端'))return [];
 return (s.quizQuestions||[]).filter(q=>q.courseId===courseId&&q.enabled).map(({correct,explanation,...q})=>q);
}
export function submitQuiz(s:Store,u:User,courseId:number,questionId:string,version:number,selected:number,attemptId:string):Store{
 const actor=authorized(s,u,courseId,'学生端');
 if(!actor||!attemptId.trim()||attemptId.length>100||!Number.isInteger(selected))return s;
 const q=(s.quizQuestions||[]).find(x=>x.id===questionId&&x.courseId===courseId&&x.enabled&&x.version===version);
 if(!q||selected<0||selected>=q.options.length||(s.quizAttempts||[]).some(a=>a.id===attemptId))return s;
 const attempt:QuizAttempt={id:attemptId,studentId:actor.id,courseId,questionId:q.id,version:q.version,point:q.point,material:q.material,question:q.question,options:[...q.options],selected,correct:q.correct,explanation:q.explanation,createdAt:new Date().toISOString()};
 return {...s,quizAttempts:[attempt,...(s.quizAttempts||[])]};
}
export function visibleQuizAttempts(s:Store,u:User,courseId:number){
 const actor=activeUser(s,u.id);if(!actor||!courseIds(s,actor).includes(courseId))return [];
 const course=s.courses.find(c=>c.id===courseId),cls=s.classes.find(c=>c.id===course?.classId);
 if(!cls)return [];
 return (s.quizAttempts||[]).filter(a=>a.courseId===courseId&&(actor.role==='学生端'?a.studentId===actor.id:actor.role==='教师端'&&cls.studentIds.includes(a.studentId)));
}
export function quizSummary(attempts:QuizAttempt[]){
 const latest=new Map<string,QuizAttempt>();
 for(const a of [...attempts].sort((x,y)=>y.createdAt.localeCompare(x.createdAt)))if(!latest.has(a.studentId+':'+a.questionId))latest.set(a.studentId+':'+a.questionId,a);
 const records=[...latest.values()],groups=new Map<string,QuizAttempt[]>();
 for(const a of records){const rows=groups.get(a.point)||[];rows.push(a);groups.set(a.point,rows)}
 return {answered:records.length,correct:records.filter(a=>a.selected===a.correct).length,wrong:records.filter(a=>a.selected!==a.correct),points:[...groups].map(([point,rows])=>({point,total:rows.length,correct:rows.filter(a=>a.selected===a.correct).length}))};
}
