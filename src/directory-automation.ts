import {guestRead,guestScan} from './visitor-store.ts';
import {commerceChanges} from './commerce-index.ts';
import {promisifyRequest} from 'idb-keyval';
import {useTable,StoreConflict} from './history-storage.ts';
import {directoryPage,directoryEntry,dirKey} from './directory-index.ts';
import {planCreditAutomation,type CreditAutomationRule,type AutomationSnapshot,type AutomationAward,campusDate} from './credit-automation-engine.ts';
import {applyAutomationAwards,runLocalAutomation,courseSchedule} from './credit-automation-store.ts';
import {activityKey,activityPartial} from './activity-records.ts';
import {readWallets,walletChanges} from './points-accounts.ts';
import {scanPoints,getAccount,withPoints,type PointsRead} from './points-query.ts';
import {pointKey,type WalletRow} from './points-projection.ts';
import {type Store,type User,type Classroom,type Course} from './identity.ts';
import type {Cell} from './learning-database.ts';

async function relations(ctx:PointsRead,lane:'classes'|'courses',by:string,value:string){
 const cells:Cell[]=[];
 let after:IDBValidKey|undefined;
 do{
  ctx.check();
  const page:Awaited<ReturnType<typeof directoryPage>>=await directoryPage(ctx.table,ctx.space,lane,{by,value,after,limit:63});
  cells.push(...page.cells);
  after=page.after;
 }while(after);
 return cells;
}
function userRow(w:WalletRow){
 return {id:w.id,name:w.name,role:w.role,createdAt:w.createdAt,status:w.enabled?'启用':'停用'};
}
async function teachingScope(ctx:PointsRead,input:AutomationSnapshot,rule:CreditAutomationRule){
 const teachers=input.users[0]?.role==='教师端';
 const classrooms=new Map<string,AutomationSnapshot['classes'][number]>();
 await Promise.all(input.users.map(async u=>{
  for(const cell of await relations(ctx,'classes',teachers?'teacherId':'studentId',u.id)){
   const {id,teacherId,teacherIds,studentIds}=directoryEntry(cell).row as Classroom;
   classrooms.set(id,{id,teacherId,teacherIds,studentIds});
  }
 }));
 input.classes=Array.from(classrooms.values());
 for(const cl of input.classes){
  for(const cell of await relations(ctx,'courses','classId',cl.id))input.courses.push(courseSchedule(directoryEntry(cell).row as Course));
 }
 if(!teachers||!rule.teacherStudent)return;
 const students=[...new Set(input.classes.flatMap(c=>c.studentIds))];
 for(let i=0;i<students.length;i+=64)await Promise.all(students.slice(i,i+64).map(async id=>{
  const student=await getAccount(ctx,id);
  if(student?.enabled&&student.role==='学生端')input.users.push(userRow(student));
 }));
}
export async function unissued(ctx:PointsRead,awards:AutomationAward[]){
 const result:AutomationAward[]=[];
 for(let i=0;i<awards.length;i+=64){
  ctx.check();
  const rows=awards.slice(i,i+64);
  const known=await Promise.all(rows.map(a=>promisifyRequest(ctx.table.getKey([ctx.space,activityKey('creditAutomationAwards',a.id)]))));
  result.push(...rows.filter((_,i)=>!known[i]));
 }
 return result;
}

