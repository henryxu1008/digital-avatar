import {normalizeUpstreamQuestion,upstreamAssignmentEnabled} from '../shared/upstream-questions.ts';
import {shuffleQuestion} from '../shared/question-types.ts';
import {submissionIssue} from './course-lifecycle.ts';
import type {Store,User,Work,Course} from './identity.ts';
import {activeUser,scopedState,audit} from './identity.ts';
import {
 buildPaper,formatItemAnswer,gradePaper,projectAssignmentItems,studentAssignmentItem,validateAnswers,
 type AssignmentItem,type AssignmentQuestionInput,type ItemGrade,
} from '../shared/assignment-rules.ts';
export {multiAnswer,validItemAnswer,formatItemAnswer} from '../shared/assignment-rules.ts';
export type {AssignmentItem,AssignmentQuestionInput,AssignmentType,ItemGrade} from '../shared/assignment-rules.ts';

// Titles are editable and can repeat across unrelated sections.
export function assignmentCourseKey(c:Pick<Course,'courseGroupId'|'id'>){
 return c.courseGroupId?'group:'+c.courseGroupId:'course:'+c.id;
}

export function assignmentReferenceIssue(s:Store,target:Course,questions:AssignmentQuestionInput[]){
 for(const [i,q] of questions.entries()){
  const ref=q.sourceQuestion,source=ref&&assignmentSource(s,target,ref.id,ref.version);
  if(ref&&!source)return '第 '+(i+1)+' 题已变更或不允许布置，请重新选题。';
  if([q.material,source?.material].some(m=>m&&!target.materials.includes(m)))
   return '第 '+(i+1)+' 题关联的资料不属于当前班级，请核对资料后发布。';
 }
}

export function assignmentSource(s:Store,c:Course,id:string,version:number){
 // An explicitly disabled local copy takes precedence over sibling sections.
 const copies=(s.quizQuestions??[]).filter(q=>q.id===id);
 const q=copies.find(row=>row.courseId===c.id)??(c.courseGroupId?copies.find(row=>
  row.courseGroupId===c.courseGroupId||s.courses.some(source=>source.id===row.courseId&&source.courseGroupId===c.courseGroupId)
 ):undefined);
 return q&&q.version===version&&upstreamAssignmentEnabled(q)?q:undefined;
}

export function snapshotQuestions(s:Store,c:Course,input:AssignmentQuestionInput[]):AssignmentItem[]|undefined{
 const paper=buildPaper(input,c.materials,(id,version)=>{
  const source=assignmentSource(s,c,id,version);
  if(!source?.type)return source;
  try{
   const definition=shuffleQuestion(normalizeUpstreamQuestion(source));
   return {...source,definition};
  }catch{return}
 },()=>crypto.randomUUID(),2,1);
 return paper&&projectAssignmentItems(paper,null,null,false,false);
}

export function assignmentItems(w:Work,teacher=false):AssignmentItem[]{
 return w.items?.length?w.items:[{id:'legacy',question:w.question,type:'简答题',max:100,answer:w.answer,
  referenceAnswer:teacher?w.referenceAnswer:undefined,material:w.sourceQuestion?.material}];
}

export function studentWork(w:Work):Work{
 const published=w.status==='已发布';
 return {...w,referenceAnswer:undefined,score:published?w.score:0,comment:published?w.comment:'',
  gradedAt:published?w.gradedAt:undefined,items:w.items?.map(item=>studentAssignmentItem(item,published))};
}

function target(s:Store,u:User,id:number,role:User['role'],status:Work['status']){
 const actor=activeUser(s,u.id);
 if(actor?.role!==role||!scopedState(s,actor).works.some(w=>w.id===id&&w.status===status))return;
 const w=s.works.find(w=>w.id===id);
 return w?.items?.length?w:undefined;
}

export function submitAssignmentItems(s:Store,u:User,id:number,answers:Record<string,string>):Store{
 const w=target(s,u,id,'学生端','待提交');
 if(!w?.items||submissionIssue(s.courses.find(c=>c.id===w.courseId),w.dueAt))return s;
 const valid=validateAnswers(w.items,answers);
 if(!valid)return s;
 const items=w.items.map(q=>({...q,answer:valid[q.id]}));
 return audit({...s,works:s.works.map(x=>x.id===id?{...x,items,answer:items.map(q=>formatItemAnswer(q,q.answer)).join('\n'),
  submittedAt:new Date().toISOString(),status:'待批阅'}:x)},u,'提交逐题答卷 '+w.title);
}

export function gradeAssignmentItems(s:Store,u:User,id:number,grades:Record<string,ItemGrade>,comment:string):Store{
 const w=target(s,u,id,'教师端','待批阅');
 if(!w?.items)return s;
 const result=gradePaper(w.items,grades,comment);
 if(!result)return s;
 const items=w.items.map(q=>{
  const {awardedUnits,comment,releaseAnswer}=result.grades[q.id];
  return {...q,awarded:awardedUnits/100,comment,releaseAnswer};
 });
 return audit({...s,works:s.works.map(x=>x.id===id?{...x,items,score:result.scoreUnits/100,comment:result.comment,
  gradedAt:new Date().toISOString(),status:'待发布'}:x)},u,'教师逐题批阅 '+w.title);
}

export function assignmentMistakes(works:Work[]){
 return works.filter(w=>w.status==='已发布').flatMap(w=>(w.items||[]).filter(q=>typeof q.awarded==='number'&&q.awarded<q.max).map(q=>({id:w.id+':'+q.id,workId:w.id,title:w.title,courseId:w.courseId,course:w.course,item:q})));
}
