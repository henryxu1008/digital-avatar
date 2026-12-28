import {quizAttemptIsCorrect,validAnswer} from './quiz-attempt.ts';
export {validAnswer} from './quiz-attempt.ts';
import type {QuizAttempt} from './course-quiz.ts';
import type {Store} from './identity.ts';
import type {LearningArtifact} from './learning-artifacts.ts';
import {localDay} from './course-lifecycle.ts';
import {studyTime} from './study-time.ts';

// Deletion and reset must include records of people no longer in the class.
// This projection intentionally contains only course/material keys and counts.
export type QuizReferences={count:number;courses:Record<string,number>;materials:Record<string,number>};
const refs=Symbol('quiz references');
type WithRefs=Store&{[refs]?:QuizReferences};
const assembled=new WeakSet<Store>();

export function buildQuizReferences(rows:QuizAttempt[]):QuizReferences{
 return extendQuizReferences({count:0,courses:{},materials:{}},rows);
}
export function extendQuizReferences(prior:QuizReferences,prepended:QuizAttempt[]):QuizReferences{
 const courses={...prior.courses},materials={...prior.materials};
 for(const row of prepended){
  if(!Number.isFinite(row.courseId))continue;
  courses[row.courseId]=(courses[row.courseId]??0)+1;
  if(typeof row.material==='string'){
   const key=JSON.stringify([row.courseId,row.material]);
   materials[key]=(materials[key]??0)+1;
  }
 }
 return {count:prior.count+prepended.length,courses,materials};
}
export function attachQuizReferences(store:WithRefs,part:QuizReferences):void{
 // A new spread-based projection may inherit the previous symbol. Start with
 // empty counts on its first attachment, then fold in one account at a time.
 if(!assembled.has(store)){
  store[refs]=buildQuizReferences([]);
  assembled.add(store);
 }
 const totals=store[refs]!;
 totals.count+=part.count;
 for(const key of ['courses','materials'] as const)for(const [k,v] of Object.entries(part[key])){
  totals[key][k]=(totals[key][k]??0)+v;
 }
}
export function quizReferenceCount(s:WithRefs,courseId?:number,material?:string){
 const totals=s[refs];
 if(totals){
  if(courseId===undefined)return totals.count;
  if(material===undefined)return totals.courses[courseId]??0;
  return totals.materials[JSON.stringify([courseId,material])]??0;
 }
 return (s.quizAttempts??[]).reduce((n,row)=>
  n+((courseId===undefined||courseId===row.courseId)&&(material===undefined||material===row.material)?quizAttemptCount(row):0),0);
}
export function prependQuizAttempt(s:WithRefs,attempt:QuizAttempt):Store{
 return {...s,quizAttempts:[attempt,...s.quizAttempts??[]],...(s[refs]?{[refs]:extendQuizReferences(s[refs],[attempt])}:{})};
}
export function withoutQuizReferences(s:WithRefs):Store{
 const {[refs]:_,...plain}=s;
 return plain;
}

type Progress=NonNullable<LearningArtifact['studyProgress']>;
type Run=NonNullable<Progress['quizHistory']>[number];
type Day={time:string;count:number};
type Counts={count:number;days:Record<string,Day>};
type Group<T>={latest:T;time:number;order:number;counts:Counts};
type Groups<T>=Record<string,Group<T>>;
export type QuizIndex={format?:2;count:number;groups:Groups<QuizAttempt>};
type IndexedAttempt=QuizAttempt&{__quizStats?:Counts};
type Answer={id:string;index:number;answer:string;createdAt:string};
type IndexedProgress=Progress&{__studioStats?:{count:number;retained:number;groups:Groups<Answer>}};

// Copies just the changed buckets. Timestamps can arrive out of order.
// Stable insertion order breaks ties, matching the existing newest-first reducers.
function writer<T extends {createdAt:string}>(groups:Groups<T>){
 const touched=new Set<string>(),today=Date.now();
 return (keys:unknown[],row:T,order:number)=>{
  const time=studyTime(row.createdAt),valid=Number.isFinite(time);
  // A bad/future date cannot hide the last real answer in teacher reports.
  const key=JSON.stringify([...keys,!valid?'invalid':time>today?time:null]);
  const old=groups[key];
  if(!touched.has(key)){
   groups[key]=old?{...old,counts:{count:old.counts.count,days:{...old.counts.days}}}:
    {latest:row,time:valid?time:Number.MIN_SAFE_INTEGER,order,counts:{count:0,days:{}}};
   touched.add(key);
  }
  const g=groups[key];
  g.counts.count++;
  if(!valid)return;
  if(time>g.time||time===g.time&&order>g.order){
   g.latest=row;g.time=time;g.order=order;
  }
  const day=localDay(new Date(time)),prior=g.counts.days[day];
  g.counts.days[day]={time:prior&&Date.parse(prior.time)>time?prior.time:row.createdAt,count:(prior?.count??0)+1};
 };
}

