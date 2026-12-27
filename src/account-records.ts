import {activeUser,studentsFor,courseIds,type Store,type Ledger} from './identity.ts';
import type {LearningArtifact} from './learning-artifacts.ts';
import type {QuizAttempt} from './course-quiz.ts';
import type {TokenUsage} from './token-accounting.ts';
import {buildLedgerIndex,extendLedgerIndex,ledgerView,type LedgerIndex} from './ledger-index.ts';
import {buildQuizReferences,extendQuizReferences,attachQuizReferences,withoutQuizReferences,type QuizReferences} from './quiz-index.ts';
import {buildQuizIndex,extendQuizIndex,quizView,compactProgress,portableProgress,type QuizIndex} from './quiz-index.ts';
import {assemble,changes,project,type Change} from './learning-records.ts';
import type {Cell} from './learning-database.ts';
import {StoreConflict,type Entry,type HistoryChange,type Run} from './history-storage.ts';

export type Access={actor:string|null;owners:Set<string>;courses?:Set<number>};
export function accessFor(cold:object,actor:string|null):Access{
 const store=cold as Store,user=activeUser(store,actor),owners=new Set<string>();
 if(user)owners.add(user.id);
 if(user?.role==='教师端')for(const u of studentsFor(store,user))owners.add(u.id);
 return {actor:user?.id??null,owners,
  courses:user?.role==='教师端'?new Set(courseIds(store,user)):undefined};
}
const key=(type:string,id:string)=>type+':'+JSON.stringify([id]);
export const ownerTypes=['task','tasks','artifact','artifacts','progress','quizzes'];
export function permitted(scope:Access,k:string){
 const type=k.slice(0,k.indexOf(':'));
 if(!ownerTypes.includes(type))return true;
 return scope.owners.has(JSON.parse(k.slice(type.length+1))[0]);
}
export function accountRoot(store:Store){
 const {quizAttempts,...root}=project(withoutQuizReferences(store)) as Store;
 return root;
}
type Progress=NonNullable<LearningArtifact['studyProgress']>;
type TokenIndex={count:number;personal:number;input:number;output:number;units:number};
function tokenIndex(old:TokenIndex|undefined,rows:TokenUsage[]){
 const total={...old??{count:0,personal:0,input:0,output:0,units:0}};
 for(const row of rows){
  total.count++;if(row.account==='个人')total.personal++;
  total.input+=row.inputTokens||0;total.output+=row.outputTokens||0;total.units+=Math.round((row.points||0)*10000);
 }
 return total;
}
export function totals(cells:Map<string,Cell>,kind:string,id:string,personal=false){
 const v=cells.get(key(kind==='ledger'?'bank':'tokens',id))?.value as TokenIndex|undefined;
 return (personal?v?.personal:v?.count)??0;
}
export function tokenOwners(cells:Map<string,Cell>){
 const out:string[]=[];
 for(const k of cells.keys())if(k.startsWith('tokens:'))out.push(JSON.parse(k.slice(7))[0]);
 return out;
}
function added<T>(before:T[]=[],after:T[]=[],tail=false){
 const count=after.length-before.length;
 if(count<0||!before.every((item,i)=>item===after[i+(tail?0:count)]))throw new StoreConflict();
 return tail?after.slice(before.length):after.slice(0,count);
}

