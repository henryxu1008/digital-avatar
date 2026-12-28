import {useEffect,useRef,useState} from 'react';
import {createStore,get,update} from 'idb-keyval';
import type {Command,Me,Receipt,WorkDetail} from '../../shared/teaching-api';
import type {ExperimentKind} from '../../shared/experiment-api';
import {actorKey,base,deliver,errorMessage,matchesReceipt,recoverAttempt,TeachingError} from './client';
import type {Attempt,LearningPage} from './client';

export type Fields=Record<string,string>;
export type InterventionFocus={point:string;material?:string};
export type AlertFocus={version:string;quiz?:{id:string;version:number}};
export type Target={key:string;graph?:boolean;courseId:number;workId?:number;assignmentId?:string;label:string;
 alertStudent?:string;
 experiment?:{view:'project'|'plan'|'run'|'index';projectId?:string;runId?:string;assignmentId?:string};
 intervention?:{compose:boolean;itemId?:string;studentId?:string;initialStudent?:string;focus?:InterventionFocus;alert?:AlertFocus};
 learning?:{page:LearningPage;questionId?:string}};
type Entry=Target & {stamp:string;fields:Fields;attempt?:Attempt;issue?:string};
type Journal=Record<string,Entry>;
type Transition=(previous:Entry|undefined)=>Entry|undefined;
const experimentNames:Record<ExperimentKind,string>={expTemplate:'保存实验项目',expAssign:'发布实验',expExtend:'延长实验截止时间',
 expStart:'开始实验',expSubmit:'提交成果',expAsk:'实验提问',expAnswer:'回复实验提问',expReview:'教师初验',expFinalize:'平台终验'};
export const commandNames={graph:'保存图谱',restoreGraph:'恢复图谱',...experimentNames,batch:'布置作业',submit:'提交作业',grade:'保存批阅',publish:'发布成绩',deadline:'延长截止时间',
 ask:'提问',reply:'回复',quiz:'提交自测',progress:'保存进度',alertDecision:'记录预警处置',
 intervene:'发送干预',receive:'收件',learn:'完成学习',retest:'提交复测',feedback:'提交反馈'};
const db=createStore('digital-avatar-remote-teaching-v1','drafts');
const changed=()=>new TeachingError(409,'其他页面已更新此草稿。请先复制当前输入，再刷新页面核对。');
const conflict='版本冲突，请核对最新记录。';

