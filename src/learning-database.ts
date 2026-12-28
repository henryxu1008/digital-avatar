import {buildQuizIndex,needsQuizRebuild,quizIndexWriter,type QuizIndex} from './quiz-index.ts';
import type {Entry} from './history-storage.ts';
import type {QuizAttempt} from './course-quiz.ts';
import {consumeRosterDraft} from './roster-draft.ts';
import {loadGuests,guestPartial} from './visitor-store.ts';
import {loadProducts} from './product-records.ts';
import {ensureActivities,updateActivities} from './activity-index.ts';
import {experimentCourseUsed} from './experiment-projection.ts';
import {loadActivities,shapeKey} from './activity-records.ts';
import {readCodeUses} from './points-projection.ts';
import {loadCommerceCells} from './operations-projection.ts';
import {loadDirectory,type DirectoryRequest} from './directory-load.ts';
import {courseKnowledgeMounts} from './knowledge-scope.ts';
import {seedDirectory} from './directory-records.ts';
import {updateDirectoryStatistics,seedStatistics,storedStatistics,emptyStatistics} from './directory-statistics-store.ts';
import {classTeacherIds} from './class-teachers.ts';
import {dirKey,directoryCount,directoryEntry,indexDirectory,verifyDirectory,loadCourseLinks,courseEvidenceKeys} from './directory-index.ts';
import {accessFor} from './account-records.ts';
import {resourceRows,mergeCounts,expandResources} from './resource-records.ts';
import {documentSummary,joinResource,resourceId,tupleOf,recordKey} from './resource-body.ts';
import {knowledgePolicy} from './knowledge-policy.ts';
import {linkAsset,resourceAsset} from './resource-assets.ts';
import {chatRows,chatPrefixes} from './chat-records.ts';
import {commerceChanges} from './commerce-index.ts';
import {indexDocument,removeDocument,documentId} from './search-records.ts';
import {importLegacyRows,type Legacy} from './legacy-history.ts';
import {randomId} from './random-id.ts';
import {promisifyRequest} from 'idb-keyval';
import {mergeCatalogReferences} from './catalog-references.ts';
import {mergeOrder,type Change} from './learning-records.ts';
import {accountChanges,accountView,sharedRoot,ownerTypes,linkedTask,source,restoreHistory,type Access} from './account-records.ts';
import {useTable,indexHistoryEntry,writeHistory,type HistoryChange,validateReceipts,archiveRows,StoreConflict} from './history-storage.ts';
export {learningDB,StoreConflict} from './history-storage.ts';
import {summarize,reference,type IndexedRow} from './learning-summary.ts';
import type {Classroom,Store} from './identity.ts';

