import type {Store,User,Work,Course} from './identity.ts';
import {activeUser,scopedState,audit} from './identity.ts';
export type AssignmentQuestionInput={question:string;max:number;referenceAnswer?:string;explanation?:string;material?:string;sourceQuestion?:{id:string;version:number};type?:'单选题'|'简答题'|'其他'};
export type AssignmentItem={id:string;question:string;max:number;type:'单选题'|'简答题'|'其他';options?:string[];referenceAnswer?:string;explanation?:string;material?:string;point?:string;sourceQuestion?:{id:string;version:number};answer?:string;awarded?:number;comment?:string;releaseAnswer?:boolean};
export function snapshotQuestions(s:Store,c:Course,input:AssignmentQuestionInput[]):AssignmentItem[]|undefined{
 if(!Array.isArray(input)||!input.length||input.length>30||input.reduce((n,q)=>n+q.max,0)!==100)return;
 const items:AssignmentItem[]=[];
 for(const x of input){
 if(!Number.isInteger(x.max)||x.max<=0||x.max>100||x.material&&!c.materials.includes(x.material)|| (x.referenceAnswer?.length||0)>6000||(x.explanation?.length||0)>2000)return;
 const q=x.sourceQuestion?(s.quizQuestions||[]).find(q=>q.id===x.sourceQuestion!.id&&q.version===x.sourceQuestion!.version&&q.courseId===c.id&&q.enabled):undefined;
 if(x.sourceQuestion&&!q||!q&&(!x.question.trim()||x.question.length>6000))return;
 items.push({id:crypto.randomUUID(),question:q?.question||x.question.trim(),type:q?'单选题':x.type==='其他'?'其他':'简答题',max:x.max,options:q?.options.slice(),referenceAnswer:q?q.options[q.correct]:x.referenceAnswer?.trim(),explanation:q?.explanation||x.explanation?.trim(),material:q?.material||x.material,point:q?.point,sourceQuestion:q?{id:q.id,version:q.version}:undefined});
 }return items;
}
export function studentWork(w:Work):Work{
 const published=w.status==='已发布';
 return {...w,referenceAnswer:undefined,score:published?w.score:0,comment:published?w.comment:'',gradedAt:published?w.gradedAt:undefined,items:w.items?.map(({referenceAnswer,explanation,awarded,comment,releaseAnswer,...q})=>({...q,...(published?{awarded,comment,...(releaseAnswer?{referenceAnswer,explanation,releaseAnswer:true}:{})}:{})}))};
}
function target(s:Store,u:User,id:number,role:User['role'],status:Work['status']){
 const actor=activeUser(s,u.id);if(actor?.role!==role||!scopedState(s,actor).works.some(w=>w.id===id&&w.status===status))return;
 const w=s.works.find(w=>w.id===id);return w?.items?.length?w:undefined;
}
export function submitAssignmentItems(s:Store,u:User,id:number,answers:Record<string,string>):Store{
 const w=target(s,u,id,'学生端','待提交');if(!w||!w.items||w.items.some(q=>typeof answers[q.id]!=='string'||!answers[q.id].trim()||answers[q.id].length>6000||q.options&&!q.options.includes(answers[q.id])))return s;
 const items=w.items.map(q=>({...q,answer:answers[q.id].trim()}));return audit({...s,works:s.works.map(x=>x.id===id?{...x,items,answer:items.map(q=>q.answer).join('\n'),submittedAt:new Date().toISOString(),status:'待批阅'}:x)},u,'提交逐题答卷 '+w.title);
}
export type ItemGrade={awarded:number;comment:string;releaseAnswer:boolean};
export function gradeAssignmentItems(s:Store,u:User,id:number,grades:Record<string,ItemGrade>,comment:string):Store{
 const w=target(s,u,id,'教师端','待批阅');if(!w||!w.items||comment.length>3000||w.items.some(q=>{const g=grades[q.id];return !g||!Number.isFinite(g.awarded)||g.awarded<0||g.awarded>q.max||typeof g.comment!=='string'||g.comment.length>2000||g.awarded<q.max&&!g.comment.trim()}))return s;
 const items=w.items.map(q=>({...q,awarded:grades[q.id].awarded,comment:grades[q.id].comment.trim(),releaseAnswer:!!grades[q.id].releaseAnswer}));
 const score=items.reduce((sum,q)=>sum+q.awarded,0);return audit({...s,works:s.works.map(x=>x.id===id?{...x,items,score,comment:comment.trim(),gradedAt:new Date().toISOString(),status:'待发布'}:x)},u,'教师逐题批阅 '+w.title);
}
export function assignmentMistakes(works:Work[]){
 return works.filter(w=>w.status==='已发布').flatMap(w=>(w.items||[]).filter(q=>typeof q.awarded==='number'&&q.awarded<q.max).map(q=>({id:w.id+':'+q.id,workId:w.id,title:w.title,courseId:w.courseId,course:w.course,item:q})));
}
