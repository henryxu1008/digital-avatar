import {useEffect,useMemo,useState} from 'react';
import type {Store,User} from './identity.ts';
import {SESSION_KEY} from './identity.ts';
import {activityPartial} from './activity-records.ts';
import {readArtifactRuns} from './experiment-page.ts';
import {artifactsFor,experimentContent,type LearningArtifact} from './learning-artifacts.ts';
import {studioTasksFor,type StudioTask} from './studio-tasks.ts';
import {reference,type Reference} from './learning-summary.ts';
import {detailPageSize,readPage,StoreConflict} from './learning-database.ts';
import {artifactCandidates} from './search-index.ts';
import {currentProject} from './local-persistence.ts';

// Provenance is local to a mounted consumer, never part of the serialized
// artifact. Nothing here owns a strong cache of bodies across navigations.
const sources=new WeakMap<LearningArtifact,Reference>();
const origin=(row:LearningArtifact)=>reference(row)??sources.get(row);
export function sameArtifactVersion(a:LearningArtifact,b:LearningArtifact){
 if(a===b)return true;
 if(a.id!==b.id||a.kind!==b.kind)return false;
 if(a.kind==='实验成果'&&a.content!==b.content&&(!origin(a)||!origin(b)||a.content&&b.content))return false;
 const x=origin(a),y=origin(b);
 if(!x||!y)return !x&&!y&&a.content===b.content&&a.studio===b.studio&&a.createdAt===b.createdAt;
 return x.owner===y.owner&&x.space===y.space&&x.tag===y.tag;
}
function active(user:User){
 const account=sessionStorage.getItem(SESSION_KEY);
 if(account!==user.id)throw new StoreConflict();
 return currentProject();
}
function requireItem(s:Store,user:User,item:LearningArtifact){
 const current=artifactsFor(s,user).find(row=>row.id===item.id);
 if(!current||!sameArtifactVersion(current,item))throw new StoreConflict();
 return current;
}
export async function loadArtifactBody(store:Store,user:User,summary:LearningArtifact){
 requireItem(store,user,summary);
 const ref=reference(summary);
 if(!ref||summary.kind==='实验成果'&&summary.content)return summary;
 requireItem(active(user),user,summary);
 let full:LearningArtifact;
 if(summary.kind==='实验成果'&&activityPartial(store,'experimentRuns')){
  const [r]=await readArtifactRuns(active(user),user,[summary.sourceId]);
  if(!r||r.courseId!==summary.courseId)throw new StoreConflict();
  const {__learningRef,...data}=summary as LearningArtifact&{__learningRef?:Reference};
  full={...data,content:experimentContent(r)};
 }else [full]=await readPage(user.id,'artifact',[summary]);
 const current=requireItem(active(user),user,summary);
 const item={...full,studyProgress:current.studyProgress};
 sources.set(item,ref);
 return item;
}

// Existing reducers are synchronous. Supply only the explicitly selected
// bodies for this operation, then restore the original catalog references.
export function runWithArtifacts(store:Store,user:User,details:LearningArtifact[],operation:(input:Store)=>Store){
 if(!details.length)return operation(store);
 const p=store.personal[user.id],selected=new Map(details.map(row=>[row.id,row]));
 for(const item of details){
  requireItem(store,user,item);
  if(origin(item))requireItem(active(user),user,item);
  if(reference(item)&&!item.content)throw new StoreConflict();
 }
 const original=p.learningArtifacts??[];
 const input={...store,personal:{...store.personal,[user.id]:{...p,learningArtifacts:original.map(a=>selected.get(a.id)??a)}}};
 const next=operation(input);
 if(next===input)return store;
 const account=next.personal[user.id];
 if(!account?.learningArtifacts)return next;
 const previous=new Map(original.map(item=>[item.id,item]));
 const rows=account.learningArtifacts===input.personal[user.id].learningArtifacts?original:
  account.learningArtifacts.map(a=>selected.get(a.id)===a?previous.get(a.id)!:a);
 return {...next,personal:{...next.personal,[user.id]:{...account,learningArtifacts:rows}}};
}

