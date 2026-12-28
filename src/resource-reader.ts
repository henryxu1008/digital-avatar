import {promisifyRequest} from 'idb-keyval';
import {SESSION_KEY,type Store,type User} from './identity.ts';
import {source} from './account-records.ts';
import {historyContext,currentProject,flushLearningWrites,isCurrentStore} from './local-persistence.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import type {Cell} from './learning-database.ts';
import {reference,type IndexedRow} from './learning-summary.ts';
import {joinResource,resourceId,resourceText} from './resource-body.ts';
import {visibleResource} from './resource-records.ts';
import {knowledgeSourceIssue,type KnowledgeEntry} from './personal-knowledge.ts';

function access(store:Store){
 const active=currentProject(),ctx=historyContext(active);
 if(!ctx||source(store)!==source(active))throw new StoreConflict();
 ctx.check();
 return {ctx,active};
}
// Catch same-generation peer writes even when their notification could
// not run (for example while a confirmation dialog blocked this tab).
export async function requireCurrentResourceRead(store:Store,user:User){
 await flushLearningWrites();
 if(sessionStorage.getItem(SESSION_KEY)!==user.id||!isCurrentStore(store))throw new StoreConflict();
 const ctx=historyContext(store);
 if(!ctx||ctx.actor!==user.id)throw new StoreConflict();
 ctx.check();
}
function authorize(active:Store,row:IndexedRow){
 const ref=reference(row),doc=ref?.key&&resourceId(ref.key);
 if(!ref||!doc||doc.id!==row.id||doc.owner!==ref.owner||!visibleResource(active,ref))throw new StoreConflict();
 if(doc.kind==='doc-entry'){
  const user=active.users.find(u=>u.id===doc.owner);
  const entry=row as KnowledgeEntry;
  if(!user||!Array.isArray(entry.sourceMaterials)||knowledgeSourceIssue(active,user,entry))throw new StoreConflict();
 }
 if(doc.kind==='doc-memory'&&doc.owner!==source(active)?.actor){
  const last=active.audits[0];
  if(!last||last.actorId!==source(active)?.actor||!last.action.startsWith('记忆治理 view / '+doc.owner+' / '+doc.id+' / '))throw new StoreConflict();
 }
 return doc;
}
async function revision(table:IDBObjectStore,ctx:ReturnType<typeof access>['ctx']){
 if((await promisifyRequest(table.get([ctx.space])))?.sequence!==ctx.sequence)throw new StoreConflict();
}
export async function readResource<T extends IndexedRow>(store:Store,row:T):Promise<T>{
 const ref=reference(row);
 if(!ref)return row;
 const {active,ctx}=access(store);
 authorize(active,row);
 const full=await useTable('readonly',async table=>{
  await revision(table,ctx);
  return promisifyRequest<Cell>(table.get([ctx.space,0,ref.key!]));
 });
 ctx.check();
 return joinResource(row,full);
}

// Only intersect postings with the caller's authorized rows. Verify exact
// substrings against one body at a time even for overflow or one-letter terms.
export function searchResourceIds<T extends IndexedRow>(store:Store,rows:readonly T[],query:string,signal?:AbortSignal){
 return find(store,rows,[query],true,signal);
}
export function resourceCandidates<T extends IndexedRow>(store:Store,rows:readonly T[],terms:string[],signal?:AbortSignal){
 return find(store,rows,terms,false,signal);
}
async function find<T extends IndexedRow>(store:Store,rows:readonly T[],queries:string[],verify:boolean,signal?:AbortSignal){
 const terms=queries.map(t=>t.trim().toLowerCase()),matches=new Set<string>();
 const groups=new Map<string,{kind:string;owner:string;rows:Map<string,T>}>();
 const session=rows.some(reference)?access(store):undefined;
 function match(text:string){const lower=text.toLowerCase();return terms.some(t=>lower.includes(t))}
 for(const row of rows){
  signal?.throwIfAborted();
  const ref=reference(row),doc=ref&&authorize(session!.active,row);
  if(match((row as T&{title?:string}).title??'')){matches.add(row.id);continue}
  if(!ref||!doc){if(match(resourceText(row)))matches.add(row.id);continue}
  const id=JSON.stringify([doc.kind,doc.owner]);
  if(!groups.has(id))groups.set(id,{...doc,rows:new Map()});
  groups.get(id)!.rows.set(ref.key!,row);
 }
 if(!session)return matches;
 const {ctx}=session;
 if(groups.size)await useTable('readonly',async table=>{
  await revision(table,ctx);
  for(const {owner,kind,rows} of groups.values()){
   const prefix=[ctx.space,3,'doc',kind,owner];
   for(const gram of new Set([...terms.map(t=>t.slice(-2)),''])){
    const low=[...prefix,gram],upper=gram.length===1?[...prefix,gram+'\uffff',[]]:[...low,[]];
    let range=IDBKeyRange.bound(low,upper,false,true);
    for(;;){
     signal?.throwIfAborted();ctx.check();
     const page=await promisifyRequest(table.getAllKeys(range,32)) as IDBValidKey[][];
     for(const posting of page){
      const key=posting.at(-1) as string,row=rows.get(key);
      if(!row)continue;
      rows.delete(key);
      if(!verify){matches.add(row.id);continue}
      const full=await promisifyRequest<Cell>(table.get([ctx.space,0,key]));
      if(match(resourceText(joinResource(row,full))))matches.add(row.id);
     }
     if(page.length<32)break;
     range=IDBKeyRange.bound(page.at(-1)!,upper,true,true);
    }
   }
  }
 });
 signal?.throwIfAborted();ctx.check();
 return matches;
}