// The preview and the scheduler use the same rule engine. Only projected
// active accounts and their applicable teaching relationships enter a page.
// Historical receipts are existence checks, never loaded into the planner.
type Resume={space:string;sequence:number;version:string;day:string;role:string;after?:IDBValidKey;visitor:number;receipt:string};
let resume:Resume|undefined;
async function indexedPlan(ctx:PointsRead,store:Store,rule:CreditAutomationRule,preview?:{query:string;role:string;page:number}){
 const empty:AutomationSnapshot={users:[],classes:[],courses:[],visitors:[]},now=new Date();
 const plan=planCreditAutomation(empty,rule,[],now);
 const result={...plan,names:new Map<string,string>(),accounts:0,count:0,matched:0};
 const day=campusDate(now);
 // Resume only after the expected transaction and its receipt committed.
 // A concurrent edit, rule change, midnight or restart rechecks from the start.
 let cursor:Resume|undefined;
 if(!preview&&resume?.space===ctx.space&&resume.sequence===ctx.sequence&&resume.version===rule.version&&resume.day===day){
  const prior=resume;
  if(await promisifyRequest(ctx.table.getKey([ctx.space,activityKey('creditAutomationAwards',prior.receipt)])))cursor=prior;
 }
 function remember(role:string,after?:IDBValidKey,visitor=0){
  resume={space:ctx.space,sequence:ctx.sequence+1,version:rule.version,day,role,after,visitor,receipt:result.awards.at(-1)!.id};
 }
 if(plan.issues.length||campusDate(now)<rule.effectiveDate)return result;
 async function process(input:AutomationSnapshot,role:string){
  const chunk=planCreditAutomation(input,rule,[],now);
  if(chunk.issues.length){result.issues.push(...chunk.issues);return false}
  const names=new Map([...input.users,...input.visitors].map(u=>[u.id,u.name]));
  const awards=await unissued(ctx,chunk.awards.filter(a=>a.role===role));
  result.accounts+=new Set(awards.map(a=>a.accountId)).size;
  for(const a of awards){
   const name=names.get(a.accountId)??a.accountId;
   result.count++;result.total+=Math.round(a.amount*10000);
   if(!preview){result.awards.push(a);continue}
   if(preview.role&&role!==preview.role)continue;
   if(preview.query&&![name,a.accountId,...a.lines.map(l=>l.label)].join(' ').toLowerCase().includes(preview.query.trim().toLowerCase()))continue;
   if(Math.floor(result.matched++/10)!==preview.page)continue;
   result.names.set(role+':'+a.accountId,name);
   result.awards.push(a);
  }
  if(!preview&&result.count>=256)return false;
 }
 for(const role of ['教师端','学生端'] as const){
  if(cursor?.role==='访客端'||cursor?.role==='学生端'&&role==='教师端')continue;
  const teaching=role==='教师端'?(rule.teacherClass||rule.teacherCourse||rule.teacherStudent):rule.studentCourse;
  if(!teaching&&!rule.registration[role]&&!rule.monthly[role])continue;
  const prefix=pointKey(ctx.space,'active',role);
  await scanPoints<string>(ctx,prefix,0,async ids=>{
   const rows=await Promise.all(ids.map(id=>getAccount(ctx,id)));
   const input:AutomationSnapshot={...empty,users:rows.map(w=>{if(!w)throw new StoreConflict();return userRow(w)})};
   if(teaching)await teachingScope(ctx,input,rule);
   const stop=await process(input,role);
   if(stop===false&&!result.issues.length){
    const last=rows.at(-1)!;
    remember(role,[...prefix,last.rank,last.id]);
   }
   return stop;
  },64,cursor?.role===role?cursor.after:undefined);
  if(result.issues.length||(!preview&&result.count>=256))break;
 }
 if((rule.registration.访客端||rule.monthly.访客端)&&(preview||result.count<256)){
  let offset=cursor?.visitor??0;
  await guestScan(ctx.table,ctx.space,offset,true,async visitors=>{
   ctx.check();
   offset+=visitors.length;
   if(await process({...empty,visitors},'访客端')===false){
    if(!result.issues.length)remember('访客端',undefined,offset);
    return false;
   }
  });
 }
 if(!Number.isSafeInteger(result.total))result.issues.push('本次发放总额超出安全范围，请调整费率或缩小范围。');
 result.total/=10000;
 return result;
}
export function previewAutomation(store:Store,rule:CreditAutomationRule,query:string,role:string,page:number,signal:AbortSignal){
 return withPoints(store,'额度与兑换码',ctx=>indexedPlan(ctx,store,rule,{query,role,page}),signal);
}
export async function automationTurn(store:Store,space:string,sequence:number){
 const rule=store.creditAutomationRule,actorId=store.creditAutomationActorId;
 if(!rule?.enabled||!actorId||store.creditAutomationRemote?.enabled||campusDate(new Date())<rule.effectiveDate)return;
 if(!activityPartial(store,'creditAutomationAwards')){
  const actor=store.users.find(u=>u.id===actorId);
  if(!actor)return;
  const next=runLocalAutomation(store,actor);
  if(next!==store)return {next,extra:new Map<string,Cell>(),changes:[]};
  return;
 }
 return useTable('readonly',async table=>{
  const head=await promisifyRequest<{sequence:number}>(table.get([space]));
  if(head?.sequence!==sequence)throw new StoreConflict();
  const admin=await promisifyRequest<Cell|undefined>(table.get([space,dirKey('users',actorId)]));
  if(!admin)return;
  const actor=directoryEntry(admin).row as User;
  const plan=await indexedPlan({table,space,sequence,check(){}},store,rule);
  if(plan.issues.length||!plan.awards.length)return;
  const ids=plan.awards.filter(a=>a.role!=='访客端'&&!Object.hasOwn(store.personal,a.accountId)).map(a=>a.accountId);
  const {view,cells:extra}=await readWallets(table,space,{...store,users:[actor],personal:{}},ids);
  const visibleGuests=new Set(store.visitorAccounts?.map(v=>v.id));
  const guests=[...new Set(plan.awards.filter(a=>a.role==='访客端'&&!visibleGuests.has(a.accountId)).map(a=>a.accountId))];
  const offscreen=await guestRead(table,space,store,guests);
  const applied=applyAutomationAwards({...store,users:[...view.users,...store.users],personal:{...view.personal,...store.personal},
   visitorAccounts:[...store.visitorAccounts??[],...offscreen.view.visitorAccounts??[]]},actor,plan.awards);
  const updated=Object.fromEntries(ids.map(id=>[id,applied.personal[id]]));
  const changes=walletChanges(view,{...view,personal:updated},extra);
  const visible=Object.fromEntries(Object.keys(store.personal).map(id=>[id,applied.personal[id]]));
  if(guests.length){
   for(const [key,cell] of offscreen.cells)if(key.startsWith('commerce-visitor:'))extra.set(key,cell);
   const hidden={...offscreen.view,visitorAccounts:applied.visitorAccounts?.filter(v=>!visibleGuests.has(v.id))};
   changes.push(...commerceChanges(offscreen.view,hidden,extra));
  }
  const next={...applied,users:store.users,personal:visible,
   visitorAccounts:store.visitorAccounts&&applied.visitorAccounts?.filter(v=>visibleGuests.has(v.id))};
  for(const key of extra.keys())if(key.startsWith('dir-users:'))extra.delete(key);
  return {next,extra,changes,more:plan.count>=256};
 });
}
