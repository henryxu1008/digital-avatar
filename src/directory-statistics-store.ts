import {promisifyRequest} from 'idb-keyval';
import {StoreConflict,useTable} from './history-storage.ts';
import type {Cell} from './learning-database.ts';
import {directoryEntry} from './directory-index.ts';
import {classTeacherIds} from './class-teachers.ts';
import {practiceGroupKey,yearOf} from './practice-statistics-data.ts';
import type {Audit,Classroom,Course,User} from './identity.ts';

export type DirectoryTotals={
 users:number;enabled:number;students:number;teachers:number;admins:number;orgs:number;activeOrgs:number;
 classes:number;studentMemberships:number;teacherMemberships:number;unassigned:number;
 courses:number;courseGroups:number;
};
export type GroupSummary={key:string;year:string;name:string;courses:number;classes:number;firstClass?:string};
export type CourseMember={id:number;name:string;classId:string};
type State={
 sequence:number;totals:DirectoryTotals;roles:Map<string,number>;years:Map<string,number>;
 // A missing cursor means that all five lanes have been indexed.
 cursor?:string;
};
type Change={cell:Cell;old?:Cell};
export const statisticsRange=(prefix:IDBValidKey[])=>IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
export function emptyStatistics(sequence:number):State{
 return {sequence,roles:new Map(),years:new Map(),totals:{
  users:0,enabled:0,students:0,teachers:0,admins:0,orgs:0,activeOrgs:0,
  classes:0,studentMemberships:0,teacherMemberships:0,unassigned:0,courses:0,courseGroups:0,
 }};
}
function add(map:Map<string,number>,id:string,n:number){
 const count=(map.get(id)??0)+n;
 if(count)map.set(id,count);else map.delete(id);
}
export function countMember(state:State,user:User,n:number){
 const totals=state.totals;
 totals.users+=n;
 if(user.status==='启用')totals.enabled+=n;
 if(user.role==='学生端')totals.students+=n;
 if(user.role==='教师端')totals.teachers+=n;
 if(user.role==='管理端'){
  totals.admins+=n;
  const id=user.adminRoleId||(user.access==='完整管理'?'builtin-full':user.access==='受限管理'?'builtin-limited':'');
  if(id)add(state.roles,id,n);
 }
}
const lanes=['dir-audits:','dir-classes:','dir-courses:','dir-orgs:','dir-users:'];
export function storedStatistics(table:IDBObjectStore,space:string){
 return promisifyRequest<State|undefined>(table.get([space,12]));
}