// One IndexedDB transaction updates the command and its matching draft.
// Never remove edits made after the request was sent, even from a second tab.
export function useJournal(me:Me,refresh:()=>void,revalidate:()=>void){
 const scope=location.origin+base+'/'+actorKey(me);
 const [rows,setRows]=useState<Journal>({}),records=useRef<Journal>({});
 const [ready,setReady]=useState(false),[notice,setNotice]=useState('');
 const [storageError,setStorageError]=useState(''),[busy,setBusy]=useState(false);
 const [receipt,setReceipt]=useState<Receipt>();
 const [confirmedStudent,setConfirmedStudent]=useState<string>();
 const [saving,setSaving]=useState(0);
 const inFlight=useRef(false),live=useRef(false),failed=useRef(false);
 const queue=useRef(Promise.resolve());
 const denied=useRef(new Set<string>());
 function replace(key:string,row?:Entry){
  const next={...records.current};
  if(row)next[key]=row;else delete next[key];
  records.current=next;
  if(live.current)setRows(next);
 }
 function stop(error:unknown){
  failed.current=true;
  setStorageError(error instanceof TeachingError?error.message:'浏览器无法保存草稿，已暂停发送。请保留当前页面并检查存储空间。');
 }
 function persist(key:string,transition:Transition){
  const task=queue.current.then(async()=>{
   if(failed.current)throw changed();
   let row:Entry|undefined;
   await update<Journal>(scope,old=>{
    const map=old??{};
    row=transition(map[key]);
    if(row)map[key]=row;else delete map[key];
    return map;
   },db);
   return row;
  });
  queue.current=task.then(()=>{},stop);
  return task;
 }
 // A full-document navigation can abort IndexedDB writes. Wait for local
 // durability only. A sent request can be recovered via its original receipt.
 async function flushDrafts(){
  let pending;
  do{
   pending=queue.current;
   await pending;
  }while(live.current&&pending!==queue.current);
  return live.current&&!failed.current;
 }
 // A receipt check can finish after another edit or a save. Apply only to
 // the exact draft the teacher saw when choosing this suggestion.
 async function editIfCurrent(target:Target,fields:Fields,signal:AbortSignal){
  const {key}=target,before=rows[key];
  const stale=()=>signal.aborted||!live.current||failed.current||inFlight.current||before?.attempt||records.current[key]!==before;
  if(stale())return false;
  const next={...target,fields,stamp:crypto.randomUUID()};
  setSaving(n=>n+1);
  try{
   const saved=await persist(key,old=>{
    if(stale())return old;
    // Another tab can edit, submit or delete this draft during the network
    // check. Compare the stamp inside the IndexedDB read/write transaction.
    if(old?.stamp!==before?.stamp||old?.attempt)throw changed();
    replace(key,next);
    return next;
   });
   return saved?.stamp===next.stamp&&records.current[key]===next;
  }catch{
   // persist already reports the local conflict. Keep this form mounted so
   // the teacher can inspect the unsynchronized text before reloading.
   return false;
  }finally{setSaving(n=>n-1)}
 }
 function edit(target:Target,fields:Fields){
  const before=records.current[target.key];
  const next={...target,fields,stamp:crypto.randomUUID(),attempt:before?.attempt};
  // Editing the date is not an authorization check for a new work pointer.
  if(before?.attempt?.command.kind==='deadline')next.workId=before.workId;
  replace(target.key,next);
  setSaving(n=>n+1);
  void persist(target.key,old=>{
   if(old?.stamp!==before?.stamp&&old!==undefined)throw changed();
   return {...next,attempt:old?.attempt};
  }).catch(()=>{}).finally(()=>setSaving(n=>n-1));
 }
 async function settle(row:Entry,attempt:Attempt,receipt:Receipt){
  if(!matchesReceipt(receipt,attempt,row))throw new Error('receipt mismatch');
  denied.current.delete(attempt.id);
  const saved=await persist(row.key,old=>{
   if(old?.attempt?.id!==attempt.id)return old;
   return old.stamp===attempt.stamp?undefined:{...old,attempt:undefined};
  });
  const current=records.current[row.key];
  if(current?.stamp===row.stamp)replace(row.key,saved);
  else if(current?.attempt?.id===attempt.id)replace(row.key,{...current,attempt:undefined});
  const {command}=attempt;
  const name=command.kind==='batch'&&command.body.kind==='测验'?'布置测验':
   command.kind==='submit'&&command.body.paperVersion===2?'提交答卷':commandNames[command.kind];
  setNotice(name+'已确认。'+(saved?'已保留发送后的修改。':''));
  setConfirmedStudent(row.alertStudent);
  setReceipt(receipt);
  refresh();
 }
 // Only a definitive rejection or a confirmed competing revision can
 // release the original request. Keep the teacher's latest local edits.
 async function reject(row:Entry,attempt:Attempt,issue:string,stale:boolean){
  const saved=await persist(row.key,old=>old?.attempt?.id===attempt.id?{...old,attempt:undefined,issue}:old);
  const current=records.current[row.key];
  if(current?.stamp===row.stamp)replace(row.key,saved);
  else if(current?.attempt?.id===attempt.id)replace(row.key,{...current,attempt:undefined,issue});
  setNotice(issue);
  if(stale)refresh();
 }
 async function handle(row:Entry,attempt:Attempt,initial:boolean,retry:boolean){
  let posted=false;
  try{
   if(!initial){
    const receipt=await recoverAttempt(me,attempt,row);
    if(receipt&&receipt!=='stale')return await settle(row,attempt,receipt);
    // The replacement work has just been authorized by recoverAttempt.
    // Persist only its navigation pointer. Never replace the original
    // class command, idempotency key or another tab's more recent edits.
    if(attempt.command.kind==='deadline'&&row.workId!==records.current[row.key]?.workId){
     const saved=await persist(row.key,old=>old?.attempt?.id===attempt.id?{...old,workId:row.workId}:old);
     if(records.current[row.key]?.stamp===row.stamp)replace(row.key,saved);
     if(saved?.attempt?.id!==attempt.id)return;
    }
    denied.current.delete(attempt.id);
    if(receipt==='stale')return await reject(row,attempt,conflict,true);
    if(!retry){setNotice('暂未查到回执。可核对原内容后重试。');return}
   }
   if(!live.current)return;
   posted=true;
   const receipt=await deliver(me,attempt);
   await settle(row,attempt,receipt);
  }catch(error){
   if(error instanceof TeachingError&&[401,403,404].includes(error.status)&&!denied.current.has(attempt.id)){
    denied.current.add(attempt.id);
    revalidate();
   }
   if(posted&&error instanceof TeachingError&&[400,409,413,422].includes(error.status)){
    await reject(row,attempt,(error.status===409?conflict:'')+error.message,error.status===409);
   }else setNotice(errorMessage(error)+' 尚未确认，草稿已保留。');
  }
 }
 async function exclusive(task:()=>Promise<void>){
  if(inFlight.current||failed.current)return;
  inFlight.current=true;setBusy(true);
  try{await task()}catch(error){if(!failed.current)setNotice(errorMessage(error))}
  finally{inFlight.current=false;setBusy(false)}
 }
 function send(target:Target,fields:Fields,command:Command){
  return exclusive(async()=>{
   const current=records.current[target.key];
   if(current?.attempt){setNotice('请先核对原请求。');return}
   const stamp=current?.stamp??crypto.randomUUID();
   const attempt={id:crypto.randomUUID(),command,stamp,original:fields};
   const row={...target,fields,stamp,attempt};
   replace(target.key,row);setNotice('正在同步，请稍候。');
   await persist(target.key,old=>{
    if(old?.attempt||old?.stamp!==current?.stamp)throw changed();
    return row;
   });
   await handle(row,attempt,true,false);
  });
 }
 function check(row:Entry,retry=false){
  const attempt=row.attempt;
  if(!attempt)return;
  return exclusive(()=>handle(row,attempt,false,retry));
 }
 async function discard(row:Entry){
  if(row.attempt||!window.confirm('确定删除这份本机草稿？'))return;
  await exclusive(async()=>{
   await persist(row.key,old=>{
    if(old?.stamp!==row.stamp||old.attempt)throw changed();
    return undefined;
   });
   if(records.current[row.key]?.stamp===row.stamp)replace(row.key);
  });
 }
 useEffect(()=>{
  let active=true;live.current=true;
  void Promise.resolve().then(()=>get<Journal>(scope,db)).then(saved=>{
   if(!active)return;
   records.current=saved??{};setRows(records.current);setReady(true);
  }).catch(stop);
  return ()=>{active=false;live.current=false};
 },[scope]);
 const inScope=(row:Entry)=>me.courses.some(c=>c.id===row.courseId)&&
  Object.entries(row.fields).every(([key,v])=>!key.startsWith('班级')||v!=='1'||me.courses.some(c=>key==='班级'+c.id))&&
  (row.attempt?.command.kind!=='batch'||row.attempt.command.body.targets.every(t=>me.courses.some(c=>c.id===t.courseId)));
 const available=(row:Entry)=>inScope(row)&&(!row.attempt||!denied.current.has(row.attempt.id));
 // A class deadline belongs to the assignment. Its original navigation
 // work can disappear when a student transfers. Another authorized work
 // may stand in for that pointer only, never for an individual grade.
 function visibleDrafts(work?:WorkDetail){
  return Object.values(rows).flatMap(row=>{
   const command=row.attempt?.command;
   if(work&&me.role==='教师端'&&command?.kind==='deadline'&&row.workId!==work.id&&inScope(row)&&
    row.courseId===work.courseId&&row.assignmentId===work.assignmentId&&command.assignmentId===work.assignmentId)
    return [{...row,workId:work.id}];
   return available(row)?[row]:[];
  });
 }
 useEffect(()=>{
  if(!ready||!navigator.onLine)return;
  // A fresh roster may restore access. Keep denied entries hidden until a
  // read proves access to this exact work, never send on a scope refresh.
  const pending=Object.values(records.current).filter(row=>row.attempt&&inScope(row));
  if(pending.length)void exclusive(async()=>{
   for(const row of pending)if(live.current&&row.attempt)await handle(row,row.attempt,false,false);
  });
 },[me,ready]);
 return {rows,available,visibleDrafts,ready,notice,storageError,busy,receipt,confirmedStudent,saving,edit,editIfCurrent,send,check,discard,flushDrafts};
}
export type Sync=ReturnType<typeof useJournal>;
