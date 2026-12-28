import {promisifyRequest} from 'idb-keyval';
import {activeUser,type Course,type Store} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {historyContext} from './local-persistence.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import {directoryEntry,directoryPage,dirKey} from './directory-index.ts';
import {courseSchedule} from './credit-automation-store.ts';

async function read<T>(store:Store,page:string,signal:AbortSignal,select:(table:IDBObjectStore,space:string)=>Promise<T>){
 const ctx=historyContext(store),actor=ctx&&activeUser(store,ctx.actor);
 if(!actor||!ctx||!canManageAdminPage(store,actor,page))throw new StoreConflict();
 ctx.check();
 const value=await useTable('readonly',async table=>{
  const head=await promisifyRequest(table.get([ctx.space]));
  if(head?.sequence!==ctx.sequence)throw new StoreConflict();
  return select(table,ctx.space);
 });
 signal.throwIfAborted();
 ctx.check();
 return value;
}

// Only the automatic-rule preview needs the campus timetable. Never put
// these projections into a writable Store or read lesson attachments.
export function readSchedule(store:Store,signal:AbortSignal){
 return read(store,'额度与兑换码',signal,async(table,space)=>{
  const rows:ReturnType<typeof courseSchedule>[]=[];
  let after:IDBValidKey|undefined;
  do{
   signal.throwIfAborted();
   const page=await directoryPage(table,space,'courses',{after,limit:63});
   for(const cell of page.cells)rows.push(courseSchedule(directoryEntry(cell).row as Course));
   after=page.after;
  }while(after);
  return rows;
 });
}

export function ledgerLabels(store:Store,entry:{classId?:string;courseId?:number},signal:AbortSignal){
 return read(store,'积分与账务',signal,async(table,space)=>{
  async function label(lane:'classes'|'courses',id?:number|string){
   if(id===undefined)return;
   const key=dirKey(lane,id);
   const cell=await promisifyRequest(table.get([space,key]));
   if(!cell)return;
   if(cell.key!==key)throw new StoreConflict();
   return String(directoryEntry(cell).row.name);
  }
  const [course,cls]=await Promise.all([label('courses',entry.courseId),label('classes',entry.classId)]);
  return {course,cls};
 });
}