// [space] is the revision. [space, string] holds catalog and accounting
// records. [space, 0, string] holds bodies. Numbers sort before strings in
// IndexedDB, so even a missed notification cannot hydrate the body range.
export const catalogPageSize=64,detailPageSize=10;
export type Cell={key:string;tag:string;value:unknown};
export type Patch={id:string;sequence?:number;classCourses?:[string,number][];rosterDraft?:{id:string;actor:string;revision:string;count:number};batchDraft?:{actor:string;revision:string};anchors?:[string,string][];items:(Change&{expected:string|null;order?:unknown})[]};
export type Pointer={version:1|2|3|4|5|6|7|8;space:string;pending?:Patch[]};
type Head={sequence:number;last:string;stage?:string;layout?:2|3|4|5|6};
function range(space:string){return IDBKeyRange.bound([space],[space,[]])}
function readHead(table:IDBObjectStore,space:string){
 return promisifyRequest<Head>(table.get([space])).then(head=>{
  if(!head||!Number.isSafeInteger(head.sequence))throw new StoreConflict();
  return head;
 });
}
function writeRow(table:IDBObjectStore,space:string,full:Cell,insert=false,store?:Store,old?:Cell){
 if(old&&full.key.startsWith('doc-memory:')&&full.value&&!reference(full.value)){
  const original=old.value as {learningPoint?:string};
  if(original.learningPoint)full={...full,value:{...full.value,learningPoint:original.learningPoint}};
 }
 const {key,tag,value}=full;
 if(insert)indexDirectory(table,space,full);
 const doc=resourceId(key);
 if(key.startsWith('doc-'))linkAsset(table,space,key,value,old?.value);
 if(doc&&reference(value)){
  const ref=reference(value)!,prior=reference(old?.value);
  if(!prior||prior.tag!==ref.tag||ref.key!==key||ref.space!==space||ref.owner!==doc.owner||
     (value as {content:string}).content!==''||!old)throw new StoreConflict();
  const row={key,tag,value:{...value as object,__learningRef:prior}};
  table.put(row,[space,key]);
  return row;
 }
 indexDocument(table,space,key,value);
 const policy=doc?.library&&store?knowledgePolicy(store,value as {title:string;content:string}):undefined;
 const summary=doc?documentSummary(space,full,policy):summarize(space,key,tag,value);
 const row=summary===value?full:{key,tag,value:summary};
 const write=insert?'add':'put';
 table[write](row,[space,key]);
 if(summary!==value)table[write](full,[space,0,key]);
 else if(!insert&&key.startsWith('task:'))table.delete([space,0,key]);
 return row;
}
async function scan(table:IDBObjectStore,space:string,visit:(row:Cell)=>void,prefix=''){
 let cursor=prefix;
 for(;;){
  const bounds=IDBKeyRange.bound([space,cursor],prefix?[space,prefix+'\uffff']:[space,[]],true,true);
  const batch=await promisifyRequest<Cell[]>(table.getAll(bounds,catalogPageSize));
  for(const cell of batch){
   if(!cell?.key||cell.key<=cursor||!cell.tag||cell.value===undefined)throw new StoreConflict();
   visit(cell);
   cursor=cell.key;
  }
  if(batch.length<catalogPageSize)return;
 }
}
// Refresh only stale account projections already in the authorized read set.
// The raw history, account revision and optimistic-write tags are unchanged.
async function rebuildQuizCaches(space:string,sequence:number,stale:Cell[]){
 await useTable('readwrite',async table=>{
  if((await readHead(table,space)).sequence!==sequence)throw new StoreConflict();
  for(const cell of stale){
   const [owner]=JSON.parse(cell.key.slice('quizzes:'.length));
   const prefix=[space,1,'quiz',owner];
   const index=buildQuizIndex([]),append=quizIndexWriter(index);
   // Reverse chronological keys put the newest attempt last within each
   // course, including rows sharing the same timestamp.
   const req=table.openCursor(IDBKeyRange.bound(prefix,[...prefix,[]],false,true),'prev');
   let cursor=await promisifyRequest(req);
   while(cursor){
    const entry=cursor.value as Entry,attempt=entry.data as QuizAttempt;
    if(entry.kind!=='quiz'||entry.owner!==owner||attempt.studentId!==owner)throw new StoreConflict();
    append(attempt);
    cursor.continue();
    cursor=await promisifyRequest(req);
   }
   if(index.count!==(cell.value as QuizIndex).count)throw new StoreConflict();
   cell.value=index;
   table.put(cell,[space,cell.key]);
  }
  await promisifyRequest(table.transaction);
 });
}

