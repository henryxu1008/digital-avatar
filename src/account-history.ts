import {activeUser,classesFor,courseIds,SESSION_KEY,studentsFor,type Store,type User,type Ledger} from './identity.ts';
import {accountRoleEnabled,canManageAdminPage} from './admin-roles.ts';
import type {QuizAttempt} from './course-quiz.ts';
import type {TokenUsage} from './token-accounting.ts';
import {artifactsFor} from './learning-artifacts.ts';
import {historyContext} from './local-persistence.ts';
import {StoreConflict} from './learning-database.ts';
import {campusLedgerCount} from './points-projection.ts';
import {visitCampusLedger} from './points-query.ts';
import {commerceSnapshot} from './commerce-index.ts';
import {scanOperations,allTime} from './operations-query.ts';
import {scanHistory,findToken,type HistoryRows} from './history-storage.ts';

type HistoryKind='ledger'|'token'|'quiz'|'studio';
type Scope='personal'|'class';
type Options={term?:string;scope?:Scope;offset?:number;courseId?:number;artifactId?:string};
function authorize(store:Store,user:User,kind:HistoryKind,scope?:Scope){
 const actor=activeUser(store,user.id),ctx=historyContext(store);
 if(!actor||!accountRoleEnabled(store,actor)||actor.role!==user.role||ctx&&sessionStorage.getItem(SESSION_KEY)!==actor.id)throw new StoreConflict();
 const teacher=actor.role==='教师端',admin=actor.role==='管理端';
 const personal=!admin&&scope!=='class';
 const all=admin&&scope===undefined&&(
  kind==='ledger'&&canManageAdminPage(store,actor,'积分与账务')||
  kind==='token'&&canManageAdminPage(store,actor,'服务结算'));
 const classroom=teacher&&scope==='class'&&kind==='ledger';
 if(!personal&&!all&&!classroom)throw new StoreConflict();
 const owners=all?kind==='ledger'?ctx?[]:store.users.filter(u=>u.role!=='管理端').map(u=>u.id):ctx?.tokenOwners??[...new Set(store.tokenUsage?.map(t=>t.userId))]:
  classroom?studentsFor(store,actor).map(u=>u.id):[actor.id];
 const classIds=classroom?new Set(classesFor(store,actor).map(c=>c.id)):undefined;
 const courses=kind==='quiz'?new Set(courseIds(store,actor)):undefined;
 const artifacts=kind==='studio'?new Set(artifactsFor(store,actor).filter(a=>a.studio?.kind==='自测题').map(a=>a.id)):undefined;
 function allowed(row:HistoryRows[HistoryKind],owner:string){
  if(kind==='ledger')return !classIds||classIds.has((row as Ledger).classId??'');
  if(kind==='token')return (row as TokenUsage).userId===owner&&(all||(row as TokenUsage).account==='个人');
  if(kind==='quiz')return (row as QuizAttempt).studentId===owner&&courses!.has((row as QuizAttempt).courseId);
  return artifacts!.has((row as HistoryRows['studio']).artifactId);
 }
 return {ctx,owners,allowed,all,classroom,courses,artifacts};
}
export function historyTotal(store:Store,user:User,kind:HistoryKind,scope?:Scope){
 try{
  const {ctx,owners,classroom,all}=authorize(store,user,kind,scope);
  if(!ctx||classroom||kind!=='ledger'&&kind!=='token')return;
  if(kind==='ledger'&&all)return campusLedgerCount(store);
  if(kind==='token'&&all&&commerceSnapshot(store))return commerceSnapshot(store)!.token;
  return owners.reduce((sum,id)=>sum+ctx.total(kind,id,kind==='token'&&!all),0);
 }catch{return}
}

export async function visitAccountHistory<K extends HistoryKind>(store:Store,user:User,kind:K,
 visit:(row:HistoryRows[K],owner:string)=>void|false,signal?:AbortSignal,{scope,offset=0,courseId,artifactId,term}:Options={}){
 const {ctx,owners,allowed,all,classroom,courses,artifacts}=authorize(store,user,kind,scope);
 if(courseId!==undefined&&!courses?.has(courseId)||artifactId!==undefined&&!artifacts?.has(artifactId))throw new StoreConflict();
 const groups=courses?[...courseId===undefined?courses:[courseId]].map(String):
  artifacts?[...artifactId===undefined?artifacts:[artifactId]]:[''];
 signal?.throwIfAborted();
 if(!Number.isSafeInteger(offset)||offset<0)throw new RangeError();
 if(ctx){
  if(kind==='ledger'&&all)return visitCampusLedger(store,(row,id)=>visit(row as HistoryRows[K],id),offset,term,signal);
  if(kind==='token'&&all&&commerceSnapshot(store)){
   await scanOperations(store,user.id,'token',allTime,signal,offset,e=>visit(e.data as HistoryRows[K],e.owner));
   return;
  }
  // A single unfiltered account uses IDBCursor.advance to skip the prefix.
  const jump=!term&&owners.length===1&&groups.length===1&&!classroom&&(kind!=='token'||all||
   ctx.total(kind,owners[0],true)===ctx.total(kind,owners[0],false))?offset:0;
  offset-=jump;
  await scanHistory(ctx,kind,owners,(row,id)=>{
   if(!allowed(row,id))return;
   if(offset){offset--;return}
   return visit(row,id);
  },signal,jump,groups,term);
  ctx.check();
  return;
 }
 // Pure in-memory stores used by standalone editors and fixtures.
 const rows:{row:HistoryRows[HistoryKind];owner:string;stamp:number}[]=[];
 const ids=new Set(owners);
 if(kind==='ledger')for(const owner of ids)for(const row of store.personal[owner]?.ledger??[])rows.push({owner,row,stamp:row.id});
 if(kind==='token')for(const row of store.tokenUsage??[])if(ids.has(row.userId))rows.push({owner:row.userId,row,stamp:Date.parse(row.time)});
 if(kind==='quiz')for(const row of store.quizAttempts??[])if(ids.has(row.studentId))rows.push({owner:row.studentId,row,stamp:Date.parse(row.createdAt)});
 if(kind==='studio')for(const a of artifactsFor(store,user))for(const run of a.studyProgress?.quizHistory??[]){
  rows.push({row:{...run,artifactId:a.id,courseId:a.courseId},owner:user.id,stamp:Date.parse(run.createdAt)});
 }
 for(const {row,owner} of rows.sort((a,b)=>b.stamp-a.stamp)){
  if(!allowed(row,owner)||courseId!==undefined&&(row as QuizAttempt).courseId!==courseId||
    artifactId!==undefined&&(row as HistoryRows['studio']).artifactId!==artifactId)continue;
  if(offset){offset--;continue}
  if(visit(row as HistoryRows[K],owner)===false)break;
 }
}
export async function tokenById(store:Store,user:User,id:string){
 const {ctx,all}=authorize(store,user,'token');
 const row=ctx?await findToken(ctx,id,all?undefined:user.id):store.tokenUsage?.find(t=>t.id===id);
 ctx?.check();
 return row&&(all||row.userId===user.id&&row.account==='个人')?row:undefined;
}
