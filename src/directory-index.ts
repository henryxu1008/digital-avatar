import {promisifyRequest} from 'idb-keyval';
import {someCourseReference,type CatalogReferences} from './catalog-references.ts';
import type {LedgerIndex} from './ledger-index.ts';
import {classTeacherIds} from './class-teachers.ts';
import {normalizeEmployeeNumber} from './employee-number.ts';
import {normalizeStudentNumber} from './student-number.ts';
import {StoreConflict} from './history-storage.ts';
import {courseFields,courseLists,privateFields} from './resource-fields.ts';
import type {Classroom,Course,Org,Personal,User} from './identity.ts';
import type {Cell} from './learning-database.ts';

export const directoryLanes=['users','orgs','classes',...courseLists,'personal','audits'] as const;
export type Lane=typeof directoryLanes[number];
type Id=string|number;
type Filter={by?:string;value?:Id};
type Page=Filter&{after?:IDBValidKey;limit?:number};
export const personalHot=new Set<string>([...privateFields,'points','ledger','studioTasks','learningArtifacts','generalChats','courseChats','agentChats','courseSummaryTasks','favoriteConversations']);
const courseLane=(lane:Lane)=>courseLists.some(k=>k===lane);
function ensure(valid:unknown):asserts valid{
 if(!valid)throw new StoreConflict();
}
const text=(id:unknown):id is string=>typeof id==='string'&&id.length>0;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function dirKey(lane:Lane,id:Id){
 ensure(directoryLanes.includes(lane)&&(courseLane(lane)?Number.isSafeInteger(id):text(id)));
 return 'dir-'+lane+':'+JSON.stringify([id]);
}
function address(key:string){
 const n=key.indexOf(':'),lane=key.slice(4,n) as Lane;
 let tuple;
 try{tuple=JSON.parse(key.slice(n+1))}catch{throw new StoreConflict()}
 ensure(Array.isArray(tuple)&&tuple.length===1&&key===dirKey(lane,tuple[0]));
 return {lane,id:tuple[0] as Id};
}
// Validate at the primary-key boundary, including on archive import. A
// directory shell must never overlay separately versioned fields.
export function directoryEntry(cell:Cell){
 ensure(cell&&text(cell.key)&&text(cell.tag)&&object(cell.value));
 const {lane,id}=address(cell.key),{rank,row}=cell.value;
 ensure(typeof rank==='number'&&Number.isFinite(rank)&&object(row));
 if(lane==='personal'){
  ensure(Array.isArray(row.avatars));
  for(const k of personalHot)ensure(!Object.hasOwn(row,k));
 }else{
  if(lane==='audits')ensure(row.id===id&&typeof row.actorId==='string'&&typeof row.action==='string'&&typeof row.time==='string');
  else ensure(row.id===id&&typeof row.name==='string');
  if(lane==='users')ensure(text(row.role));
  if(lane==='classes')ensure(Array.isArray(row.studentIds)&&row.studentIds.every(text));
  if(lane==='classes'||courseLane(lane))ensure(row.teacherIds===undefined||Array.isArray(row.teacherIds)&&row.teacherIds.every(text));
  if(courseLane(lane))ensure(courseFields.every(k=>!Object.hasOwn(row,k)));
 }
 return {lane,id,rank,row};
}
type Entry=ReturnType<typeof directoryEntry>;
const parent=(o:Org)=>o.id==='O00'?undefined:o.parentId||'O00';
function links({lane,row}:Entry){
 // The empty relation is the ordered lane itself. Store keys only, never
 // copies of profiles, rosters, or course metadata.
 const out=new Map<string,Set<Id>>([['',new Set<Id>([''])]]);
 function add(by:string,value?:Id){
  if(!text(value)&&!Number.isSafeInteger(value))return;
  if(!out.has(by))out.set(by,new Set());
  out.get(by)!.add(value!);
 }
 if(lane==='users'){
  const u=row as User;
  add('orgId',u.orgId);add('phone',u.phone);add('role',u.role);
  if(u.role==='学生端')for(const id of [u.id,u.phone,u.studentNumber])add('studentIdentifier',normalizeStudentNumber(id));
  if(u.role==='教师端')add('employeeNumber',normalizeEmployeeNumber(u.employeeNumber));
 }else if(lane==='orgs'){
  const o=row as Org;
  add('parentId',parent(o));add('name',o.name.trim());
 }else if(lane==='classes'){
  const c=row as Classroom;
  add('orgId',c.orgId);add('name',JSON.stringify([c.orgId,c.name.trim()]));
  for(const id of classTeacherIds(c))add('teacherId',id);
  for(const id of c.studentIds)add('studentId',id);
 }else if(lane==='courses'){
  const c=row as Course;
  add('classId',c.classId);add('courseGroupId',c.courseGroupId);
  add('name',JSON.stringify([c.classId,c.name.trim()]));
  // Explicit assignments only. Legacy courses inherit through the class,
  // which remains authoritative for checking effective teacher access.
  for(const id of c.teacherIds??[])add('teacherId',id);
 }else if(lane==='personal'){
  const p=row as Personal;
  if(p.avatarShares?.length)add('shared',1);
 }
 return out;
}
// Only accounts with a reference contribute a key. Course management
// need not load every ledger, catalog or personal shell in the generation.
function linkedEntities(cell?:Cell){
 const ids=new Set<Id>();
 if(!cell||cell.value===undefined)return ids;
 if(cell.key.startsWith('bank:')){
  const ledger=cell.value as LedgerIndex;
  for(const id of Object.keys(ledger.courses))ids.add(Number(id));
  // Ledger classes use JSON tuples, so IDs containing separators survive.
  // Class IDs are strings, distinct from numeric course IDs in IndexedDB.
  for(const tuple of Object.keys(ledger.classes??{})){
   const [id]=JSON.parse(tuple);
   if(text(id))ids.add(id);
  }
 }else if(cell.key.startsWith('catalog:')){
  for(const id of (cell.value as CatalogReferences).courses)ids.add(id);
 }else if(/^(dir-personal|prod):/.test(cell.key)){
  someCourseReference((cell.value as Entry).row,id=>{ids.add(id);return false});
 }
 return ids;
}
const referenceRange=(space:string,id:Id,group=10)=>IDBKeyRange.bound([space,group,id],[space,group,id,[]],true,true);
const removedKey=(space:string,id:Id)=>[space,9,'removed',id];
export async function loadCourseLinks(table:IDBObjectStore,space:string,courses:Set<number>|undefined,cells:Map<string,Cell>){
 if(!courses?.size)return;
 // Visible owners retain their normal live checks. Their last reference
 // may be removed locally without remounting the teacher's projection.
 const counts:Record<number,number>={};
 async function check(id:number){
  let range=referenceRange(space,id);
  for(;;){
   const keys=await promisifyRequest(table.getAllKeys(range,64)) as Id[][];
   for(const key of keys){
    const source=key[3] as string;
    if(!cells.has(source.startsWith('prod:')?source:'dir-personal'+source.slice(source.indexOf(':')))){counts[id]=1;return}
   }
   if(keys.length<64)return;
   range=IDBKeyRange.bound(keys.at(-1)!,range.upper,true,true);
  }
 }
 const ids=[...courses];
 for(let i=0;i<ids.length;i+=64)await Promise.all(ids.slice(i,i+64).map(check));
 const key='course-links:[]';
 cells.set(key,{key,tag:space,value:{courses:Object.keys(counts).map(Number),counts}});
}
// Course and material deletion checks need the original counters only for
// owners who have evidence in a course visible to the current teacher.
function evidence(cell?:Cell){
 const ids=new Set<number>();
 if(!cell?.value)return ids;
 if(cell.key.startsWith('doc-refs:')){
  for(const tuple of Object.keys(cell.value))ids.add(JSON.parse(tuple)[0]);
 }else if(cell.key.startsWith('chat-refs:')){
  for(const id of (cell.value as {index:{courses:number[]}}).index.courses)ids.add(id);
 }else if(/^(references|commerce-media|commerce-service):/.test(cell.key)){
  for(const id of Object.keys((cell.value as {courses:object}).courses))ids.add(Number(id));
 }
 return ids;
}
export async function courseEvidenceKeys(table:IDBObjectStore,space:string,courses:Set<number>){
 const keys=new Set<string>();
 for(const id of courses){
  // Commerce ownership can span the whole school. Its existence is
  // checked separately, without walking through every buyer's summary.
  const base=[space,11,id];
  for(const [start,end] of [[base,[...base,'commerce-']],[[...base,'commerce-\uffff'],[...base,[]]]]){
   let after:IDBValidKey=start;
   for(;;){
    const page:IDBValidKey[]=await promisifyRequest(table.getAllKeys(IDBKeyRange.bound(after,end,true,true),64));
    for(const k of page)keys.add(String((k as IDBValidKey[])[3]));
    if(page.length<64)break;
    after=page.at(-1)!;
   }
  }
 }
 return keys;
}
export function indexDirectory(table:IDBObjectStore,space:string,cell:Cell,old?:Cell,addedReferences?:Set<Id>){
 const group=/^(doc-refs|chat-refs|references|commerce-media|commerce-service):/.test(cell.key)?11:
  /^(bank|catalog|dir-personal|prod):/.test(cell.key)?10:0;
 if(group){
  const linksFor=group===11?evidence:linkedEntities;
  const prev:Set<Id>=linksFor(old),next:Set<Id>=linksFor(cell);
  for(const id of prev)if(!next.has(id))table.delete([space,group,id,cell.key]);
  for(const id of next)if(!prev.has(id)){
   table.put(true,[space,group,id,cell.key]);
   addedReferences?.add(id);
  }
 }
 if(!cell.key.startsWith('dir-'))return;
 ensure(!old||old.key===cell.key);
 const a=old&&directoryEntry(old),b=cell.value===undefined?undefined:directoryEntry(cell);
 const {lane,id}=b??a??address(cell.key);
 // A stale writer can still have an active course/class in its projection.
 // Remember only removals in this generation. Restores have fresh spaces
 // and may legitimately contain historical receipts with no live parent.
 if(addedReferences&&(lane==='classes'||lane==='courses')){
  if(a&&!b)table.put(true,removedKey(space,id));
  if(!a&&b)table.delete(removedKey(space,id));
 }
 const before=a&&links(a),after=b&&links(b);
 // Roster changes cost one index mutation per actual membership change.
 // A plain rename leaves unrelated access paths untouched.
 if(a&&before)for(const [by,values] of before)for(const value of values){
  if(a.rank!==b?.rank||!after?.get(by)?.has(value))table.delete([space,9,lane,by,value,a.rank,id]);
 }
 if(b&&after)for(const [by,values] of after)for(const value of values){
  if(b.rank!==a?.rank||!before?.get(by)?.has(value))table.put(true,[space,9,lane,by,value,b.rank,id]);
 }
 if(courseLane(lane)){
  const key=[space,9,'course-id',id,lane];
  if(!a&&b)table.put(true,key);
  if(a&&!b)table.delete(key);
 }
}
export async function maxDirectoryCourseId(table:IDBObjectStore,space:string){
 const range=IDBKeyRange.bound([space,9,'course-id'],[space,9,'course-id',[]],true,true);
 const cursor=await promisifyRequest(table.openKeyCursor(range,'prev'));
 return cursor?(cursor.key as Id[])[3] as number:0;
}
function rangeFor(space:string,lane:Lane,{by,value,after}:Page){
 ensure(directoryLanes.includes(lane)&&((by===undefined&&value===undefined)||(text(by)&&(text(value)||Number.isSafeInteger(value)))));
 const prefix=[space,9,lane,by??'',value??''];
 if(after!==undefined){
  // A cursor is only meaningful in the same generation and relation.
  ensure(Array.isArray(after)&&after.length===7&&prefix.every((v,i)=>v===after[i])&&Number.isFinite(after[5]));
  dirKey(lane,after[6] as Id);
 }
 return IDBKeyRange.bound(after??prefix,[...prefix,[]],true,true);
}
export function directoryCount(table:IDBObjectStore,space:string,lane:Lane,filter:Filter={}){
 return promisifyRequest(table.count(rangeFor(space,lane,filter)));
}
export async function directoryPage(table:IDBObjectStore,space:string,lane:Lane,options:Page={}){
 const {limit=64,by,value}=options;
 ensure(Number.isSafeInteger(limit)&&limit>0&&limit<=1024);
 const keys=await promisifyRequest(table.getAllKeys(rangeFor(space,lane,options),limit+1)) as Id[][];
 const more=keys.length>limit;
 if(more)keys.pop();
 const cells=await Promise.all(keys.map(async key=>{
  const primary=dirKey(lane,key[6]);
  const cell=await promisifyRequest<Cell>(table.get([space,primary]));
  const entry=directoryEntry(cell);
  ensure(cell.key===primary&&entry.rank===key[5]&&(!by||links(entry).get(by)?.has(value!)));
  return cell;
 }));
 return {cells,after:more?keys.at(-1):undefined};
}