export async function readRecords(space:string,scope?:Access,request?:DirectoryRequest){
 const result=await useTable('readonly',async table=>{
  const head=await readHead(table,space),cells=new Map<string,Cell>();
  let directory:Store|undefined;
  const save=(cell:Cell)=>{cells.set(cell.key,cell)};
  if(request){
   if(head.layout!==6)throw new StoreConflict();
   let data=await loadDirectory(table,space,cells,request);
   data=await loadProducts(table,space,cells,data,request.actor,request.products);
   data=await loadGuests(table,space,cells,data);
   scope=accessFor(data,request.actor);directory=data;
   const references=new Set<number>();
   for(const id of scope.courses??[])if(await experimentCourseUsed(table,space,id))references.add(id);
   await loadActivities(table,space,cells,!!scope.directory?.partial,head.sequence,references,guestPartial(data));
   await loadCommerceCells(table,space,scope,cells,data);
   await readCodeUses(table,space,cells,request.root);
  }
  if(scope&&(head.layout===5||head.layout===6)){
   // Only the small shared balances/counters are needed across owners.
   // The JSON tuple prefix includes the separator to disambiguate IDs.
   let ranges=['presence:',...chatPrefixes(scope),...scope.resources??[]];
   if(!request)ranges.push('commerce-');
   const accounts=['wallet:','bank:','tokens:','references:','catalog:'];
   if(scope.directory){
    ranges=ranges.filter(p=>p!=='doc-refs:'&&p!=='chat-refs:');
    // Other owners' quiz, token, chat and document history is not needed
    // to present a profile. A teacher also gets the exact course evidence
    // needed for deletion guards, regardless of current class membership.
    const profile=['wallet:','bank:','catalog:'];
    const personal=['tokens:','references:','doc-refs:','chat-refs:'];
    // A material may still be referenced by a different, unmounted
    // account. Include the reference indexes for the visible courses
    // without opening other owners' documents, answers or conversations.
    const evidence=scope.courses??new Set<number>();
    if(!scope.courses&&!scope.directory.partial)for(const cell of cells.values()){
     if(cell.key.startsWith('dir-courses:'))evidence.add(Number(directoryEntry(cell).id));
    }
    if(evidence.size)for(const k of await courseEvidenceKeys(table,space,evidence))ranges.push(k);
    if(scope.courses)await loadCourseLinks(table,space,scope.courses,cells);
    for(const k of cells.keys())if(k.startsWith('dir-personal:')){
     const suffix=k.slice('dir-personal:'.length);
     for(const prefix of profile)ranges.push(prefix+suffix);
     if(scope.owners.has(JSON.parse(suffix)[0]))for(const prefix of personal)ranges.push(prefix+suffix);
     else if(scope.resetSummary)ranges.push('references:'+suffix,'chat-refs:'+suffix);
    }
   }else ranges.push(...accounts);
   for(const id of scope.owners)for(const kind of ownerTypes){
    const single=['tasks','artifacts','quizzes'].includes(kind);
    ranges.push(kind+':['+JSON.stringify(id)+(single?']':','));
   }
   // Follow only published sources and their exact task dependencies.
   // Appending to the set visits each distinct dependent key once.
   for(const k of scope.links){
    const cell=await promisifyRequest<Cell|undefined>(table.get([space,k]));
    if(!cell)continue;
    save(cell);
    const task=linkedTask(k,cell.value);
    if(task)scope.links.add(task);
   }
   const keys=[...new Set(ranges.filter(p=>p.endsWith(']')))];
   for(let i=0;i<keys.length;i+=catalogPageSize){
    const rows=await Promise.all(keys.slice(i,i+catalogPageSize).map(k=>promisifyRequest<Cell|undefined>(table.get([space,k]))));
    for(const row of rows)if(row)save(row);
   }
   for(const prefix of ranges)if(!prefix.endsWith(']'))await scan(table,space,save,prefix);
   if(directory){
    const legacy=courseKnowledgeMounts(directory,scope.actor??undefined).filter(m=>m.baseIds===undefined);
    const prefixes=new Set<string>();
    for(const [k,cell] of cells)if(k.startsWith('doc-base:')){
     const [owner,baseId]=tupleOf(k);
     if(legacy.some(m=>m.owner===owner&&m.avatarId===Reflect.get(cell.value as object,'avatarId')))
      prefixes.add(recordKey('entry',owner,baseId).slice(0,-1)+',');
    }
    // The expansion is restricted to legacy base records matched above.
    // Add read authority for resourceView, which filters again per course.
    for(const prefix of prefixes)if(!scope.resources!.includes(prefix)){scope.resources!.push(prefix);await scan(table,space,save,prefix)}
   }
  }else await scan(table,space,save);
  if((head.layout===5||head.layout===6)&&!cells.has('doc-policy:[]'))throw new StoreConflict();
  return {head,cells,scope};
 });
 const stale=[...result.cells.values()].filter(cell=>cell.key.startsWith('quizzes:')&&needsQuizRebuild(cell.value as QuizIndex));
 if(stale.length)await rebuildQuizCaches(space,result.head.sequence,stale);
 return result;
}

