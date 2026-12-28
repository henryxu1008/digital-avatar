import {promisifyRequest} from 'idb-keyval';
import {activeUser,isFull,type Audit,type Store,type User} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {historyContext} from './local-persistence.ts';
import {StoreConflict} from './history-storage.ts';
import {statisticsRange,withStatistics} from './directory-statistics-store.ts';

export function statisticsContext(store:Store,user:User,signal?:AbortSignal,page?:'实训统计'){
 const ctx=historyContext(store),actor=activeUser(store,user.id);
 if(!ctx||ctx.actor!==user.id||!actor||!(page?canManageAdminPage(store,actor,page):isFull(actor)))throw new StoreConflict();
 return {...ctx,check(){signal?.throwIfAborted();ctx.check()}};
}
export function readDirectoryStatistics(store:Store,user:User,signal?:AbortSignal){
 return withStatistics(statisticsContext(store,user,signal),(_,state)=>state.totals);
}
export async function indexedNames(table:IDBObjectStore,space:string,lane:'users'|'classes',ids:Set<string>){
 const names=new Map<string,string>(),keys=[...ids];
 for(let i=0;i<keys.length;i+=64){
  await Promise.all(keys.slice(i,i+64).map(async id=>{
   if(!id)return;
   const name=await promisifyRequest<string|undefined>(table.get([space,12,'name',lane,id]));
   if(name!==undefined)names.set(id,name);
  }));
 }
 return names;
}
export function readAdministratorLinks(store:Store,user:User,signal?:AbortSignal){
 const ctx=statisticsContext(store,user,signal);
 return withStatistics(ctx,async(table,state)=>{
  const audits=await promisifyRequest<Audit[]>(table.getAll(statisticsRange([ctx.space,12,'role-audit']),20));
  const names=await indexedNames(table,ctx.space,'users',new Set(audits.map(a=>a.actorId)));
  return {counts:state.roles,audits,names};
 });
}