// Every course, including one with no assignments, contributes one member.
// Group counters distinguish unique classes from duplicate course rows.
// Requests for a page are enqueued together, not one round trip per course.
async function apply(table:IDBObjectStore,space:string,state:State,changes:Change[]){
 const totals=state.totals;
 const groups=new Map<string,{year:string;delta:number;classes:Map<string,number>}>();
 function project(cell:Cell,n:1|-1){
  const {row,lane,rank}=directoryEntry(cell);
  if(lane==='users'||lane==='classes'){
   const nameKey=[space,12,'name',lane,String(row.id)];
   if(n>0)table.put(row.name,nameKey);else table.delete(nameKey);
  }
  if(lane==='users'){
   const user=row as User;
   countMember(state,user,n);
   const time=Date.parse(user.createdAt??'');
   for(const order of ['newest','oldest']){
    // Undated legacy accounts follow dated accounts in both directions.
    const sort=Number.isFinite(time)?order==='newest'?-time:time:Number.MAX_SAFE_INTEGER;
    const key=[space,12,'registered',order,sort,user.id];
    if(n>0)table.put(true,key);else table.delete(key);
   }
  }
  if(lane==='classes'){
   const c=row as Classroom,teachers=classTeacherIds(c);
   totals.classes+=n;
   totals.studentMemberships+=n*c.studentIds.length;
   totals.teacherMemberships+=n*teachers.length;
   if(!teachers.length)totals.unassigned+=n;
  }
  if(lane==='orgs'){
   totals.orgs+=n;
   if(row.status!=='停用')totals.activeOrgs+=n;
  }
  if(lane==='audits'){
   const audit=row as Audit;
   if(!audit.action.includes('管理员角色'))return;
   const key=[space,12,'role-audit',rank,audit.id];
   if(n>0)table.put(audit,key);else table.delete(key);
  }
  if(lane!=='courses')return;
  const course=row as Course,{id,name,classId}=course;
  const key=practiceGroupKey(course);
  let group=groups.get(key);
  if(!group){group={year:yearOf(course.academicYear),delta:0,classes:new Map()};groups.set(key,group)}
  group.delta+=n;
  totals.courses+=n;
  add(group.classes,classId,n);
  const member=[space,12,'member',key,rank,id],link=[space,12,'class',key,classId,id];
  const mapping=[space,12,'course',id];
  if(n>0){
   table.put({id,name,classId},member);
   table.put(true,link);
   table.put({key,year:group.year,classId},mapping);
  }else{table.delete(member);table.delete(link);table.delete(mapping)}
 }
 for(const {cell,old} of changes){
  if(!lanes.some(prefix=>cell.key.startsWith(prefix)))continue;
  if(old)project(old,-1);
  if(cell.value!==undefined)project(cell,1);
 }
 await Promise.all(Array.from(groups,async([key,{delta,classes,year}])=>{
  const target=[space,12,'group',year,key];
  const [before,first,counts]=await Promise.all([
   promisifyRequest<GroupSummary|undefined>(table.get(target)),
   promisifyRequest<CourseMember|undefined>(table.get(statisticsRange([space,12,'member',key]))),
   Promise.all(Array.from(classes,async([id,change])=>{
    const n=await promisifyRequest(table.count(statisticsRange([space,12,'class',key,id])));
    return Number(n>0)-Number(n-change>0);
   })),
  ]);
  const courses=(before?.courses??0)+delta;
  const distinct=counts.reduce((sum,value)=>sum+value,before?.classes??0);
  if(courses<0||distinct<0||distinct>courses||!!courses!==!!first)throw new StoreConflict();
  const difference=Number(!!first)-Number(!!before);
  totals.courseGroups+=difference;
  add(state.years,year,difference);
  if(first)table.put({key,name:first.name,year,courses,classes:distinct,firstClass:first.classId},target);
  else table.delete(target);
 }));
}
export async function seedStatistics(table:IDBObjectStore,space:string,state:State,cells:Cell[]){
 await apply(table,space,state,cells.map(cell=>({cell})));
 table.put(state,[space,12]);
}
export async function updateDirectoryStatistics(table:IDBObjectStore,space:string,changes:Change[],sequence:number){
 const state=await storedStatistics(table,space);
 if(!state||state.sequence!==sequence)return;
 // A writer changing an already processed entry during a legacy rebuild
 // updates its contribution now. Future entries are read at their new value.
 const visible=state.cursor===undefined?changes:changes.filter(c=>c.cell.key<=state.cursor!);
 await apply(table,space,state,visible);
 state.sequence++;
 table.put(state,[space,12]);
}

type Snapshot={space:string;sequence:number;check:()=>void};
export async function checkedStatistics(table:IDBObjectStore,ctx:Snapshot){
 const head=await promisifyRequest<{sequence:number;layout:number}|undefined>(table.get([ctx.space]));
 if(head?.sequence!==ctx.sequence||head.layout!==6)throw new StoreConflict();
 ctx.check();
 const current=await storedStatistics(table,ctx.space);
 return current?.sequence===head.sequence?current:undefined;
}
// Old v6 data and changes made by old clients may lack this projection.
// Commit one bounded page and its checkpoint together. Reopening continues
// from the last committed key. Never publish a partially rebuilt total.
async function checkpoint(ctx:Snapshot){
 return useTable('readwrite',async table=>{
  const done=promisifyRequest(table.transaction);
  void done.catch(()=>{});
  const {space}=ctx;
  try{
   let state=await checkedStatistics(table,ctx);
   if(!state){
    table.delete(statisticsRange([space,12]));
    state=emptyStatistics(ctx.sequence);
    state.cursor=lanes[0];
   }
   if(state.cursor!==undefined){
    const cursor=state.cursor;
    const lane=lanes.findIndex(p=>cursor.startsWith(p));
    if(lane<0)throw new StoreConflict();
    const cells=await promisifyRequest<Cell[]>(table.getAll(IDBKeyRange.bound([space,cursor],[space,lanes[lane]+'\uffff'],true,true),64));
    state.cursor=cells.length===64?cells.at(-1)!.key:lanes[lane+1];
    await seedStatistics(table,space,state,cells);
   }
   ctx.check();
   await done;
   return state.cursor===undefined;
  }catch(error){
   try{table.transaction.abort()}catch{/* already aborted */}
   await done.catch(()=>{});
   throw error;
  }
 });
}
export async function withStatistics<T>(ctx:Snapshot,read:(table:IDBObjectStore,state:State)=>Promise<T>|T){
 ctx.check();
 const load=()=>useTable('readonly',async table=>{
  const state=await checkedStatistics(table,ctx);
  if(!state||state.cursor!==undefined)return;
  const value=await read(table,state);
  ctx.check();
  return {value};
 });
 const first=await load();
 if(first)return first.value;
 while(!await checkpoint(ctx))ctx.check();
 const result=await load();
 if(!result)throw new StoreConflict();
 return result.value;
}