// The temporary generation is never visible through STORE_KEY. Its head
// and ownership marker commit together, so an interrupted cutover can be
// reclaimed by the next holder of the exclusive migration lock.
const staging='learning-stage:';
export async function cleanStages(active?:string,migrating=false){
 if(!navigator.locks)return;
 await useTable('readwrite',async table=>{
  const keys=await promisifyRequest(table.getAllKeys(IDBKeyRange.bound(staging,staging+'\uffff'),64)) as string[];
  // A completed v8 generation cannot own an unfinished entity upgrade.
  // Ordinary account switches usually have no abandoned stage at all.
  if(!keys.length)return;
  const resume=migrating&&active?await promisifyRequest<Migration|undefined>(table.get([active,21])):undefined;
  for(const marker of keys){
   const space=marker.slice(staging.length);
   const token=await promisifyRequest(table.get(marker));
   const head=await promisifyRequest<Head>(table.get([space]));
   if(resume?.space===space&&resume.token===token&&head?.stage===token)continue;
   if(head?.stage&&head.stage===token){
    if(space!==active)table.delete(range(space));
    else{delete head.stage;table.put(head,[space])}
   }
   table.delete(marker);
  }
  await promisifyRequest(table.transaction);
 });
}
export function finishStage(space:string){
 return useTable('readwrite',async table=>{
  const head=await promisifyRequest<Head>(table.get([space]));
  if(head?.stage){delete head.stage;table.put(head,[space])}
  table.delete(staging+space);return promisifyRequest(table.transaction);
 });
}
async function writeGeneration(space:string,fill:(table:IDBObjectStore,head:Head,put:(cell:Cell)=>void)=>Promise<void>,layout:2|6=6){
 const head:Head={sequence:0,last:'',layout};
 await useTable('readwrite',async table=>{
  const done=promisifyRequest(table.transaction);
  void done.catch(()=>{});
  try{
   await fill(table,head,cell=>writeRow(table,space,cell,true));
   if(navigator.locks){
    head.stage=randomId();
    table.add(head.stage,staging+space);
   }
   table.add(head,[space]);
   await done;
  }catch(error){
   try{table.transaction.abort()}catch{/* already aborted */}
   await done.catch(()=>{});throw error;
  }
 });
 return head;
}
async function seedNewDomains(table:IDBObjectStore,space:string,store:Store,put:(cell:Cell)=>void){
 const cells=new Map<string,Cell>();
 for(const {key,value,history} of commerceChanges(null,store,cells,true)){
  if(history)await writeHistory(table,space,0,history,true);
  put({key,tag:space,value});
 }
 let n=0;
 for(const {key,value} of chatRows(null,store,cells)){
  if(value!==undefined)put({key,tag:space,value});
  if(++n%catalogPageSize===0)await promisifyRequest(table.count([space,key]));
 }
}
export async function seedResources(table:IDBObjectStore,space:string,store:Store){
 let n=0;
 for(const {key,value} of resourceRows(null,store,new Map())){
  if(value!==undefined)writeRow(table,space,{key,value,tag:space},true,store);
  if(++n%16===0)await promisifyRequest(table.count([space,key]));
 }
}
export async function seedRecords(space:string,store:Store,legacy?:Legacy){
 const head=await writeGeneration(space,async(table,_head,put)=>{
  let n=0;
  const batches=new Set<string>();
  for(const {key,value,history} of accountChanges(null,store,new Map(),true)){
   if(legacy&&key.startsWith('bank:'))continue;
   if(history)await writeHistory(table,space,0,history,true,batches);
   const ref=reference(value);
   if(ref){
    const row=await promisifyRequest<Cell>(table.get([ref.space,0,key]));
    if(!row||row.tag!==ref.tag||row.key!==key)throw new StoreConflict();
    put({key,value:row.value,tag:space});
   }else put({key,value,tag:space});
   if(++n%catalogPageSize===0)await promisifyRequest(table.count([space,key]));
  }
  if(legacy)await importLegacyRows(table,space,store,legacy,put);
  await seedNewDomains(table,space,store,put);
  await seedResources(table,space,store);
  await seedDirectory(table,space,store);
 });
 await ensureActivities(space,store);
 return head;
}
type Cursor={step:number;after?:IDBValidKey};
type Migration=Cursor&{source:string;sequence:number;space:string;token:string;copied?:boolean};
// Only primary ranges are copied. Keep tombstones, consumed receipt IDs and
// unfinished selection drafts. Rebuild all derived keys in the new space.
async function copyPage(table:IDBObjectStore,old:string,space:string,cursor:Cursor,guard:()=>void,version?:number){
 const ranges:[IDBValidKey[],IDBValidKey[],number][]=[
  [[old],[old,1],4],[[old,1],[old,2],catalogPageSize],
  [[old,2,'batch'],[old,2,'batch',[]],catalogPageSize],
 ];
 if(version&&version>=6)ranges.push([[old,9,'removed'],[old,9,'removed',[]],64],[[old,13],[old,14],64]);
 ranges.push([[old,''],[old,[]],catalogPageSize]);
 const [start,end,size]=ranges[cursor.step];
 const bounds=IDBKeyRange.bound(cursor.after??start,end,true,true);
 const [keys,values]=await Promise.all([promisifyRequest(table.getAllKeys(bounds,size)) as Promise<IDBValidKey[][]>,
  promisifyRequest(table.getAll(bounds,size))]);
 guard();
 const directory:Cell[]=[];
 for(const [i,key] of keys.entries()){
  const row=values[i],domain=key[1];
  if(domain===2||domain===9||domain===13){
   if(domain!==2||key[2]==='batch'&&row===true)table.add(row,[space,...key.slice(1)]);
   continue;
  }
  if(domain===1)indexHistoryEntry(table,space,row);
  else if(domain===0)indexDocument(table,space,row.key,row.value);
  else if(typeof domain!=='string'||row.key!==domain||!row.tag)throw new StoreConflict();
  else{
   // v6 could have a half-built projection from an interrupted v7 import.
   if(version===6&&(domain.startsWith('act-')||domain===shapeKey))continue;
   indexDirectory(table,space,row);
   if(domain.startsWith('dir-'))directory.push(row);
   if(domain.startsWith('doc-'))linkAsset(table,space,row.key,row.value,undefined);
   if(domain.startsWith('chat-'))indexDocument(table,space,row.key,row.value);
   const ref=reference(row.value);
   if(ref){
    if(ref.space!==old||ref.tag!==row.tag&&!resourceId(row.key))throw new StoreConflict();
    ref.space=space;
   }
  }
  table.add(row,[space,...key.slice(1)]);
 }
 if(directory.length)await seedStatistics(table,space,(await storedStatistics(table,space))!,directory);
 if(keys.length<size){cursor.step++;delete cursor.after}
 else cursor.after=keys.at(-1);
 return cursor.step===ranges.length;
}

