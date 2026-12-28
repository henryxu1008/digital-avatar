import {activityLanes} from './activity-records.ts';
import {courseFields,courseLists,privateFields} from './resource-fields.ts';
import type {Ledger,Personal,Store} from './identity.ts';

export type Change={key:string;value?:unknown;history?:import('./history-storage.ts').HistoryChange};
type Row={id:string;studyProgress?:unknown};
type List='tasks'|'artifacts'|'usage';
const itemKind={tasks:'task',artifacts:'artifact',usage:'token'};
// Tuple keys keep user-provided IDs separate even when they contain separators.
const key=(kind:string,...ids:(string|number)[])=>kind+':'+JSON.stringify(ids);
const invalid=():never=>{throw Error('学习记录缺失或格式错误，请检查浏览器数据。')};
const object=(value:unknown):value is object=>!!value&&typeof value==='object'&&!Array.isArray(value);

export function project(store:Store):object{
 const {tokenUsage,personal,...base}=store;
 return {...base,personal:Object.fromEntries(Object.entries(personal).map(([uid,entry])=>{
  const {points,ledger,studioTasks,learningArtifacts,...profile}=entry;
  return [uid,profile];
 }))};
}

// Store transitions are immutable. A changed wallet need not inspect any
// artifacts, and advancing a task need not visit a single ledger entry.
function differs(a:object,b:object,omit:ReadonlySet<string>){
 if(a===b)return false;
 for(const field of Object.keys(a)){
  if(!omit.has(field)&&(!Object.hasOwn(b,field)||Reflect.get(a,field)!==Reflect.get(b,field)))return true;
 }
 return Object.keys(b).some(field=>!omit.has(field)&&!Object.hasOwn(a,field));
}
const rootFields=new Set([...courseLists,'officialKnowledge','courseMaterialArchive','personal','tokenUsage','quizAttempts','marketConversations','mediaUsage','serviceUsage','visitorAccounts']);
const accountFields=new Set([...privateFields,'points','ledger','studioTasks','learningArtifacts','generalChats','courseChats','agentChats','courseSummaryTasks','favoriteConversations']);
const visitorFields=new Set(['points','ledger']);
const progressField=new Set(['studyProgress']);

const sharedFields=new Set([...rootFields,...activityLanes,'users','orgs','classes','audits']);
export function coldChanged(a:Store,b:Store,directory=false):boolean{
 if(differs(a,b,directory?sharedFields:rootFields))return true;
 if(!directory&&a.visitorAccounts!==b.visitorAccounts&&(a.visitorAccounts?.length!==b.visitorAccounts?.length||
    a.visitorAccounts?.some((v,i)=>differs(v,b.visitorAccounts![i],visitorFields))))return true;
 if(directory)return false;
 for(const field of courseLists){
  const left=a[field],right=b[field];
  if(left!==right&&(left?.length!==right?.length||left?.some((c,i)=>differs(c,right![i],new Set(courseFields)))))return true;
 }
 if(a.personal===b.personal)return false;
 const accounts=Object.keys(a.personal);
 return accounts.length!==Object.keys(b.personal).length||accounts.some(uid=>
  !Object.hasOwn(b.personal,uid)||differs(a.personal[uid],b.personal[uid],accountFields));
}

function order(rows:Row[]|undefined){
 if(rows===undefined)return null;
 if(!Array.isArray(rows))return invalid();
 const ids=rows.map(row=>row?.id);
 if(!validIds(ids))return invalid();
 return ids;
}
function validIds(ids:unknown):ids is string[]{
 if(!Array.isArray(ids))return false;
 const unique=new Set<string>();
 for(const id of ids){
  if(typeof id!=='string'||!id||unique.has(id))return false;
  unique.add(id);
 }
 return true;
}

function listChanges(out:Change[],kind:List,scope:string[],before:Row[]|undefined,after:Row[]|undefined,
                     created=false,removed=false){
 if(!created&&!removed&&before===after)return;
 function write(row:Row,old?:Row){
  if(row===old)return;
  if(kind!=='artifacts'){
   out.push({key:key(itemKind[kind],...scope,row.id),value:row});
   return;
  }
  if(!old||differs(old,row,progressField)){
   const {studyProgress,...body}=row;
   out.push({key:key('artifact',...scope,row.id),value:body});
  }
  // A null anchor distinguishes "not yet studied" from a lost progress row.
  if(!old||old.studyProgress!==row.studyProgress){
   out.push({key:key('progress',...scope,row.id),value:row.studyProgress??null});
  }
 }
 // Updating an existing task or quiz answer does not change the order.
 // Visit the changed rows without constructing maps of the entire history.
 if(before&&after&&before.length===after.length&&before.every((row,i)=>row.id===after[i].id)){
  after.forEach((row,i)=>write(row,before[i]));
  return;
 }
 out.push({key:key(kind,...scope),value:removed?undefined:order(after)});
 const previous=new Map(before?.map(row=>[row.id,row]));
 for(const row of after||[]){
  write(row,previous.get(row.id));
  previous.delete(row.id);
 }
 for(const id of previous.keys()){
  out.push({key:key(itemKind[kind],...scope,id)});
  if(kind==='artifacts')out.push({key:key('progress',...scope,id)});
 }
}

