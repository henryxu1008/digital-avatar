import {saveImportedUsers,type Entry,type Role} from './user-batch.ts';
import {promisifyRequest} from 'idb-keyval';
import {type Store,type User,type Course,type Classroom,type Org,activeUser,isFull,saveUser,saveClass,
 saveCourseTeachers,saveOrganization,setOrganizationStatus,removeOrganization} from './identity.ts';
import {classTeacherIds} from './class-teachers.ts';
import {saveClassRoster,removeClass} from './class-roster.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {saveAdminAccount,type AdminCredential} from './admin-accounts.ts';
import {normalizeStudentNumber} from './student-number.ts';
import {normalizeEmployeeNumber} from './employee-number.ts';
import {directoryPage,directoryEntry,directoryCount,dirKey,type Lane} from './directory-index.ts';
import {withStatistics} from './directory-statistics-store.ts';
import {directoryView} from './directory-records.ts';
import {resourceView} from './resource-records.ts';
import {accountChanges} from './account-records.ts';
import {useTable,StoreConflict} from './history-storage.ts';
import {patchFor,type Cell} from './learning-database.ts';
import {commitDirectory,historyContext} from './local-persistence.ts';

export type DirectoryRows={users:User;orgs:Org;classes:Classroom;courses:Course};
export type Section=keyof DirectoryRows;
export type ManagedRow<K extends Section>={id:DirectoryRows[K]['id'];row:DirectoryRows[K];tag:string};
type Filter={order?:'newest'|'oldest';by?:string;value?:string;text?:string;role?:string;status?:string;access?:string;after?:IDBValidKey;limit?:number};
type Result<K extends Section>={rows:ManagedRow<K>[];total?:number;after?:IDBValidKey};
type Action=
 | {lane:'users';row:User;expected:string|null;credential?:AdminCredential}
 | {lane:'orgs';row:Org;expected:string|null;operation?:'save'|'status'|'remove'}
 | {lane:'classes';row:Classroom;expected:string|null;operation?:'save'|'roster'|'remove'}
 | {lane:'courses';row:Course;expected:string};
const pages={users:'用户管理',orgs:'组织管理',classes:'课程与班级',courses:'课程与班级'};
function ensure(ok:unknown):asserts ok{if(!ok)throw new StoreConflict()}
async function get(table:IDBObjectStore,space:string,lane:Lane,id:number|string){
 const key=dirKey(lane,id);
 const cell=await promisifyRequest<Cell|undefined>(table.get([space,key]));
 if(cell)ensure(cell.key===key);
 return cell;
}
function unpack<K extends Section>(lane:K,cell:Cell):ManagedRow<K>{
 const entry=directoryEntry(cell);
 ensure(entry.lane===lane);
 const row=entry.row as DirectoryRows[K];
 return {id:row.id,row,tag:cell.tag};
}
// Verify the mounted principal against the same snapshot as the requested
// records. A suspended tab may not have processed a revocation notification.
async function read<T>(store:Store,user:User,lane:Section,visit:(table:IDBObjectStore,space:string,actor:User,anchor:Cell)=>Promise<T>,indexed=false){
 const ctx=historyContext(store);
 ensure(ctx&&ctx.actor===user.id&&Object.hasOwn(pages,lane));
 ctx.check();
 const run=async(table:IDBObjectStore)=>{
  const anchor=await get(table,ctx.space,'users',user.id);
  ensure(anchor);
  const actor=unpack('users',anchor).row;
  ensure(actor.role==='管理端'&&actor.status==='启用'&&JSON.stringify(actor)===JSON.stringify(activeUser(store,user.id)));
  ensure(canManageAdminPage(store,actor,pages[lane])||
   lane==='users'&&canManageAdminPage(store,actor,'管理员账号')||
   lane==='orgs'&&(canManageAdminPage(store,actor,'用户管理')||canManageAdminPage(store,actor,'管理员账号'))||
   (lane==='users'||lane==='orgs')&&canManageAdminPage(store,actor,'课程与班级'));
  return visit(table,ctx.space,actor,anchor);
 };
 const result=indexed?await withStatistics(ctx,run):await useTable('readonly',run);
 ctx.check();
 return result;
}
function visible(store:Store,actor:User,lane:Section,row:DirectoryRows[Section]){
 if(lane!=='users'||canManageAdminPage(store,actor,'用户管理'))return true;
 return (row as User).role==='管理端'?canManageAdminPage(store,actor,'管理员账号'):canManageAdminPage(store,actor,'课程与班级');
}
// Counts are range operations on the existing relation index. Only the
// visible organization page and its root need to cross the IDB boundary.
export function organizationCounts(store:Store,user:User,ids:string[],includeRoot:boolean,signal:AbortSignal){
 return read(store,user,'orgs',async(table,space)=>{
  ensure(ids.length<=63);
  signal.throwIfAborted();
  const cell=includeRoot?await get(table,space,'orgs','O00'):undefined;
  const root=cell?unpack('orgs',cell):undefined;
  const counts=new Map<string,{users:number;classes:number;children:number}>();
  await Promise.all((root?[root.id,...ids]:ids).map(async value=>{
   const by='orgId';
   const [users,classes,children]=await Promise.all([
    directoryCount(table,space,'users',{by,value}),directoryCount(table,space,'classes',{by,value}),
    directoryCount(table,space,'orgs',{by:'parentId',value})
   ]);
   counts.set(value,{users,classes,children});
  }));
  signal.throwIfAborted();
  return {counts,root};
 });
}
export function readDirectoryItems<K extends Section>(store:Store,user:User,lane:K,ids:readonly DirectoryRows[K]['id'][]){
 return read(store,user,lane,async(table,space,actor)=>{
  const rows:ManagedRow<K>[]=[];
  for(let i=0;i<ids.length;i+=64){
   const cells=await Promise.all(ids.slice(i,i+64).map(id=>get(table,space,lane,id)));
   for(const cell of cells)if(cell){
    const item=unpack(lane,cell);
    if(visible(store,actor,lane,item.row))rows.push(item);
   }
  }
  return rows;
 });
}
export async function readDirectoryItem<K extends Section>(store:Store,user:User,lane:K,id:DirectoryRows[K]['id']){
 const rows=await readDirectoryItems(store,user,lane,[id]);
 return rows.at(0);
}