function rebindJournal(old:string,space:string,pending:Patch[]){
 return pending.map(p=>({...p,items:p.items.map(item=>{
  const ref=reference(item.value);
  if(!ref||!resourceId(item.key))return item;
  if(ref.space!==old||ref.key!==item.key)throw new StoreConflict();
  return {...item,value:{...item.value as object,__learningRef:{...ref,space}}};
 })}));
}

// The checkpoint belongs to a specific serialized root AND its IDB revision.
// It advances in the same transaction as the copied page. Never modify the
// active v6/v7 rows, even if the final localStorage publication is rejected.
export async function upgradeEntities(p:Pointer,store:Store,source:string,guard:()=>void){
 const old=p.space;
 let stage:Migration;
 do{
  guard();
  stage=await useTable('readwrite',async table=>{
   const done=promisifyRequest(table.transaction);
   void done.catch(()=>{});
   try{
    const head=await readHead(table,old);
    if(head.layout!==6)throw new StoreConflict();
    let checkpoint=await promisifyRequest<Migration|undefined>(table.get([old,21]));
    if(checkpoint){
     const {space,token}=checkpoint;
     if(!space||space===old||!token||(await readHead(table,space)).stage!==token)throw new StoreConflict();
     if(checkpoint.source!==source||checkpoint.sequence!==head.sequence){
      table.delete(range(space));table.delete(staging+space);
      checkpoint=undefined;
     }
    }
    if(!checkpoint){
     const space=randomId(),token=randomId();
     checkpoint={source,space,sequence:head.sequence,token,step:0};
     table.add({...head,stage:token},[space]);
     table.add(token,staging+space);
     table.add(emptyStatistics(head.sequence),[space,12]);
    }
    if(!checkpoint.copied){
     checkpoint.copied=await copyPage(table,old,checkpoint.space,checkpoint,guard,p.version);
     table.put(checkpoint,[old,21]);
    }
    guard();await done;
    return checkpoint;
   }catch(error){
    try{table.transaction.abort()}catch{/* already aborted */}
    await done.catch(()=>{});throw error;
   }
  });
 }while(!stage.copied);
 const {space,sequence}=stage;
 if(p.pending?.length)await transact(space,rebindJournal(old,space,p.pending),guard,store,true);
 await ensureActivities(space,p.version===6?store:undefined,guard,source,store);
 return {space,sequence};
}

// Keep the v3 physical ordering, tags and transaction sequence. Rebuild
// derived keys instead of copying addresses pointing at the old generation.
export async function upgradeAccounts(old:string,space:string,store:Store,pending:Patch[],guard:()=>void,version?:number){
 const head=await writeGeneration(space,async(table,head,put)=>{
  const previous=await readHead(table,old);
  if(version!==undefined&&version!==previous.layout)throw new StoreConflict();
  if(previous.layout!==3&&previous.layout!==4&&previous.layout!==5)throw new StoreConflict();
  head.sequence=previous.sequence;head.last=previous.last;
  const cursor={step:0};
  while(!await copyPage(table,old,space,cursor,guard)){/* same write transaction */}
  if(previous.layout===3)await seedNewDomains(table,space,store,put);
  if(previous.layout!==5)await seedResources(table,space,store);
  await seedDirectory(table,space,store,head.sequence);
 });
 await ensureActivities(space,store,guard);
 if(pending.length){
  // v5 metadata-only edits point to unchanged bodies. Rebind copies of
  // their references, never the recoverable journal in the old generation.
  await transact(space,rebindJournal(old,space,pending),guard,store);
 }
 if((await readChanges(old,[])).head.sequence!==head.sequence)throw new StoreConflict();
}
// Upgrade v1 originals in bounded pages before processing the old order vectors.
export function upgradeRecords(old:string,space:string){
 return writeGeneration(space,async(table,head,put)=>{
  const previous=await readHead(table,old);
  if(previous.layout)throw new StoreConflict();
  head.sequence=previous.sequence;head.last=previous.last;
  await scan(table,old,put);
 },2);
}

