import {responseParts} from '../shared/question-types.ts';
import {quizAttemptAnswer,quizAttemptExpectedAnswer} from './quiz-attempt.ts';
import {useEffect,useMemo,useState} from 'react';
import {readPracticeHistory} from './school-practice.ts';
import './quiz-history.css';
import type {Store,User} from './identity';
import type {LearningArtifact} from './learning-artifacts';
import type {HistoryRows} from './history-storage';
import {quizAttemptCount,studioRunCount} from './quiz-index';
import {visitAccountHistory} from './account-history';
import {HistoryReadStatus,useHistoryPage} from './history-list';
import {historyPageSize,type HistorySource} from './history-page';

type Attempt=HistoryRows['quiz'|'studio'];
type Props={store:Store;user:User}&({artifact:LearningArtifact;courseId?:never}|{courseId:number;artifact?:never});

function Answer({question,selected,correct,explanation}:{question:string;selected:string;correct:string;explanation?:string}){
 return <div>
  <strong>{question}</strong>
  <p>我的答案 <span>{selected}</span></p>
  <p>正确答案 <span>{correct}</span></p>
  {explanation&&<p className="muted">{explanation}</p>}
 </div>;
}

export function QuizHistoryPanel({store,user,courseId,artifact}:Props){
 const [open,setOpen]=useState(false),[page,setPage]=useState(1);
 const artifactId=artifact?.id;
 // Counts are maintained with each commit. Never walk unbounded histories
 // just to show the number of attempts or to tell whether a next page exists.
 const localTotal=useMemo(()=>artifact?studioRunCount(artifact.studyProgress):
  (store.quizAttempts??[]).reduce((n,row)=>n+(row.studentId===user.id&&row.courseId===courseId?quizAttemptCount(row):0),0),
  [artifact,store.quizAttempts,courseId,user.id]);
 const me=!artifactId&&store.school?.role==='学生端'?store.school:undefined;
 const [remoteTotal,setRemoteTotal]=useState<number>();
 const latest=store.quizAttempts?.find(a=>a.studentId===user.id&&a.courseId===courseId)?.id;
 useEffect(()=>{
  if(!me||!courseId)return;
  const controller=new AbortController();
  void readPracticeHistory(me,courseId,1,1,controller.signal,[]).then(history=>{
   if(!controller.signal.aborted)setRemoteTotal(history.total);
  }).catch(()=>{if(!controller.signal.aborted)setRemoteTotal(undefined)});
  return ()=>controller.abort();
 },[me,courseId,latest]);
 const total=me?remoteTotal??localTotal:localTotal;
 const source=useMemo(()=>{
  if(!open)return;
  if(me&&courseId){
   const remote:HistorySource<Attempt>=async(visit,signal,offset)=>{
    const result=await readPracticeHistory(me,courseId,Math.floor(offset/historyPageSize)+1,historyPageSize,signal,store.quizQuestions??[]);
    for(const item of result.rows)if(visit(item)===false)break;
   };
   return remote;
  }
  const rows:HistorySource<Attempt>=(visit,signal,offset)=>artifactId?
   visitAccountHistory(store,user,'studio',visit,signal,{artifactId,offset}):
   visitAccountHistory(store,user,'quiz',visit,signal,{courseId,offset});
  return rows;
 },[open,store,user,courseId,artifactId]);
 const history=useHistoryPage(source,page,total);
 if(!total)return null;
 const data=history.data;
 return <section className="quiz-history">
  <button type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setPage(1)}}>答题历史 <span>({total})</span></button>
  {open&&<div>
   <HistoryReadStatus {...history}/>
   {data&&<>
    <ol start={(data.current-1)*historyPageSize+1}>
     {data.rows.map(row=><li key={row.id}>
      <details>
       <summary>{new Date(row.createdAt).toLocaleString()} · {'question' in row?row.point:artifact?.title}</summary>
       {'question' in row?
        <Answer question={row.question} selected={quizAttemptAnswer(row)} correct={quizAttemptExpectedAnswer(row)} explanation={row.explanation}/>:
        artifact?.studio?.quiz?.map((q,i)=>row.answers[i]===undefined?null:
         <Answer key={i} question={q.question} selected={q.type==='多选题'?responseParts(row.answers[i]).join('、'):row.answers[i]} correct={q.answer} explanation={q.explanation}/>)}
      </details>
     </li>)}
    </ol>
    {data.pages>1&&<div className="actions">
     <button type="button" disabled={data.current<=1} onClick={()=>setPage(data.current-1)}>上一页</button>
     <span>{data.current} / {data.pages}</span>
     <button type="button" disabled={data.current>=data.pages} onClick={()=>setPage(data.current+1)}>下一页</button>
    </div>}
   </>}
  </div>}
 </section>;
}