async function registered(table:IDBObjectStore,space:string,order:string,after:IDBValidKey|undefined,limit:number){
 const prefix=[space,12,'registered',order];
 if(after!==undefined)ensure(Array.isArray(after)&&after.length===6&&prefix.every((part,i)=>after[i]===part));
 const range=IDBKeyRange.bound(after??prefix,[...prefix,[]],true,true);
 const keys=await promisifyRequest(table.getAllKeys(range,limit+1)) as IDBValidKey[][];
 const more=keys.length>limit;
 if(more)keys.pop();
 const cells=await Promise.all(keys.map(async key=>{
  const cell=await get(table,space,'users',String(key[5]));
  ensure(cell);return cell;
 }));
 return {cells,after:more?keys.at(-1):undefined};
}
export function queryDirectory<K extends Section>(store:Store,user:User,lane:K,filter:Filter={}):Promise<Result<K>>{
 return read(store,user,lane,async(table,space,actor)=>{
  const limit=filter.limit??24;
  ensure(Number.isSafeInteger(limit)&&limit>=1&&limit<=63);
  const term=filter.text?.trim().normalize('NFKC').toLowerCase();
  const rows:ManagedRow<K>[]=[];
  const sorted=lane==='users'&&filter.order;
  const accept=(cell:Cell)=>{
   const item=unpack(lane,cell),row=item.row;
   if(!visible(store,actor,lane,row)||filter.role&&(row as User).role!==filter.role||
      filter.access&&(row as User).access!==filter.access||filter.status&&((row as Org).status??'启用')!==filter.status)return;
   if(sorted&&by&&by!=='id'){
    const u=row as User;
    if(by==='studentIdentifier'){
     if(u.role!=='学生端'||![u.id,u.phone,u.studentNumber].some(v=>normalizeStudentNumber(v)===value))return;
    }else if(by==='employeeNumber'){
     if(u.role!=='教师端'||normalizeEmployeeNumber(u.employeeNumber)!==value)return;
    }else if(!['role','orgId','phone'].includes(by)||Reflect.get(u,by)!==value)return;
   }
   if(term&&![row.id,row.name,(row as User).studentNumber,(row as User).employeeNumber,(row as User).phone]
    .some(v=>v!=null&&String(v).normalize('NFKC').toLowerCase().includes(term)))return;
   rows.push(item);
  };
  let by=filter.by,value=filter.value?.trim(),after=filter.after;
  if(!value)by=value=undefined;
  if(by==='id'&&value){
   const id=lane==='courses'?Number(value):value;
   const cell=typeof id==='number'&&!Number.isSafeInteger(id)?undefined:await get(table,space,lane,id);
   if(cell)accept(cell);
   return {rows,total:rows.length};
  }
  if(!by&&filter.role){by='role';value=filter.role}
  if(by==='studentIdentifier')value=normalizeStudentNumber(value);
  if(by==='employeeNumber')value=normalizeEmployeeNumber(value);
  const indexed={by,value};
  // Exact filters use the relation key range. Free text post-filters the
  // same bounded pages and stops when full. It never builds a result list
  // for all matching pages just to display a count.
  do{
   const page=sorted?await registered(table,space,sorted,after,limit-rows.length):
    await directoryPage(table,space,lane,{...indexed,after,limit:limit-rows.length});
   for(const cell of page.cells)accept(cell);
   after=page.after;
  }while(after&&rows.length<limit);
  const filtered=term||filter.status||filter.access||filter.role&&by!=='role'||lane==='users'&&!canManageAdminPage(store,actor,'用户管理');
  return {rows,after,total:filtered?undefined:await directoryCount(table,space,lane,indexed)};
 },lane==='users'&&!!filter.order);
}