export async function legacyCatalog(space:string,pending:Patch[]):Promise<Legacy>{
 return useTable('readonly',async table=>{
  const head=await readHead(table,space),cells=new Map<string,Cell>();
  let directory:Store|undefined;
  if(head.layout!==2)throw new StoreConflict();
  for(const kind of ['tasks','task','artifacts','artifact','progress','usage','wallet','ledgers']){
   await scan(table,space,c=>cells.set(c.key,c),kind+':');
  }
  const overlay=new Set(pending.flatMap(p=>p.items.map(i=>i.key)).filter(k=>k.startsWith('ledger:')||k.startsWith('token:')));
  for(const key of overlay){
   const cell=await promisifyRequest<Cell|undefined>(table.get([space,key]));
   if(cell)cells.set(key,cell);
  }
  previewJournal(cells,head,pending);
  return {space,sequence:head.sequence,cells,overlay};
 });
}

export function discardRecords(space:string){
 return useTable('readwrite',table=>{
  table.delete(staging+space);table.delete(range(space));return promisifyRequest(table.transaction);
 });
}
export function values(cells:Map<string,Cell>){
 return {get:(key:string)=>cells.get(key)?.value};
}

export function patchFor(items:Change[],cells:Map<string,Cell>):Patch{
 const patch:Patch={id:randomId(),items:items.map(item=>{
  const old=cells.get(item.key);
  return {...item,expected:old?.tag??null,...(/^(tasks|artifacts|usage|catalog|doc-refs):/.test(item.key)?{order:old?.value}:{})};
 })};
 // Single-instructor handoff rewrites all inherited course assignments.
 // Bind both the member versions and the set size. A concurrent insert
 // changes only the relation index, never the classroom's own version.
 for(const item of items){
  if(!item.key.startsWith('dir-classes:')||!item.value)continue;
  const previous=cells.get(item.key);
  if(!previous)continue;
  const old=directoryEntry(previous).row as Classroom;
  const before=classTeacherIds(old),after=classTeacherIds((item.value as {row:Classroom}).row);
  if(before.length!==1||after.length!==1||before[0]===after[0])continue;
  let n=0;
  for(const c of cells.values())if(c.key.startsWith('dir-courses:')&&directoryEntry(c).row.classId===old.id){
   (patch.anchors??=[]).push([c.key,c.tag]);n++;
  }
  (patch.classCourses??=[]).push([old.id,n]);
 }
 return patch;
}
export function applyPatch(cells:Map<string,Cell>,patch:Patch){
 for(const {key,value} of patch.items){
  if(value===undefined)cells.delete(key);
  else cells.set(key,{key,value,tag:patch.id});
 }
}

function resolveItem(id:string,item:Patch['items'][number],old:Cell|undefined,patch:Patch){
 const {key,expected}=item;
 if(key.startsWith('chat-body:')&&item.value===undefined&&expected===null&&old){
  const doc=documentId(key)!;
  const parent='chat-'+doc.kind+':'+JSON.stringify([doc.owner,doc.id]);
  if(!patch.items.some(i=>i.key===parent&&i.expected&&i.value===undefined))throw new StoreConflict();
  return {key,value:undefined,tag:id};
 }
 if((old?.tag??null)===expected)return {key,value:item.value,tag:id};
 const value=key.startsWith('doc-refs:')?mergeCounts(item.order,item.value,old?.value):
  key.startsWith('catalog:')?mergeCatalogReferences(item.order,item.value,old?.value):mergeOrder(key,item.order,item.value,old?.value);
 if(value===undefined)throw new StoreConflict();
 return {key,value,tag:randomId()};
}

export function previewJournal(cells:Map<string,Cell>,head:Head,patches:Patch[]){
 for(const patch of patches.slice(patches.findIndex(p=>p.id===head.last)+1)){
  if(!patch.id||!Array.isArray(patch.items))throw new StoreConflict();
  for(const item of patch.items){
   const row=resolveItem(patch.id,item,cells.get(item.key),patch);
   if(row.value===undefined)cells.delete(row.key);
   else cells.set(row.key,row);
  }
 }
}

// Require a live parent after the entire batch. A concurrent insert must
// not survive deletion of its library, nor resurrect a removed course file.
async function verifyResources(table:IDBObjectStore,space:string,patch:Patch,store:Store|undefined,guard:()=>void){
 const parents=new Set<string>(),absent=new Set<string>();
 for(const {key,value} of patch.items){
  if(!key.startsWith('doc-'))continue;
  const ids=tupleOf(key),kind=key.slice(4,key.indexOf(':'));
  if(value===undefined){
   const child=kind==='library'?'official':kind==='base'?'entry':kind==='course'?'material':'';
   if(child)absent.add(recordKey(child,...ids).slice(0,-1)+',');
  }else{
   const parent=kind==='entry'?'base':kind==='official'?'library':kind==='material'?'course':'';
   if(parent)parents.add(recordKey(parent,...ids.slice(0,-1)));
   const asset=resourceAsset(key,value);
   if(asset&&await promisifyRequest(table.getKey([space,8,asset.id])))throw new StoreConflict();
  }
  if(store&&kind==='policy')await reviewLibraries(table,space,store,guard);
 }
 for(const key of parents)if(!await promisifyRequest(table.getKey([space,key])))throw new StoreConflict();
 for(const p of absent)if(await promisifyRequest(table.getKey(IDBKeyRange.bound([space,p],[space,p+'\uffff']))))throw new StoreConflict();
}

