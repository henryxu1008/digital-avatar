import {useCallback,useEffect,useRef,type Dispatch,type SetStateAction} from 'react';
import {learningSchema,quizHistorySchema,type Learning,type Me,type QuizHistory,type QuizInput} from '../shared/teaching-api.ts';
import {learningPath,request,TeachingError} from './remote-teaching/client.ts';
import type {QuizQuestion,QuizAttempt} from './course-quiz.ts';
import type {Store} from './identity.ts';
import {commitSchoolAssignment} from './school-assignments.ts';

type Question=Learning['quizzes'][number];
type History=QuizHistory['items'][number];
type Face=ReturnType<typeof face>;
function face(item:Question|History){
 return {question:item.question,version:item.version,options:item.options??[],
  ...('type' in item?{type:item.type,matchingLeft:item.matchingLeft,matchingRight:item.matchingRight,blankCount:item.blankCount}:{})};
}
const stale=()=>new TeachingError(409,'自测题或答题进度已更新，请重新核对。');
export function practiceId(courseId:number,id:string,version:number,revision:number){
 return JSON.stringify([courseId,id,version,revision]);
}
function attempt(me:Me,courseId:number,questionId:string,revision:number,content:Face,feedback:NonNullable<Question['latest']>,point:string,material?:string):QuizAttempt{
 return {id:practiceId(courseId,questionId,content.version,revision),studentId:me.userId,courseId,questionId,
  ...content,point,material,createdAt:feedback.createdAt,explanation:feedback.explanation,
  ...('answer' in feedback?
   {schoolFeedback:{blankCount:content.blankCount},selected:-1,correct:-1,isCorrect:feedback.isCorrect,
    submittedAnswer:feedback.answer,expectedAnswer:feedback.expectedAnswer}:
   {selected:feedback.selected,correct:feedback.correct})};
}
function authorize(me:Me,courseId:number){
 if(me.role!=='学生端'||!me.courses.some(c=>c.id===courseId))throw new TeachingError(403,'自测权限已失效。');
}

export async function readSchoolPractice(me:Me,courseId:number,signal?:AbortSignal,review=false){
 authorize(me,courseId);
 const result=await request(learningPath(courseId,'quiz')+(review?'&review=1':''),learningSchema,me,signal);
 if(result.courseId!==courseId)throw stale();
 const questions:QuizQuestion[]=[],attempts:QuizAttempt[]=[];
 for(const item of result.quizzes){
  const content=face(item);
  questions.push({id:item.id,courseId,point:item.point,material:item.material,...content,enabled:true,
   schoolPractice:{revision:item.revision,structured:'type' in item,blankCount:content.blankCount},
   selfTestEnabled:true,assignmentEnabled:false,correct:-1,explanation:''});
  if(item.latest)attempts.push(attempt(me,courseId,item.id,item.revision,content,item.latest,item.point,item.material));
  if(review&&item.lastWrong){
   if(!item.latest||item.lastWrong.revision>=item.revision)throw stale();
   attempts.push(attempt(me,courseId,item.id,item.lastWrong.revision,content,item.lastWrong,item.point,item.material));
  }
 }
 attempts.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
 return {questions,attempts};
}

// History reads are student-scoped and paged. Never join the archived question
// against another version's answer, classification or source materials.
export async function readPracticeHistory(me:Me,courseId:number,page:number,pageSize:number,signal:AbortSignal,bank:QuizQuestion[]){
 authorize(me,courseId);
 const response=await request('/courses/'+courseId+'/quiz-history?page='+page+'&pageSize='+pageSize,quizHistorySchema,me,signal);
 if(response.courseId!==courseId||response.page!==page||response.pageSize!==pageSize)throw stale();
 return {total:response.total,rows:response.items.map(item=>{
  const current=bank.find(q=>q.courseId===courseId&&q.id===item.questionId&&q.version===item.version);
  return attempt(me,courseId,item.questionId,item.revision,face(item),item,current?.point??item.question,current?.material);
 })};
}

export function schoolQuizInput(q:Pick<QuizQuestion,'id'|'version'|'schoolPractice'|'options'>,selected:number|string):QuizInput{
 if(!q.schoolPractice)throw stale();
 const common={questionId:q.id,version:q.version,expectedRevision:q.schoolPractice.revision};
 if(typeof selected==='number'&&!q.options[selected])throw stale();
 if(q.schoolPractice.structured)return {...common,format:2,answer:typeof selected==='string'?selected:q.options[selected]};
 if(typeof selected!=='number')throw stale();
 return {...common,selected};
}
export async function submitPractice(me:Me,courseId:number,body:QuizInput){
 authorize(me,courseId);
 await commitSchoolAssignment(me,{kind:'quiz',courseId,body},{courseId});
 return practiceId(courseId,body.questionId,body.version,body.expectedRevision+1);
}

// Keep exam picks bound to the exact visible version, including the attempt
// revision used for a wrong-answer review. No key is inferred from the stem.
export function examKey(item:{id:string;courseId:number;version:number;schoolPractice?:QuizQuestion['schoolPractice']}){
 return item.schoolPractice?practiceId(item.courseId,item.id,item.version,item.schoolPractice.revision):item.id;
}
export function checkExamSelection(snapshot:Awaited<ReturnType<typeof readSchoolPractice>>,kind:'bank'|'wrong'|'quiz',ids:string[]){
 const available=new Set(kind!=='wrong'?snapshot.questions.map(examKey):
  snapshot.attempts.filter(a=>!(a.isCorrect??a.selected===a.correct)).map(a=>a.id));
 if(ids.some(id=>!available.has(id)))throw stale();
}

// Fetch only the current course while an upstream study surface is active.
// Cancel obsolete reads on navigation or a newer submission.
export function useSchoolPractice(me:Me|undefined,courseId:number,enabled:boolean,setStore:Dispatch<SetStateAction<Store>>){
 const active=!!(enabled&&me?.role==='学生端'&&me.courses.some(c=>c.id===courseId));
 const reading=useRef<AbortController|null>(null);
 const scope=useRef({me,courseId,active});
 scope.current={me,courseId,active};
 const refresh=useCallback(async()=>{
  if(!me||!active||!scope.current.active||scope.current.me!==me||scope.current.courseId!==courseId)return;
  reading.current?.abort();
  const controller=reading.current=new AbortController();
  try{
   const snapshot=await readSchoolPractice(me,courseId,controller.signal);
   controller.signal.throwIfAborted();
   setStore(store=>store.school!==me?store:{...store,
    quizQuestions:[...(store.quizQuestions??[]).filter(q=>q.courseId!==courseId),...snapshot.questions],
    quizAttempts:[...(store.quizAttempts??[]).filter(a=>a.courseId!==courseId),...snapshot.attempts]});
   return snapshot;
  }catch(error){
   if(controller.signal.aborted)return;
   if(error instanceof TeachingError&&[401,403,404].includes(error.status)){
    setStore(store=>store.school!==me?store:{...store,quizQuestions:[],quizAttempts:[]});
    window.dispatchEvent(new Event('school-refresh'));
   }
   throw error;
  }
 },[me,active,courseId,setStore]);
 useEffect(()=>{
  if(!active)return;
  const sync=()=>void refresh().catch(()=>{});
  sync();
  const events=['online','pageshow','focus'];
  for(const event of events)window.addEventListener(event,sync);
  const timer=setInterval(()=>{if(!document.hidden)sync()},30000);
  return ()=>{
   reading.current?.abort();
   clearInterval(timer);
   for(const event of events)window.removeEventListener(event,sync);
  };
 },[active,refresh]);
 return refresh;
}