// Legacy ledgers can contain several grants with the same timestamp. Number
// their occurrences from the oldest end so prepending one leaves all old keys intact.
function ledgerKeys(uid:string,ids:number[],count=ids.length){
 const seen=new Map<number,number>(),keys=new Array<string>(count);
 for(let i=ids.length-1;i>=0;i--){
  const id=ids[i],n=seen.get(id)??0;
  if(!Number.isFinite(id))invalid();
  if(i<count)keys[i]=key('ledger',uid,id,n);
  seen.set(id,n+1);
 }
 return keys;
}
function walletChanges(out:Change[],uid:string,before?:Personal,after?:Personal,indexed=false){
 if(after&&(!Number.isFinite(after.points)||!Array.isArray(after.ledger)))invalid();
 if(before?.points!==after?.points)out.push({key:key('wallet',uid),value:after?.points});
 if(indexed||before?.ledger===after?.ledger)return;
 const prev=before?.ledger.map(l=>l.id)??[],next=after?.ledger.map(l=>l.id)??[];
 if(!before||!after||prev.length!==next.length||prev.some((id,i)=>id!==next[i]))out.push({key:key('ledgers',uid),value:after?next:undefined});
 const added=next.length-prev.length;
 if(before&&after&&added>=0&&before.ledger.every((row,i)=>row===after.ledger[i+added])){
  // Debits normally prepend to an immutable ledger. Avoid encoding a key
  // or allocating a record for any of the existing transactions.
  ledgerKeys(uid,next,added).forEach((k,i)=>out.push({key:k,value:after.ledger[i]}));
  return;
 }
 const previous=new Map(ledgerKeys(uid,prev).map((k,i)=>[k,before!.ledger[i]]));
 ledgerKeys(uid,next).forEach((k,i)=>{
  const entry=after!.ledger[i];
  if(previous.get(k)!==entry)out.push({key:k,value:entry});
  previous.delete(k);
 });
 for(const k of previous.keys())out.push({key:k});
}

export function changes(previous:Store|null,next:Store,indexed=false):Change[]{
 const out:Change[]=[];
 if(!indexed)listChanges(out,'usage',[],previous?.tokenUsage,next.tokenUsage,!previous);
 if(previous?.personal===next.personal)return out;
 const prior=previous?.personal??{};
 for(const uid of new Set([...Object.keys(prior),...Object.keys(next.personal)])){
  const a=Object.hasOwn(prior,uid)?prior[uid]:undefined;
  const b=Object.hasOwn(next.personal,uid)?next.personal[uid]:undefined;
  if(a===b)continue;
  walletChanges(out,uid,a,b,indexed);
  listChanges(out,'tasks',[uid],a?.studioTasks,b?.studioTasks,!a,!b);
  listChanges(out,'artifacts',[uid],a?.learningArtifacts,b?.learningArtifacts,!a,!b);
 }
 return out;
}

export function assemble(cold:object,records:Pick<ReadonlyMap<string,unknown>,'get'>,ledgerFor?:(owner:string)=>Ledger[]):Store{
 const base=cold as Store;
 if(!object(base.personal))return invalid();
 function list<T extends Row>(kind:List,...scope:string[]):T[]|undefined{
  const ids=records.get(key(kind,...scope));
  if(ids===null)return;
  if(!validIds(ids))return invalid();
  return ids.map(id=>{
   const row=records.get(key(itemKind[kind],...scope,id)) as T;
   if(!object(row)||row.id!==id)return invalid();
   if(kind!=='artifacts')return row;
   const progress=records.get(key('progress',...scope,id));
   if(Object.hasOwn(row,'studyProgress')||progress!==null&&!object(progress))return invalid();
   return progress===null?row:{...row,studyProgress:progress};
  });
 }
 const personal=Object.fromEntries(Object.entries(base.personal).map(([uid,profile])=>{
  const points=records.get(key('wallet',uid)),ids=ledgerFor?[]:records.get(key('ledgers',uid));
  if(!object(profile)||typeof points!=='number'||!Number.isFinite(points)||!Array.isArray(ids))return invalid();
  const ledger=ledgerFor?ledgerFor(uid):ledgerKeys(uid,ids).map((k,i)=>{
   const entry=records.get(k) as Ledger;
   if(!object(entry)||entry.id!==ids[i])return invalid();
   return entry;
  });
  const account:Personal={...profile,points,ledger};
  const tasks=list<NonNullable<Personal['studioTasks']>[number]>('tasks',uid);
  const artifacts=list<NonNullable<Personal['learningArtifacts']>[number]>('artifacts',uid);
  if(tasks)account.studioTasks=tasks;
  if(artifacts)account.learningArtifacts=artifacts;
  return [uid,account];
 }));
 const store={...base,personal};
 const usage=ledgerFor?undefined:list<NonNullable<Store['tokenUsage']>[number]>('usage');
 if(usage)store.tokenUsage=usage;
 return store;
}

// Both writers must preserve every original ID in order. Interleave only
// disjoint insertions, keeping the latest writer first within each gap.
export function mergeOrder(key:string,before:unknown,after:unknown,current:unknown):unknown|undefined{
 if(key!=='usage:[]'&&!key.startsWith('tasks:')&&!key.startsWith('artifacts:'))return;
 const base=before===null?[]:before;
 if(!validIds(base)||!validIds(after)||!validIds(current)||after.length<=base.length||current.length<=base.length)return;
 const anchors=new Set(base),inserted=new Set<string>(),result:string[]=[];
 const lists=[after,current],offsets=[0,0];
 for(let i=0;i<=base.length;i++){
  for(const [side,ids] of lists.entries()){
   let j=offsets[side];
   while(j<ids.length&&!anchors.has(ids[j])){
    const id=ids[j++];
    if(inserted.has(id))return;
    inserted.add(id);
    result.push(id);
   }
   if(ids[j]!==base[i])return;
   offsets[side]=j+1;
  }
  if(i<base.length)result.push(base[i]);
 }
 return result;
}