export async function reviewLibraries(table:IDBObjectStore,space:string,store:Store,guard:()=>void){
 for(const prefix of ['doc-entry:','doc-official:']){
  let after=prefix;
  for(;;){
   const page=await promisifyRequest<Cell[]>(table.getAll(IDBKeyRange.bound([space,after],[space,prefix+'\uffff'],true,true),32));
   for(const row of page){
    const ref=reference(row.value);
    if(!ref)throw new StoreConflict();
    const full=await promisifyRequest<Cell>(table.get([space,0,row.key]));
    const doc=joinResource(row.value as {id:string;title:string;content:string},full);
    Object.assign(ref,knowledgePolicy(store,doc));
    table.put(row,[space,row.key]);after=row.key;guard();
   }
   if(page.length<32)break;
  }
 }
}

// Validate and commit every line of the same step in a single transaction.
// Never read a body to compare versions, advance progress or remove a row.
export async function transact(space:string,patches:Patch[],guard:()=>void,store?:Store,stagingLegacy=false){
 return useTable('readwrite',async table=>{
  const tx=table.transaction;
  // A request's error bubbles before IDBTransaction.error is populated.
  // Wait for abort itself so a duplicate receipt is reported as a conflict
  // and the dependent synchronous journal is withdrawn instead of replayed.
  const done=new Promise<void>((resolve,reject)=>{
   tx.oncomplete=()=>resolve();
   tx.onabort=()=>reject(tx.error??new DOMException('学习记录事务已中止。','AbortError'));
  });
  void done.catch(()=>{});
  try{
   const head=await readHead(table,space);
   if(head.layout!==6)throw new StoreConflict();
   const from=patches.findIndex(p=>p.id===head.last)+1;
   const merged:Change[]=[],summaries:Cell[]=[];
   for(const patch of patches.slice(from)){
    if(!patch.id||!Array.isArray(patch.items)||patch.sequence!==undefined&&patch.sequence!==head.sequence)throw new StoreConflict();
    if(patch.batchDraft){
     // The selection and the receipt share the entity transaction. An
     // aborted attempt must leave the exact same draft available to retry.
     const {actor,revision}=patch.batchDraft;
     const key=[space,13,'user-batch',actor];
     const draft=await promisifyRequest<{revision:string}|undefined>(table.get(key));
     if(!revision||draft?.revision!==revision||!patch.anchors?.some(([k])=>k===dirKey('users',actor)))throw new StoreConflict();
     table.delete(key);
    }
    for(const [id,count] of patch.classCourses??[]){
     if(await directoryCount(table,space,'courses',{by:'classId',value:id})!==count)throw new StoreConflict();
    }
    const anchors=patch.anchors??[];
    for(let i=0;i<anchors.length;i+=catalogPageSize){
     await Promise.all(anchors.slice(i,i+catalogPageSize).map(async([key,tag])=>{
      const anchor=await promisifyRequest<Cell|undefined>(table.get([space,key]));
      if(!anchor||anchor.tag!==tag)throw new StoreConflict();
     }));
    }
    const directory:{cell:Cell;old?:Cell}[]=[],changes:typeof directory=[];
    const history:HistoryChange[]=[];
    const addedReferences=new Set<number|string>();
    for(let offset=0;offset<patch.items.length;offset+=catalogPageSize){
     const items=patch.items.slice(offset,offset+catalogPageSize);
     const old=await Promise.all(items.map(({key})=>promisifyRequest<Cell|undefined>(table.get([space,key]))));
     guard();
     for(const [i,item] of items.entries()){
      const row=resolveItem(patch.id,item,old[i],patch),{key,value,tag}=row;
      const prior=old[i];
      indexDirectory(table,space,row,prior,addedReferences);
      changes.push({cell:row,old:prior});
      if(key.startsWith('dir-'))directory.push({cell:row,old:prior});
      if(prior&&documentId(key)&&!(resourceId(key)&&reference(value)))await removeDocument(table,space,key);
      if(tag!==patch.id)merged.push({key,value});
      if(item.history)history.push(item.history);
      if(value===undefined){
       linkAsset(table,space,key,undefined,prior?.value);
       table.delete([space,key]);
       if(reference(old[i]?.value))table.delete([space,0,key]);
      }else{
       const saved=writeRow(table,space,row,false,store,prior);
       if(saved!==row)summaries.push(saved);
      }
     }
    }
    if(directory.length||addedReferences.size)await verifyDirectory(table,space,directory,addedReferences);
    await updateDirectoryStatistics(table,space,directory,head.sequence);
    if(patch.rosterDraft)await consumeRosterDraft(table,space,patch,guard);
    if(stagingLegacy){
     // Replay against the pre-split cells. All activity projections in this
     // unpublished generation are derived once from the resulting rows.
     const batches=new Set<string>();
     for(const change of history)await writeHistory(table,space,head.sequence+1,change,false,batches);
    }else await updateActivities(table,space,changes,history,head.sequence,store);
    await verifyResources(table,space,patch,store,guard);
    guard();
    head.sequence++;head.last=patch.id;
    table.put(head,[space]);
   }
   await done;
   return {head,merged,summaries};
  }catch(error){
   try{tx.abort()}catch{/* transaction already aborted */}
   await done.catch(()=>{});
   if(tx.error?.name==='ConstraintError'||(error as DOMException)?.name==='ConstraintError')throw new StoreConflict();
   throw error;
  }
 });
}