// A deleted class may move detached courses to the archive. Move the
// course field flags and ordered material references with them, leaving
// attachment bytes in their existing content store.
async function classCourses(table:IDBObjectStore,space:string,cells:Map<string,Cell>,id:string,archive:boolean){
 let after:IDBValidKey|undefined;
 do{
  const page=await directoryPage(table,space,'courses',{by:'classId',value:id,after,limit:63});
  for(const cell of page.cells){
   cells.set(cell.key,cell);
   if(!archive)continue;
   const suffix=JSON.stringify(['courses',directoryEntry(cell).id]);
   for(const prefix of ['doc-course:'+suffix,'doc-material:'+suffix.slice(0,-1)+',']){
    let start=[space,prefix];
    for(;;){
     const rows=await promisifyRequest<Cell[]>(table.getAll(IDBKeyRange.bound(start,[space,prefix+'\uffff']),64));
     for(const row of rows)cells.set(row.key,row);
     if(rows.length<64)break;
     start=[space,rows.at(-1)!.key+'\0'];
    }
   }
  }
  after=page.after;
 }while(after);
}
function reduce(store:Store,actor:User,action:Action):Store{
 switch(action.lane){
  case 'users':
   ensure(isFull(actor));
   if(action.row.role==='管理端')return saveAdminAccount(store,actor,action.row,action.credential,action.expected===null);
   {
    const result=saveUser(store,actor,action.row);
    if(!action.credential||result===store)return result;
    ensure(!store.school&&action.expected===null);
    return {...result,accountCredentials:{...result.accountCredentials,[action.row.id]:action.credential}};
   }
  case 'orgs':
   if(action.operation==='remove')return removeOrganization(store,actor,action.row.id);
   if(action.operation==='status')return setOrganizationStatus(store,actor,action.row.id,action.row.status??'启用');
   return saveOrganization(store,actor,action.row);
  case 'classes':
   if(action.operation==='remove')return removeClass(store,actor,action.row.id);
   if(action.operation==='roster')return saveClassRoster(store,actor,action.row.id,action.row.studentIds);
   return saveClass(store,actor,action.row);
  case 'courses':return saveCourseTeachers(store,actor,action.row.id,action.row.teacherIds??[]);
 }
}