// Check the final state of each logical patch under the same readwrite
// transaction as the entity writes. A stale tab can change a different
// entity and still race a name reservation, a parent move, or a deletion.
// Only new relations are checked, so unrelated legacy data stays editable.
export async function verifyDirectory(table:IDBObjectStore,space:string,changes:{cell:Cell;old?:Cell}[],addedReferences=new Set<Id>()){
 const added=[...addedReferences];
 for(let i=0;i<added.length;i+=64){
  const removed=await Promise.all(added.slice(i,i+64).map(id=>promisifyRequest(table.getKey(removedKey(space,id)))));
  ensure(removed.every(key=>!key));
 }
 async function read<T>(lane:Lane,id:Id){
  const key=dirKey(lane,id),cell=await promisifyRequest<Cell>(table.get([space,key]));
  ensure(cell?.key===key);
  return directoryEntry(cell).row as T;
 }
 async function requirePath(id:string|undefined,child?:string){
  const seen=new Set<string>();
  if(child)seen.add(child);
  while(id){
   ensure(!seen.has(id));seen.add(id);
   const org=await read<Org>('orgs',id);
   ensure(org.status!=='停用');
   id=parent(org);
  }
 }
 async function unreferenced(lane:Lane,by:string,value:Id){
  ensure(await directoryCount(table,space,lane,{by,value})===0);
 }
 async function checkChildren(id:Id){
  let after:IDBValidKey|undefined;
  do{
   const page=await directoryPage(table,space,'orgs',{by:'parentId',value:id,after});
   ensure(page.cells.every(c=>directoryEntry(c).row.status==='停用'));
   after=page.after;
  }while(after);
 }
 for(const {cell,old} of changes){
  if(!cell.key.startsWith('dir-'))continue;
  const a=old&&directoryEntry(old),b=cell.value===undefined?undefined:directoryEntry(cell);
  const {lane,id}=b??a??address(cell.key);
  if(lane==='personal'||lane==='archivedCourses'||lane==='archivedDemoCourses')continue;
  if(lane==='orgs'){
   const o=b?.row as Org|undefined,prev=a?.row as Org|undefined;
   const disabling=o?.status==='停用'&&prev?.status!=='停用';
   if(!o||disabling){
    ensure(id!=='O00');
    await unreferenced('users','orgId',id);
    await unreferenced('classes','orgId',id);
    if(!o)await unreferenced('orgs','parentId',id);
    else await checkChildren(id);
   }
   if(o&&(!prev||parent(o)!==parent(prev)||prev.status==='停用'&&o.status!=='停用'))await requirePath(parent(o),o.id);
  }
  if(!b){
   // A prior tab can have added history without touching this entity's tag.
   // Check the final transaction state so removing the last link is valid.
   if(lane==='classes'||lane==='courses')ensure(!await promisifyRequest(table.getKey(referenceRange(space,id))));
   if(lane==='courses')ensure(!await promisifyRequest(table.getKey(referenceRange(space,id,11))));
   if(lane==='classes')await unreferenced('courses','classId',id);
   if(lane==='users'){
    await unreferenced('classes','studentId',id);
    await unreferenced('classes','teacherId',id);
   }
   continue;
  }
  const before=a&&links(a),after=links(b);
  for(const by of ['name','phone','employeeNumber','studentIdentifier']){
   for(const value of after.get(by)??[]){
    if(!before?.get(by)?.has(value))ensure(await directoryCount(table,space,lane,{by,value})===1);
   }
  }
  if(lane==='users'||lane==='classes'){
   const {orgId}=b.row as User|Classroom;
   if(!a||a.row.orgId!==orgId){ensure(text(orgId));await requirePath(orgId)}
  }
  if(lane==='users')ensure(!a||b.row.role===a.row.role);
  if(lane!=='classes'&&lane!=='courses')continue;
  const moved=lane==='courses'&&(!a||b.row.classId!==a.row.classId);
  let eligible:Set<string>|undefined;
  if(moved)eligible=new Set(classTeacherIds(await read<Classroom>('classes',(b.row as Course).classId)));
  for(const by of ['studentId','teacherId']){
   const role=by==='teacherId'?'教师端':'学生端';
   const pending:string[]=[];
   async function verifyMembers(){
    const members=await Promise.all(pending.map(uid=>read<User>('users',uid)));
    ensure(members.every(u=>u.role===role&&u.status==='启用'));
    pending.length=0;
   }
   for(const value of after.get(by)??[]){
    if(!moved&&before?.get(by)?.has(value))continue;
    ensure(text(value));
    if(lane==='courses'){
     eligible??=new Set(classTeacherIds(await read<Classroom>('classes',(b.row as Course).classId)));
     ensure(eligible.has(value));
    }
    pending.push(value);
    if(pending.length===64)await verifyMembers();
   }
   if(pending.length)await verifyMembers();
  }
 }
}