export async function readChanges(space:string,keys:string[]){
 return useTable('readonly',async table=>{
  const head=await readHead(table,space),entries:(Cell|undefined)[]=[];
  for(let offset=0;offset<keys.length;offset+=catalogPageSize){
   entries.push(...await Promise.all(keys.slice(offset,offset+catalogPageSize)
    .map(key=>promisifyRequest<Cell|undefined>(table.get([space,key])))));
  }
  return {head,entries};
 });
}

export async function readPage<T extends IndexedRow>(owner:string,kind:'artifact'|'task',rows:T[]){
 if(rows.length>detailPageSize)throw new RangeError('学习记录超出单页上限。');
 if(!rows.some(reference))return rows;
 return useTable('readonly',table=>Promise.all(rows.map(async row=>{
  const ref=reference(row);
  if(!ref)return row;
  if(ref.owner!==owner)throw new StoreConflict();
  const key=kind+':'+JSON.stringify([owner,row.id]);
  const full=await promisifyRequest<Cell>(table.get([ref.space,0,key]));
  if(!full||full.key!==key||full.tag!==ref.tag||(full.value as T)?.id!==row.id||reference(full.value))throw new StoreConflict();
  return {...full.value as T,...('studyProgress' in row?{studyProgress:row.studyProgress}:{})};
 })));
}

// Only explicit backup and replacement need every body. Use fixed-size
// batches, preserving pending local edits that have no disk reference yet.
export async function expandProject(store:Store,pending:Patch[]=[],sequence=source(store)?.sequence){
 const ref=source(store);
 if(ref){
  const {cells,head}=await readRecords(ref.space);
  if(head.sequence!==sequence)throw new StoreConflict();
  const outstanding=pending.slice(pending.findIndex(p=>p.id===head.last)+1);
  previewJournal(cells,head,outstanding);
  const full=accountView(sharedRoot(store),cells,null,ref.space,head.sequence);
  store=await expandHistory(full,cells,ref.space,head.sequence,outstanding);
 }
 return expandBodies(store);
}
export async function expandHistory(store:Store,cells:Map<string,Cell>,space:string,sequence:number,pending:Patch[]=[],legacy=false){
 const rows=await useTable('readonly',async table=>{
  if((await readHead(table,space)).sequence!==sequence)throw new StoreConflict();
  if(pending.length)await validateReceipts(table,space,pending.map(p=>p.items.flatMap(i=>i.history?[i.history]:[])));
  return archiveRows(table,space);
 });
 return restoreHistory(store,cells,rows,pending.flatMap(p=>p.items.flatMap(i=>i.history?[i.history]:[])),legacy);
}
export async function expandBodies(store:Store){
 const personal={...store.personal};
 for(const [uid,p] of Object.entries(personal)){
  async function expand<T extends IndexedRow>(rows:T[],kind:'artifact'|'task'){
   const all:T[]=[];
   for(let i=0;i<rows.length;i+=detailPageSize)all.push(...await readPage(uid,kind,rows.slice(i,i+detailPageSize)));
   return all;
  }
  if(p.learningArtifacts?.some(reference)||p.studioTasks?.some(reference)){
   personal[uid]={...p,...(p.learningArtifacts?{learningArtifacts:await expand(p.learningArtifacts,'artifact')}:{}),
    ...(p.studioTasks?{studioTasks:await expand(p.studioTasks,'task')}:{})};
  }
 }
 return expandResources({...store,personal},async rows=>{
  if(!rows.some(reference))return rows;
  return useTable('readonly',table=>Promise.all(rows.map(async row=>{
   const ref=reference(row);
   if(!ref?.key)return row;
   const cell=await promisifyRequest<Cell>(table.get([ref.space,0,ref.key]));
   return joinResource(row,cell);
  })));
 });
}