export async function applyDirectory(store:Store,user:User,action:Action){
 const {patch,edit}=await read(store,user,action.lane,async(table,space,actor,anchor)=>{
  const cells=new Map<string,Cell>([[anchor.key,anchor]]);
  const include=async(lane:Section,id:string|number)=>{
   const cell=await get(table,space,lane,id);
   if(cell)cells.set(cell.key,cell);
   return cell;
  };
  const current=await include(action.lane,action.row.id);
  ensure((current?.tag??null)===action.expected);
  const people=new Set<string>();
  const removing=action.lane==='classes'&&action.operation==='remove';
  switch(action.lane){
   case 'users':
    ensure(isFull(actor)&&['学生端','教师端','管理端'].includes(action.row.role)&&['启用','停用'].includes(action.row.status));
    await include('orgs',action.row.orgId);
    break;
   case 'orgs':{
    ensure(isFull(actor));
    const old=current&&unpack('orgs',current).row;
    await include('orgs','O00');
    for(const parent of [old?.parentId,action.row.parentId])if(parent)await include('orgs',parent);
    break;
   }
   case 'classes':{
    const old=current&&unpack('classes',current).row;
    if(!removing){
     await include('orgs',action.row.orgId);
     for(const id of action.row.studentIds)people.add(id);
     for(const id of classTeacherIds(action.row))people.add(id);
    }
    if(old&&(removing||action.operation!=='roster'&&classTeacherIds(old).length===1&&
     classTeacherIds(action.row).length===1&&(classTeacherIds(old)[0]!==classTeacherIds(action.row)[0]||old.teacherId!==action.row.teacherId))){
     await classCourses(table,space,cells,old.id,removing);
    }
    break;
   }
   case 'courses':
    ensure(current);
    await include('classes',unpack('courses',current).row.classId);
    for(const id of action.row.teacherIds??[])people.add(id);
    break;
  }
  const ids=Array.from(people);
  for(let i=0;i<ids.length;i+=64)await Promise.all(ids.slice(i,i+64).map(id=>include('users',id)));
  // An isolated projection keeps the same shared fields and source symbol.
  // Missing rows are outside this command and cannot generate tombstones.
  const view=directoryView({...store,archivedCourses:[],archivedDemoCourses:[]},cells);
  const before=removing?resourceView(view,cells,null):view;
  const next=reduce(before,actor,action);
  ensure(next!==before);
  const patch=patchFor(accountChanges(before,next,cells),cells);
  ensure(patch.items.some(item=>item.key.startsWith('dir-audits:')));
  if(current)(patch.anchors??=[]).push([current.key,current.tag]);
  if(action.lane==='courses'){
   const cls=cells.get(dirKey('classes',unpack('courses',current!).row.classId));
   ensure(cls);patch.anchors!.push([cls.key,cls.tag]);
  }
  // Credentials and legacy import decisions still live in the cold root.
  // No other field from the isolated view may replace the mounted store.
  const edit=next.adminCredentials!==before.adminCredentials?{adminCredentials:next.adminCredentials}:
   next.accountCredentials!==before.accountCredentials?{accountCredentials:next.accountCredentials}:
   next.classImports!==before.classImports?{classImports:next.classImports}:undefined;
  return {patch,edit};
 });
 await commitDirectory(store,patch,edit);
}

// Import from the same bounded directory view in both editors. The directory
// indexes enforce uniqueness across pages and concurrent writers at commit.
export async function importDirectoryUsers(store:Store,user:User,role:Role,orgId:string,entries:Entry[],classIds:string[],credentials?:import('./account-credentials.ts').AccountCredential[]){
 ensure(!store.school);
 const {patch,edit}=await read(store,user,'users',async(table,space,actor,anchor)=>{
  ensure(isFull(actor));
  const cells=new Map<string,Cell>([[anchor.key,anchor]]);
  async function include<K extends Section>(lane:K,id:string){
   const cell=cells.get(dirKey(lane,id))??await get(table,space,lane,id);
   ensure(cell);
   cells.set(cell.key,cell);
   return unpack(lane,cell).row;
  }
  const people=new Set<string>();
  await include('orgs',orgId);
  for(const id of new Set(classIds)){
   const cls=await include('classes',id);
   let parent=cls.orgId;
   const visited=new Set<string>();
   while(parent!==orgId){
    ensure(parent!=='O00'&&!visited.has(parent));
    visited.add(parent);
    const row=await include('orgs',parent);
    ensure(row.status!=='停用');
    parent=row.parentId||'O00';
   }
   for(const uid of [...cls.studentIds,...classTeacherIds(cls)])people.add(uid);
   if(role==='教师端')await classCourses(table,space,cells,id,false);
  }
  const ids=[...people];
  for(let i=0;i<ids.length;i+=64)await Promise.all(ids.slice(i,i+64).map(id=>include('users',id)));
  const before=directoryView({...store,archivedCourses:[],archivedDemoCourses:[]},cells);
  const next=saveImportedUsers(before,actor,role,orgId,entries,classIds,credentials);
  ensure(next!==before&&next.users.length===before.users.length+entries.length);
  const patch=patchFor(accountChanges(before,next,cells),cells);
  // A concurrently moved organization must not extend an import's scope.
  for(const cell of cells.values())if(cell.key.startsWith('dir-orgs:'))(patch.anchors??=[]).push([cell.key,cell.tag]);
  if(role==='教师端')for(const id of new Set(classIds)){
   (patch.classCourses??=[]).push([id,before.courses.filter(course=>course.classId===id).length]);
  }
  return {patch,edit:credentials?{accountCredentials:next.accountCredentials}:undefined};
 });
 await commitDirectory(store,patch,edit);
}
