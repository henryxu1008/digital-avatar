import {teacherTaskDraftId} from '../shared/teacher-task-draft-id.ts';
import type {Me} from '../shared/teaching-api.ts';
import {meSchema} from '../shared/teaching-api.ts';
import type {QuizQuestion} from './course-quiz.ts';
import {actorKey,request} from './remote-teaching/client.ts';
import {editionQuestion,editionTargets,listEditions,saveEdition} from './school-editions.ts';
import {readTeacherReceipt,readTeacherTasks} from './school-teacher-tasks.ts';

function ordered(value:unknown):unknown{
 if(Array.isArray(value))return value.map(ordered);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,ordered(v)]));
 return value;
}
const equal=(a:unknown,b:unknown)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
// Teacher-reviewed drafts only. Stable item IDs let a partial batch resume;
// never auto-enable a generated question or overwrite someone else's edit.
export async function saveSchoolQuizDrafts(me:Me,courseId:number,operation:string,items:{index:number;question:QuizQuestion}[],signal:AbortSignal){
 const row=(await readTeacherTasks(me,courseId,signal)).items.find(r=>r.id===operation&&r.mode==='出题'&&!r.expired);
 if(!row||(await readTeacherReceipt(me,courseId,row,signal)).state!=='complete')throw Error('原出题任务或课程资料已失效，请重新核对。');
 let saved=0;
 for(const {index,question} of items){
  signal.throwIfAborted();
  const fresh=await request('/me?workspace=upstream',meSchema,me,signal);
  const id=await teacherTaskDraftId(me.school,me.userId,operation,index),content=editionQuestion({...question,enabled:false},id,1);
  const initial=editionTargets(me,courseId,content),current=editionTargets(fresh,courseId,content);
  if(actorKey(fresh)!==actorKey(me)||!equal(initial.map(t=>[t.courseId,t.rosterVersion]),current.map(t=>[t.courseId,t.rosterVersion])))throw Error('课程范围或名册已变化，请重新核对题目。');
  const existing=(await listEditions(fresh,courseId,'quiz',signal)).find(row=>row.id===id);
  if(existing){
   if(!equal(existing.content,content))throw Error('先前保存的题目已有修改，请在课程题库中查看。');
   continue;
  }
  signal.throwIfAborted();
  await saveEdition(fresh,current[0].courseId,{id,expected:0,targets:current,remove:false,content,teacherTask:{courseId,operation,index}});saved++;
 }
 return saved;
}
