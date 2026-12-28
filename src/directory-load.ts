import type {ProductWindow} from './product-records.ts';
import type {DirectoryMode} from './directory-state.ts';
import {promisifyRequest} from 'idb-keyval';
import type {Classroom,Store,User,Org,Course} from './identity.ts';
import type {Cell} from './learning-database.ts';
import {classTeacherIds} from './class-teachers.ts';
import {directoryEntry,dirKey,directoryPage,maxDirectoryCourseId,type Lane} from './directory-index.ts';
import {directoryLanes,directoryView} from './directory-records.ts';
import {StoreConflict} from './history-storage.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {courseLists} from './resource-fields.ts';

export type DirectoryRequest={root:Store;actor:string|null;mode?:DirectoryMode;products?:ProductWindow};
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
 if(small){
  for(const cell of await promisifyRequest<Cell[]>(table.getAll(range,64)))cells.set(cell.key,cell);
 }
 const user=actor?await get('users',actor) as User|undefined:undefined;
 const enabled=user?.status==='启用'?user:undefined;
 const mode=enabled?request.mode??'':'';
 const partial=!small,sourceCourseTeachers=new Map<number,readonly string[]>(),legacyCourseNameUnique=new Set<string>();
 if(partial){
  const owners=new Set<string>(),orgs=new Set(['O00']);
  if(enabled)owners.add(enabled.id);
  const related=async(lane:Lane,by?:string,value?:string|number,visit?:(cell:Cell)=>void)=>{
   let after:IDBValidKey|undefined;
   do{
    const page:Awaited<ReturnType<typeof directoryPage>>=await directoryPage(table,space,lane,{by,value,after,limit:63});
    for(const cell of page.cells){cells.set(cell.key,cell);visit?.(cell)}
    after=page.after;
   }while(after);
  };
  if(mode==='orgs'&&enabled?.role!=='管理端')await related('orgs');
  if(enabled?.role==='管理端'){
   const principal={...root,users:[enabled]};
   const allow=(...pages:string[])=>pages.some(p=>canManageAdminPage(principal,enabled,p));
   const contacts=new Set<string>();
   // These readers do not need the general management directory. Each
   // retains its own prerequisites, never all lanes and all accounts.
   if(mode==='memory'&&allow('记忆治理')){
    await related('classes',undefined,undefined,c=>{
     for(const id of (directoryEntry(c).row as Classroom).studentIds)owners.add(id);
    });
    const [last]= (await directoryPage(table,space,'audits',{limit:1})).cells;
    if(last)cells.set(last.key,last);
   }
   if(mode==='appeals'&&allow('申诉管理'))for(const item of root.feedbackCases??[])owners.add(item.ownerId);
   if(mode==='support'&&allow('人工受理台')||mode==='backup'&&allow('备份与恢复')){
    if(mode==='support')await related('users','role','管理端');
    for(const ticket of root.supportTickets??[]){
     contacts.add(ticket.ownerId);
     if(ticket.handlerId)contacts.add(ticket.handlerId);
     if(mode==='support'&&ticket.courseId!==undefined)await get('courses',ticket.courseId);
    }
    if(mode==='backup')await related('courses');
   }
   if(mode==='audit'&&allow('运维概览','服务监控','任务与事件','调用与审计','日志与审计')||mode==='backup'&&allow('备份与恢复')){
    await related('audits',undefined,undefined,c=>contacts.add(String(directoryEntry(c).row.actorId)));
   }
   if(mode==='reset'&&allow('测试数据重置')){
    for(const lane of courseLists)await related(lane);
    await related('personal');
   }
   const ids=Array.from(contacts);
   for(let i=0;i<ids.length;i+=64)await Promise.all(ids.slice(i,i+64).map(id=>get('users',id)));
  }
  if(enabled&&mode!=='experiments'){
   for(const room of root.discussionRooms??[])if(room.ownerId===enabled.id||room.studentIds.includes(enabled.id)){
    owners.add(room.ownerId);
    for(const id of room.studentIds)owners.add(id);
   }
   for(const group of root.studentGroups??[])if(group.createdBy===enabled.id||group.studentIds.includes(enabled.id)){
    owners.add(group.createdBy);
    for(const id of group.studentIds)owners.add(id);
   }
  }
  const isolated=enabled?.role==='管理端'&&['finance','distribution','settlement','reviews'].includes(mode);
  if(!isolated&&mode!=='experiments')await related('personal','shared',1,cell=>owners.add(String(directoryEntry(cell).id)));
  if(mode!=='experiments')for(const work of root.communityWorks??[])if(!work.serverManaged)owners.add(work.ownerId);
  if(enabled&&enabled.role!=='管理端'){
   const teacher=enabled.role==='教师端',classes:Classroom[]=[];
   await related('classes',teacher?'teacherId':'studentId',enabled.id,cell=>classes.push(directoryEntry(cell).row as Classroom));
   for(const c of classes){
    orgs.add(c.orgId);
    for(const id of classTeacherIds(c))owners.add(id);
    // Experiment pages fetch the visible participants and payees in their
    // own transaction. The class ID list is sufficient for course access.
    if(mode!=='experiments'){
     if(teacher)for(const id of c.studentIds)owners.add(id);
     else for(let i=0;i<c.studentIds.length;i+=64)await Promise.all(c.studentIds.slice(i,i+64).map(id=>get('users',id)));
    }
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
   // Cross-class course supplements need the source course's current
   // instructors, not the source classroom's student roster or profile.
   if(enabled.role==='学生端'){
    const ownClasses=new Map([...cells.values()].filter(c=>c.key.startsWith('dir-classes:')).map(c=>{
     const cls=directoryEntry(c).row as Classroom;return [cls.id,cls] as const
    }));
    const courses=[...cells.values()].filter(c=>c.key.startsWith('dir-courses:')).map(c=>directoryEntry(c).row as Course);
    const ownCourses=courses.filter(c=>ownClasses.get(c.classId)?.studentIds.includes(enabled.id)&&c.courseGroupId&&!c.teachingCancellation);
    // Legacy entries identified only by courseName need the linked
    // teacher's full course-name disambiguation, not just this student's
    // mounted courses. Count matching live course names from authoritative
    // indexes without retaining another classroom or its roster.
    const linked=new Map<string,Course[]>();
    for(const c of ownCourses){
     const id=c.courseAvatar?.ownerId,cls=ownClasses.get(c.classId)!;
     if(id&&classTeacherIds(cls).includes(id)&&(!c.teacherIds||c.teacherIds.includes(id))){
      const rows=linked.get(id)??[];rows.push(c);linked.set(id,rows);
     }
    }
    for(const [teacher,targets] of linked){
     const byName=new Map(targets.map(c=>[c.name,new Set<number>()]));
     let classAfter:IDBValidKey|undefined;
     do{
      const page=await directoryPage(table,space,'classes',{by:'teacherId',value:teacher,after:classAfter,limit:63});
      for(const cell of page.cells){
       const cls=directoryEntry(cell).row as Classroom;
       for(const [name,matching] of byName){
        let courseAfter:IDBValidKey|undefined;
        do{
         const coursesPage=await directoryPage(table,space,'courses',{by:'name',value:JSON.stringify([cls.id,name.trim()]),after:courseAfter,limit:63});
         for(const c of coursesPage.cells){
          const row=directoryEntry(c).row as Course;
          if(row.name===name&&!row.teachingCancellation&&(!row.teacherIds||row.teacherIds.includes(teacher)))matching.add(row.id);
         }
         courseAfter=coursesPage.after;
        }while(courseAfter);
       }
      }
      classAfter=page.after;
     }while(classAfter);
     for(const target of targets)if(byName.get(target.name)?.size===1&&byName.get(target.name)?.has(target.id))
      legacyCourseNameUnique.add(JSON.stringify([teacher,target.id]));
    }
    const allowedGroups=new Map<string,Set<string>>();
    for(const c of ownCourses){
     const cls=ownClasses.get(c.classId)!,teachers=classTeacherIds(cls).filter(id=>!c.teacherIds||c.teacherIds.includes(id));
     const key=JSON.stringify([c.courseGroupId,cls.orgId]),ids=allowedGroups.get(key)??new Set<string>();
     teachers.forEach(id=>ids.add(id));allowedGroups.set(key,ids);
    }
    for(const c of courses){
     if(ownClasses.has(c.classId)||!c.courseGroupId||c.teachingCancellation)continue;
     const row=await promisifyRequest<Cell|undefined>(table.get([space,dirKey('classes',c.classId)]));
     if(!row)continue;
     const cls=directoryEntry(row).row as Classroom;
     const eligible=allowedGroups.get(JSON.stringify([c.courseGroupId,cls.orgId]));
     if(eligible)sourceCourseTeachers.set(c.id,classTeacherIds(cls).filter(id=>eligible.has(id)&&(!c.teacherIds||c.teacherIds.includes(id))));
    }
   }
   if(enabled.role==='教师端'){
    if(mode==='roster'){
     const eligible=new Set<string>();
     for(const cell of cells.values())if(cell.key.startsWith('dir-classes:'))eligible.add((directoryEntry(cell).row as Classroom).orgId);
     for(const id of eligible){
      await related('orgs','parentId',id,cell=>eligible.add(String(directoryEntry(cell).id)));
      await related('users','orgId',id,()=>{});
     }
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
 return directoryView(root,cells,{partial,mode,highest,sourceCourseTeachers,legacyCourseNameUnique,viewerId:actor});
}

export function courseRanges(store:Store){
 const ranges:string[]=[];
 for(const lane of courseLists)for(const c of store[lane]??[]){
  const suffix=JSON.stringify([lane,c.id]);
  ranges.push('doc-course:'+suffix,'doc-material:'+suffix.slice(0,-1)+',');
 }
 return ranges;
}
