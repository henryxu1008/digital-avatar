import type {DirectoryMode} from './directory-state.ts';
import {promisifyRequest} from 'idb-keyval';
import type {Classroom,Store,User,Org,Course} from './identity.ts';
import type {Cell} from './learning-database.ts';
import {classTeacherIds} from './class-teachers.ts';
import {directoryEntry,dirKey,directoryPage,maxDirectoryCourseId,type Lane} from './directory-index.ts';
import {directoryLanes,directoryView} from './directory-records.ts';
import {StoreConflict} from './history-storage.ts';
import {courseLists} from './resource-fields.ts';

export type DirectoryRequest={root:Store;actor:string|null;mode?:DirectoryMode};
// Resolve membership, authorization and account dependencies inside the same
// read transaction. A page from another generation cannot extend this view.
export async function loadDirectory(table:IDBObjectStore,space:string,cells:Map<string,Cell>,request:DirectoryRequest){
 const {root,actor}=request;
 if(directoryLanes.some(k=>Object.hasOwn(root,k)))throw new StoreConflict();
 const range=IDBKeyRange.bound([space,'dir-'],[space,'dir-\uffff']);
 const highest=await maxDirectoryCourseId(table,space);
 // A small demo directory fits in one page. Probe with keys, never values.
 const small=(await promisifyRequest(table.getAllKeys(range,64))).length<64;
 const get=async(lane:Lane,id:string|number)=>{
  const key=dirKey(lane,id);
  const cell=cells.get(key)??await promisifyRequest<Cell|undefined>(table.get([space,key]));
  if(!cell)return;
  if(cell.key!==key)throw new StoreConflict();
  cells.set(key,cell);
  return directoryEntry(cell).row;
 };
 const user=actor?await get('users',actor) as User|undefined:undefined;
 const enabled=user?.status==='启用'?user:undefined;
 const mode=enabled?request.mode??'':'';
 const expanded=mode==='admin'&&enabled?.role==='管理端';
 const partial=!small&&!expanded;
 const large=partial&&enabled?.role==='管理端'&&await promisifyRequest(table.count(range))>4096;
 if(!partial){
  let start:IDBValidKey=[space,'dir-'];
  for(;;){
   const page:Cell[]=await promisifyRequest<Cell[]>(table.getAll(IDBKeyRange.bound(start,range.upper,true,true),64));
   for(const cell of page)cells.set(cell.key,cell);
   if(page.length<64)break;
   start=[space,page.at(-1)!.key];
  }
 }else{
  const owners=new Set<string>(),orgs=new Set(['O00']);
  if(enabled)owners.add(enabled.id);
  const related=async(lane:Lane,by:string,value:string|number,visit:(cell:Cell)=>void)=>{
   let after:IDBValidKey|undefined;
   do{
    const page:Awaited<ReturnType<typeof directoryPage>>=await directoryPage(table,space,lane,{by,value,after,limit:63});
    for(const cell of page.cells){cells.set(cell.key,cell);visit(cell)}
    after=page.after;
   }while(after);
  };
  if(mode==='orgs'){
   let after:IDBValidKey|undefined;
   do{
    const page:Awaited<ReturnType<typeof directoryPage>>=await directoryPage(table,space,'orgs',{limit:63,after});
    for(const cell of page.cells)cells.set(cell.key,cell);
    after=page.after;
   }while(after);
  }
  if(enabled){
   for(const room of root.discussionRooms??[])if(room.ownerId===enabled.id||room.studentIds.includes(enabled.id)){
    owners.add(room.ownerId);
    for(const id of room.studentIds)owners.add(id);
   }
   for(const group of root.studentGroups??[])if(group.createdBy===enabled.id||group.studentIds.includes(enabled.id)){
    owners.add(group.createdBy);
    for(const id of group.studentIds)owners.add(id);
   }
  }
  await related('personal','shared',1,cell=>owners.add(String(directoryEntry(cell).id)));
  for(const work of root.communityWorks??[])if(!work.serverManaged)owners.add(work.ownerId);
  if(enabled&&enabled.role!=='管理端'){
   const teacher=enabled.role==='教师端',classes:Classroom[]=[];
   await related('classes',teacher?'teacherId':'studentId',enabled.id,cell=>classes.push(directoryEntry(cell).row as Classroom));
   for(const c of classes){
    orgs.add(c.orgId);
    for(const id of classTeacherIds(c))owners.add(id);
    if(teacher)for(const id of c.studentIds)owners.add(id);
    else for(let i=0;i<c.studentIds.length;i+=64)await Promise.all(c.studentIds.slice(i,i+64).map(id=>get('users',id)));
    await related('courses','classId',c.id,cell=>{
     const course=directoryEntry(cell).row as Course;
     if(course.createdBy)owners.add(course.createdBy);
    });
   }
  }
  if(enabled&&enabled.role!=='管理端'){
   const groups=new Set<string>();
   for(const cell of cells.values())if(cell.key.startsWith('dir-courses:')){
    const group=(directoryEntry(cell).row as Course).courseGroupId;
    if(group)groups.add(group);
   }
   for(const group of groups)await related('courses','courseGroupId',group,()=>{});
   if(enabled.role==='教师端'){
    const own=new Set((root.experimentAssignments??[]).filter(a=>a.teacherId===enabled.id).map(a=>a.id));
    for(const r of root.experimentRuns??[])if(own.has(r.assignmentId))owners.add(r.studentId);
    if(mode==='roster'||mode==='experiments'){
     const eligible=new Set<string>();
     if(mode==='experiments')eligible.add(enabled.orgId);
     for(const cell of cells.values())if(cell.key.startsWith('dir-classes:'))eligible.add((directoryEntry(cell).row as Classroom).orgId);
     for(const id of eligible){
      await related('orgs','parentId',id,cell=>eligible.add(String(directoryEntry(cell).id)));
      await related('users','orgId',id,()=>{});
     }
     if(mode==='experiments')for(const id of eligible)await related('classes','orgId',id,()=>{});
    }
   }
  }
  const ids=Array.from(owners);
  for(let i=0;i<ids.length;i+=64)await Promise.all(ids.slice(i,i+64).map(async id=>{
   const u=await get('users',id) as User|undefined;
   if(u?.orgId)orgs.add(u.orgId);
   await get('personal',id);
  }));
  for(const id of orgs){
   const org=await get('orgs',id) as Org|undefined;
   if(org?.parentId)orgs.add(org.parentId);
  }
 }
 return directoryView(root,cells,{partial,mode,highest,large});
}

export function courseRanges(store:Store){
 const ranges:string[]=[];
 for(const lane of courseLists)for(const c of store[lane]??[]){
  const suffix=JSON.stringify([lane,c.id]);
  ranges.push('doc-course:'+suffix,'doc-material:'+suffix.slice(0,-1)+',');
 }
 return ranges;
}