function group<T>(list:T[],id:(v:T)=>string){
 const groups=new Map<string,{rows:T[];positions:number[]}>();
 list.forEach((v,i)=>{
  const owner=id(v);
  if(!groups.has(owner))groups.set(owner,{rows:[],positions:[]});
  const g=groups.get(owner)!;
  g.rows.push(v);g.positions.push(i);
 });
 return groups;
}
export function accountChanges(before:Store|null,next:Store,cells:Map<string,Cell>):Change[]{
 const out=changes(before,next,true),seed=!before;
 const previous=before?.personal??{};
 // The much larger, immutable history is never part of an order row.
 for(const owner of new Set([...Object.keys(previous),...Object.keys(next.personal)])){
  const old=previous[owner],now=next.personal[owner];
  if(old?.ledger===now?.ledger)continue;
  const k=key('bank',owner),index=cells.get(k)?.value as LedgerIndex|undefined;
  const rows=now?added(old?.ledger,now.ledger):[];
  if(old&&!index)throw new StoreConflict();
  if(!old||!now||rows.length)out.push({key:k,value:now?index?extendLedgerIndex(index,rows):buildLedgerIndex(rows):undefined,
   history:{owner,kind:'ledger',rows,clear:!now}});
 }
 if(seed)out.push({key:'presence:[]',value:{token:!!next.tokenUsage,quiz:!!next.quizAttempts}});
 if(before?.tokenUsage!==next.tokenUsage){
  for(const [owner,g] of group(added(before?.tokenUsage,next.tokenUsage),r=>r.userId)){
   const k=key('tokens',owner);
   out.push({key:k,value:tokenIndex(cells.get(k)?.value as TokenIndex|undefined,g.rows),history:{kind:'token',owner,...g}});
  }
 }
 if(before?.quizAttempts!==next.quizAttempts){
  const clear=!!before&&!!before.courses.length&&!next.courses.length&&!next.quizAttempts?.length;
  const removed=(id:string)=>clear||!!previous[id]&&!next.personal[id];
  if(before)for(const k of cells.keys())if(k.startsWith('quizzes:')){
   const owner=JSON.parse(k.slice(8))[0];
   if(removed(owner))out.push({key:k,history:{owner,kind:'quiz',clear:true,rows:[]}},{key:key('references',owner)});
  }
  const prior=before?.quizAttempts?.filter(a=>!removed(a.studentId));
  for(const [owner,g] of group(added(prior,next.quizAttempts),r=>r.studentId)){
   const k=key('quizzes',owner),index=cells.get(k)?.value as QuizIndex|undefined;
   const r=key('references',owner),refs=cells.get(r)?.value as QuizReferences|undefined;
   out.push({key:r,value:refs?extendQuizReferences(refs,g.rows):buildQuizReferences(g.rows)});
   out.push({key:k,value:index?extendQuizIndex(index,g.rows):buildQuizIndex(g.rows),history:{kind:'quiz',owner,...g}});
  }
 }
 const lookups=new Map<string,Map<string,LearningArtifact>>();
 const priorProgress=new Map<string,Map<string,Progress|undefined>>();
 for(const item of out)if(item.key.startsWith('progress:')){
  const [owner,artifact]=JSON.parse(item.key.slice(9));
  const value=item.value as Progress|undefined;
  const old=cells.get(item.key)?.value as Progress|undefined;
  if(!value&&!old?.quizHistory?.length)continue;
  if(seed&&value&&'__studioStats' in value)throw new StoreConflict();
  if(!lookups.has(owner))lookups.set(owner,new Map(next.personal[owner]?.learningArtifacts?.map(a=>[a.id,a])));
  const courseId=lookups.get(owner)!.get(artifact)?.courseId;
  // Optimistic React state still includes the previous uncommitted runs.
  // Compare against it, then extend the compact transaction head only once.
  if(!priorProgress.has(owner))priorProgress.set(owner,new Map(previous[owner]?.learningArtifacts?.map(a=>[a.id,a.studyProgress])));
  const baseline=priorProgress.get(owner)!.get(artifact);
  const rows=value?added(baseline?.quizHistory,value.quizHistory,true):[];
  if(value)item.value=seed?compactProgress(value):compactProgress({...old,...portableProgress(value)},rows);
  if(rows.length||!value)item.history={kind:'studio',owner,artifact,courseId,rows,clear:!value};
 }
 return out;
}
export const projection=Symbol('learning projection');
export type Source={space:string;sequence:number;actor:string|null};
export function source(store:Store):Source|undefined{return (store as Store&{[projection]?:Source})[projection]}
export function accountView(cold:object,cells:Map<string,Cell>,scope:Access|null,space:string,sequence:number){
 const view=assemble(cold,{get:k=>{
  if(scope&&!permitted(scope,k))return null;
  return cells.get(k)?.value;
 }},id=>{
  const index=cells.get(key('bank',id))?.value as LedgerIndex;
  if(!Number.isSafeInteger(index?.count))throw new StoreConflict();
  return ledgerView(index);
 });
 attachQuizReferences(view,buildQuizReferences([]));
 const attempts:QuizAttempt[]=[];
 for(const [k,cell] of cells){
  if(k.startsWith('references:')){
   const indexKey='quizzes:'+k.slice('references:'.length);
   if((!scope||permitted(scope,indexKey))&&!cells.has(indexKey))throw new StoreConflict();
   attachQuizReferences(view,cell.value as QuizReferences);
  }
  if(!k.startsWith('quizzes:')||scope&&!permitted(scope,k))continue;
  const id=JSON.parse(k.slice(8))[0];
  if((cell.value as QuizIndex).count!==(cells.get(key('references',id))?.value as QuizReferences)?.count)throw new StoreConflict();
  for(const a of quizView(cell.value as QuizIndex)){
   if(!scope?.courses||scope.actor===a.studentId||scope.courses.has(a.courseId))attempts.push(a);
  }
 }
 // Keep regular spread-based reducers aware of the active generation. The
 // symbol is deliberately absent from serialized roots and portable backups.
 return {...view,quizAttempts:attempts,tokenUsage:[],[projection]:{space,sequence,actor:scope?.actor??null}};
}