const failure='学习记录缺失或格式错误，请检查浏览器数据。';
export function useRead<T>(request:((signal:AbortSignal)=>Promise<T>)|undefined){
 const [state,setState]=useState<{request:typeof request;data?:T;error:string}>();
 const [attempt,retry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController(),{signal}=controller;
  setState(undefined);
  if(request)void request(signal).then(data=>{
   if(!signal.aborted)setState({request,data,error:''});
  },e=>{
   if(!signal.aborted)setState({request,error:e instanceof StoreConflict?e.message:failure});
  });
  return ()=>controller.abort();
 },[request,attempt]);
 const current=request&&request===state?.request?state:undefined;
 return {data:current?.data,loading:!!request&&!current,error:current?.error??'',retry:()=>retry(n=>n+1)};
}

export function useArtifactBody(store:Store,user:User,summary?:LearningArtifact){
 const ref=reference(summary);
 const deferred=!!summary&&!!ref&&!(summary.kind==='实验成果'&&summary.content);
 // A progress update must not fetch the body again or reset an open quiz.
 const request=useMemo(()=>deferred?()=>loadArtifactBody(store,user,summary):undefined,
  [user.id,summary?.id,ref?.space,ref?.tag,deferred]);
 const {data,...state}=useRead(request);
 const item=useMemo(()=>{
  if(!summary||!deferred)return summary;
  if(!data||!sameArtifactVersion(summary,data))return;
  if(data.studyProgress===summary.studyProgress)return data;
  const current={...data,studyProgress:summary.studyProgress};
  sources.set(current,ref!);
  return current;
 },[data,summary,deferred]);
 return {item,...state};
}

export function useTaskPage(store:Store,user:User,rows:StudioTask[]){
 // Progress changes the store but leaves the completed task history intact.
 // Only load the deferred histories, keeping live tasks on their latest rows.
 const deferred=rows.filter(reference);
 const versions=JSON.stringify(deferred.map(t=>{
  const {owner,space,tag}=reference(t)!;
  return [t.id,owner,space,tag];
 }));
 const request=useMemo(()=>deferred.length?async(signal:AbortSignal)=>{
  function check(){
   const current=active(user);
   if(current===store)return;
   const allowed=new Map(studioTasksFor(current,user).map(t=>[t.id,reference(t)]));
   for(const task of deferred){
    const ref=reference(task)!,now=allowed.get(task.id);
    if(!now||ref.owner!==now.owner||ref.space!==now.space||ref.tag!==now.tag)throw new StoreConflict();
   }
  }
  check();
  const result=new Map<string,StudioTask>();
  for(let i=0;i<deferred.length;i+=detailPageSize){
   signal.throwIfAborted();
   const page=await readPage(user.id,'task',deferred.slice(i,i+detailPageSize));
   for(const task of page)result.set(task.id,task);
  }
  check();
  return result;
 }:undefined,[user.id,versions]);
 const {data,...state}=useRead(request);
 return {rows:data?rows.map(t=>data.get(t.id)??t):rows,...state};
}

const noMatches=new Set<string>();
export function useArtifactSearch(store:Store,user:User,items:LearningArtifact[],query:string){
 const request=useMemo(()=>!query||!items.length?undefined:async(signal:AbortSignal)=>{
  const matches=new Set<string>();
  const term=query.trim().toLowerCase();
  const ids=term&&items.some(reference)?await artifactCandidates(store,user.id,term,signal):undefined;
  const selected=ids?items.filter(a=>!reference(a)||a.kind==='实验成果'||ids.has(a.id)):items;
  for(let i=0;i<selected.length;i+=detailPageSize){
   signal.throwIfAborted();
   if(active(user)!==store)throw new StoreConflict();
   const page=selected.slice(i,i+detailPageSize);
   const rows=await readPage(user.id,'artifact',page.filter(row=>row.kind!=='实验成果'));
   const experiments=page.filter(row=>row.kind==='实验成果');
   if(experiments.length&&activityPartial(store,'experimentRuns')){
    const runs=await readArtifactRuns(store,user,experiments.map(a=>a.sourceId));
    runs.forEach((r,i)=>{
     if(r&&r.courseId===experiments[i].courseId&&experimentContent(r).toLowerCase().includes(term))matches.add(experiments[i].id);
    });
   }
   for(const a of [...rows,...experiments]){
    if(a.content.toLowerCase().includes(term))matches.add(a.id);
   }
  }
  if(active(user)!==store)throw new StoreConflict();
  return matches;
 },[store,user.id,items,query]);
 const {data,...state}=useRead(request);
 return {matches:data??noMatches,...state};
}