export function buildQuizIndex(rows:QuizAttempt[]):QuizIndex{
 return extendQuizIndex({format:2,count:0,groups:{}},rows);
}
export function extendQuizIndex(index:QuizIndex,prepended:QuizAttempt[]):QuizIndex{
 if(!prepended.length)return index;
 const target={...index,format:2 as const,groups:{...index.groups}};
 const append=quizIndexWriter(target);
 for(let i=prepended.length-1;i>=0;i--)append(prepended[i]);
 return target;
}

// Old caches could collapse an incorrect attempt into a correct one because
// both had selected=-1. Classic single-choice indexes never need a scan.
export function needsQuizRebuild(index:QuizIndex){
 return index.format!==2&&Object.values(index.groups).some(({latest})=>latest.selected===-1&&latest.type!==undefined);
}
export function quizIndexWriter(target:QuizIndex){
 const add=writer(target.groups);
 return (a:QuizAttempt)=>{
  // Imported values must be full records. A projected row omits earlier
  // submissions even if its embedded count happens to look plausible.
  if(Object.hasOwn(a,'__quizStats'))throw Error('学习记录缺失或格式错误，请检查浏览器数据。');
  // Retain the last mistake even if the question was subsequently corrected.
  // Reports can be filtered by version, point or material before selecting the latest.
  add([a.studentId,a.courseId,a.questionId,a.version,a.point,a.material,quizAttemptIsCorrect(a),validAnswer(a)],a,++target.count);
 };
}

export function quizView(index:QuizIndex):QuizAttempt[]{
 return Object.values(index.groups).sort((a,b)=>b.order-a.order)
  .map(({latest,counts})=>({...latest,__quizStats:counts}));
}
export function quizAttemptCount(a:IndexedAttempt){return a.__quizStats?.count??1}
export function quizActivity(a:IndexedAttempt):Day[]{
 return a.__quizStats?Object.values(a.__quizStats.days):[{time:a.createdAt,count:1}];
}

// Studio runs can be partial. Keep the last occurrence of each selected
// option per question. That is enough to recover latest and last wrong
// answers without embedding the quiz body in every progress record.
export function compactProgress(progress:IndexedProgress,added?:Run[]):Progress{
 const prior=added===undefined?undefined:progress.__studioStats;
 const rows=added??progress.quizHistory;
 if(!rows?.length)return added===undefined?portableProgress(progress):progress;
 let count=prior?.count??0;
 const groups={...prior?.groups},add=writer(groups);
 for(const {id,createdAt,answers} of rows){
  count++;
  for(const [key,answer] of Object.entries(answers)){
   const index=Number(key);
   if(!Number.isInteger(index)||index<0||String(index)!==key||typeof answer!=='string')continue;
   add([index,answer],{id,createdAt,index,answer},count);
  }
 }
 const runs=new Map<number,Run>();
 for(const {latest:{id,index,answer,createdAt},order} of Object.values(groups)){
  const run=runs.get(order)??{id,createdAt,answers:{} as Record<number,string>};
  run.answers[index]=answer;
  runs.set(order,run);
 }
 const quizHistory=Array.from(runs).sort(([a],[b])=>a-b).map(([,run])=>run);
 const compact:IndexedProgress={...progress,quizHistory,__studioStats:{count,retained:quizHistory.length,groups}};
 return compact;
}
export function studioRunCount(progress?:IndexedProgress){
 const stats=progress?.__studioStats;
 return (progress?.quizHistory?.length??0)+(stats?stats.count-stats.retained:0);
}
export function portableProgress(progress:IndexedProgress):Progress{
 const {__studioStats,...rest}=progress;
 return rest;
}

// Array position ties aggregate counts to just the compact prefix. Raw rows
// appended by optimistic saves must contribute one event each until committed.
export function studioRuns(p:IndexedProgress){
 const history=p.quizHistory?.length?p.quizHistory:[{id:'legacy',answers:p.answers,createdAt:p.updatedAt||''}];
 const byOrder=new Map<number,Map<number,Counts>>();
 if(p.__studioStats)for(const {latest,order,counts} of Object.values(p.__studioStats.groups)){
  const bucket=byOrder.get(order)??new Map<number,Counts>();
  bucket.set(latest.index,counts);byOrder.set(order,bucket);
 }
 const prefix=Array.from(byOrder).sort(([a],[b])=>a-b);
 return history.map((run,i)=>({run,counts:prefix[i]?.[1]})).reverse();
}