export function restoreHistory(view:Store,cells:Map<string,Cell>,records:Entry[],pending:HistoryChange[]=[]):Store{
 const shape=cells.get('presence:[]')?.value as {token:boolean;quiz:boolean};
 const { [projection]:_,...full}=view as Store&{[projection]?:Source};
 const ledgers=new Map<string,Ledger[]>(),runs=new Map<string,Run[]>(),groups=new Map<string,Entry[]>();
 let tokens:TokenUsage[]=[],answers:QuizAttempt[]=[];
 const runKey=(owner:string,id:string)=>JSON.stringify([owner,id]);
 // Input ordering is independent of timestamp, which may be duplicated or
 // out of order. Studio runs append, the other streams prepend.
 records.sort((a,b)=>b.sequence-a.sequence||a.position-b.position);
 for(const entry of records){
  const {owner,kind,data,artifact}=entry;
  if(kind==='ledger'){
   if(!ledgers.has(owner))ledgers.set(owner,[]);
   ledgers.get(owner)!.push(data as Ledger);
  }else if(kind==='token')tokens.push(data as TokenUsage);
  else if(kind==='quiz')answers.push(data as QuizAttempt);
  else{
   const k=runKey(owner,artifact!);
   if(!groups.has(k))groups.set(k,[]);
   groups.get(k)!.push(entry);
  }
 }
 for(const [k,items] of groups)runs.set(k,items.sort((a,b)=>a.sequence-b.sequence||a.position-b.position).map(e=>e.data as Run));
 for(const p of pending){
  if(p.kind==='ledger')ledgers.set(p.owner,[...p.rows as Ledger[],...ledgers.get(p.owner)??[]]);
  if(p.kind==='token')tokens=(p.rows as TokenUsage[]).concat(tokens);
  if(p.kind==='quiz'){
   if(p.clear)answers=answers.filter(a=>a.studentId!==p.owner);
   answers=(p.rows as QuizAttempt[]).concat(answers);
  }
  if(p.kind==='studio'){
   const k=runKey(p.owner,p.artifact!);
   runs.set(k,p.clear?[]:[...runs.get(k)??[],...p.rows as Run[]]);
  }
 }
 full.personal={...view.personal};
 for(const [uid,p] of Object.entries(view.personal)){
  const ledger=ledgers.get(uid)??[];
  if(ledger.length!==totals(cells,'ledger',uid))throw new StoreConflict();
  full.personal[uid]={...p,ledger,...(p.learningArtifacts?{learningArtifacts:p.learningArtifacts.map(a=>{
   if(!a.studyProgress)return a;
   const list=runs.get(runKey(uid,a.id))??[];
   const count=(a.studyProgress as Progress&{__studioStats?:{count:number}}).__studioStats?.count;
   if(list.length!==(count??0))throw new StoreConflict();
   return {...a,studyProgress:portableProgress({...a.studyProgress,...(list.length?{quizHistory:list}:{})})};
  })}:{})};
 }
 let tokenCount=0,quizCount=0;
 for(const [k,cell] of cells){
  if(k.startsWith('tokens:'))tokenCount+=(cell.value as TokenIndex).count;
  if(k.startsWith('quizzes:'))quizCount+=(cell.value as QuizIndex).count;
 }
 if(!shape||tokens.length!==tokenCount||answers.length!==quizCount)throw new StoreConflict();
 if(tokens.length||shape.token)full.tokenUsage=tokens;else delete full.tokenUsage;
 if(answers.length||shape.quiz)full.quizAttempts=answers;else delete full.quizAttempts;
 return withoutQuizReferences(full);
}
