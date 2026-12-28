import {guestEntry} from './visitor-store.ts';
import {productEntry} from './product-index.ts';
import {activityLanes,activityRow,shapeKey} from './activity-records.ts';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {promisifyRequest} from 'idb-keyval';
import {decodeStoredData,STORE_KEY,type Store} from './identity.ts';
import {archiveSnapshot,commitArchive,portableProject,replaceProject,replacementBaseline,storedBackup,validStoredData} from './local-persistence.ts';
import {entryKey,indexHistoryEntry,learningDB,StoreConflict,useTable,type Entry} from './history-storage.ts';
import {seedResources,reviewLibraries,type Cell} from './learning-database.ts';
import {directoryLanes,directoryRoot,seedDirectory} from './directory-records.ts';
import {directoryEntry,indexDirectory} from './directory-index.ts';
import {emptyStatistics,seedStatistics,storedStatistics} from './directory-statistics-store.ts';
import {resourceRoot,privateFields,courseFields,courseLists} from './resource-records.ts';
import {resourceId} from './resource-body.ts';
import {resourceAsset,linkAsset} from './resource-assets.ts';
import {exportCourseFile,importCourseFile} from './course-file-archive.ts';
import {checkStoredCourseFiles,finishRestoredCourseFiles,pinStoredCourseFile} from './course-file-store.ts';
import type {MaterialAsset} from './course-file-meta.ts';
import {indexDocument} from './search-records.ts';
import {reference} from './learning-summary.ts';
import {randomId} from './random-id.ts';
import {formatMessage} from './i18n.ts';
import {readChatAttachment,addArchivedChatFile,finishArchivedChatFiles,attachmentIssue,type ChatAttachment} from './chat-attachments.tsx';
import {checkSkillAsset,exportSkillAssetBackup,readBackupSkillAsset,restoreBackupSkillAsset,restoreSkillAssetBackup,skillAssetKeys} from './skill-asset-storage.ts';

// Valid JSON with one record per line. Only authoritative records and durable
// batch reservations travel. Lookup and search indexes are rebuilt locally.
const header='{"format":"digital-avatar-v4","records":[\n';
const encoder=new TextEncoder(),maxLine=128*1024*1024;
const counters:Record<Entry['kind'],string>={
 ledger:'bank',token:'tokens',quiz:'quizzes',studio:'progress',media:'commerce-media',service:'commerce-service',visitor:'commerce-visitor'
};
const counted=new Set(Object.values(counters));
const ownerKeys=new Set([...counted,'wallet','references','catalog','tasks','artifacts','chat-refs']);
const itemKeys=new Set(['task','artifact','progress','chat-general','chat-market','chat-favorites']);
const orderedKeys=new Set(['chat-agent','chat-course','chat-source','chat-summary']);
type Snapshot=Awaited<ReturnType<typeof archiveSnapshot>>;
type Head={layout:4|5|6;sequence:number;last:string};
function supportedLayout(value:unknown):value is Head['layout']{
 return value===4||value===5||value===6;
}
type Row=[IDBValidKey[],unknown];
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0;
const invalidArchive=()=>Error('备份格式无效，未恢复。');
function ensure(valid:unknown):asserts valid{
 if(!valid)throw invalidArchive();
}
function parse(line:string){
 try{return JSON.parse(line)}
 catch{throw invalidArchive()}
}
function root(raw:unknown){
 ensure(id(raw));
 const data=parse(raw),p=data?.__learning;
 ensure((supportedLayout(p?.version)||p?.version===7||p?.version===8)&&id(p.space)&&Object.keys(p).length===2&&!Object.hasOwn(data,'__skillAssets'));
 ensure([data.works,data.models,data.notices].every(Array.isArray));
 if(p.version===8)ensure(!Object.hasOwn(data,'visitorAccounts'));
 if(p.version>=7)for(const lane of activityLanes)ensure(!Object.hasOwn(data,lane));
 if(p.version>=6){
  for(const k of directoryLanes)ensure(!Object.hasOwn(data,k));
 }else ensure([data.users,data.orgs,data.classes,data.courses,data.audits].every(Array.isArray)&&object(data.personal));
 // A second copy of a hot collection in the shared root can override the
 // reconstructed projection or expose another account's records at login.
 for(const key of ['tokenUsage','quizAttempts','mediaUsage','serviceUsage','marketConversations'])ensure(!Object.hasOwn(data,key));
 for(const p of Object.values(data.personal??{})){
  ensure(object(p)&&Array.isArray(p.avatars));
  for(const key of ['points','ledger','studioTasks','learningArtifacts','generalChats','courseChats','agentChats','courseSummaryTasks','favoriteConversations'])ensure(!Object.hasOwn(p,key));
 }
 if(p.version>=5){
  for(const k of ['officialKnowledge','courseMaterialArchive'])ensure(!Object.hasOwn(data,k));
  for(const profile of Object.values(data.personal??{}))for(const k of privateFields)ensure(object(profile)&&!Object.hasOwn(profile,k));
  for(const lane of courseLists)for(const c of data[lane]??[])for(const k of courseFields)ensure(object(c)&&!Object.hasOwn(c,k));
 }
 for(const v of data.visitorAccounts??[])ensure(object(v)&&!Object.hasOwn(v,'points')&&!Object.hasOwn(v,'ledger'));
 return data;
}
function tuple(k:string){
 const offset=k.indexOf(':'),kind=k.slice(0,offset),ids=parse(k.slice(offset+1));
 ensure(Array.isArray(ids)&&k===kind+':'+JSON.stringify(ids));
 if(kind.startsWith('doc-')){
  if(kind==='doc-policy')ensure(ids.length===0);
  else if(kind==='doc-course'||kind==='doc-material'){
   ensure(courseLists.includes(ids[0])&&Number.isSafeInteger(ids[1]));
   ensure(kind==='doc-course'?ids.length===2:ids.length===3&&id(ids[2]));
  }else if(kind==='doc-archive'||kind==='doc-settings'||kind==='doc-refs')ensure(ids.length===1&&id(ids[0]));
  else if(kind==='doc-base'||kind==='doc-library')ensure(ids.length===2&&ids.every(id));
  else ensure(resourceId(k));
 }else if(kind==='presence'||kind==='commerce-presence')ensure(ids.length===0);
 else if(kind==='chat-empty')ensure(ids.length===2&&typeof ids[0]==='string'&&(ids[1]==='market'||ids[1]==='general'));
 else if(itemKeys.has(kind))ensure(ids.length===2&&ids.every(id));
 else if(orderedKeys.has(kind)){
  ensure(id(ids[0])&&Number.isSafeInteger(ids.at(-1))&&ids.at(-1)>=0);
  ensure(kind==='chat-agent'?ids.length===3&&typeof ids[1]==='string':ids.length===2);
 }else if(kind!=='chat-body')ensure(ownerKeys.has(kind)&&ids.length===1&&id(ids[0]));
 return {kind,ids};
}
function headOf(value:unknown):Head{
 ensure(object(value)&&supportedLayout(value.layout)&&typeof value.sequence==='number'&&Number.isSafeInteger(value.sequence)&&value.sequence>=0&&typeof value.last==='string');
 return {sequence:value.sequence,last:value.last,layout:value.layout};
}

async function checkRevision(table:IDBObjectStore,{space,sequence,raw}:Snapshot){
 const value=await promisifyRequest<Head>(table.get([space]));
 if(value?.sequence!==sequence||localStorage.getItem(STORE_KEY)!==raw)throw new StoreConflict();
 return headOf(value);
}
async function* scan(snapshot:Snapshot){
 const {space}=snapshot;
 // Never cross from history into potentially large bodies in the same batch.
 const groups:[IDBValidKey[],IDBValidKey[],number][]=[
  [[space],[space,1],4],[[space,1],[space,2],64],
  [[space,2,'batch'],[space,2,'batch',[]],64],[[space,''],[space,[]],16]
 ];
 for(const [lower,upper,limit] of groups){
  let after=lower;
  for(;;){
   const range=IDBKeyRange.bound(after,upper,true,true);
   const [keys,values]=await useTable('readonly',async table=>Promise.all([
    promisifyRequest(table.getAllKeys(range,limit)),promisifyRequest(table.getAll(range,limit)),checkRevision(table,snapshot)
   ]));
   if(!keys.length)break;
   ensure(keys.length===values.length);
   yield keys.map((key,i):Row=>[key as IDBValidKey[],values[i]]);
   if(keys.length<limit)break;
   after=keys.at(-1) as IDBValidKey[];
  }
 }
}

// Ordered catalog and body ranges have the same relative key order. Comparing
// these two small streaming digests detects missing bodies and stale tags
// across arbitrary batch boundaries, without holding an ID set in memory.
function verifier(space:string,head:Head,expectedDirectoryRows:unknown,version:number,expectedActivities:unknown,expectedEntities:unknown){
 const active=version>=7;
 let entities=0;
 const guests=sha256.create(),balances=sha256.create();
 ensure(version===8?Number.isSafeInteger(expectedEntities):expectedEntities===undefined);
 ensure(active?Number.isSafeInteger(expectedActivities):expectedActivities===undefined);
 let activities=0,shape=false;
 if(head.layout===6)ensure(typeof expectedDirectoryRows==='number'&&Number.isSafeInteger(expectedDirectoryRows)&&expectedDirectoryRows>=0);
 else ensure(expectedDirectoryRows===undefined);
 let directoryRows=0;
 // Directory cells and their material/wallet anchors sort by the same
 // tuple, even for an unmounted course or profile. Match both streams
 // without accumulating a set of every course and member in memory.
 const courses=sha256.create(),materials=sha256.create(),profiles=sha256.create(),wallets=sha256.create();
 const bodies=sha256.create(),refs=sha256.create(),assets=new Set<string>();
 const totals=new Map<string,number>();
 const chats={general:{body:sha256.create(),header:sha256.create()},market:{body:sha256.create(),header:sha256.create()}};
 let thread:{name:string;kind:keyof typeof chats;max:number;count:number}|undefined;
 function endThread(){
  if(!thread)return;
  ensure(thread.max+1===thread.count);
  chats[thread.kind].body.update(encoder.encode(JSON.stringify([thread.name,thread.count])));
 }
 let last:IDBValidKey[]=[space];
 function row(key:IDBValidKey[],value:unknown,target=space){
  ensure(Array.isArray(key)&&key[0]===space&&indexedDB.cmp(last,key)<0);
  last=key;
  if(key[1]===2){
   ensure(key.length===4&&key[2]==='batch'&&id(key[3])&&value===true);
   return;
  }
  ensure(object(value));
  if(key[1]===1){
   const e=value as unknown as Entry,d=value.data;
   ensure(id(e.owner)&&object(d)&&id(e.kind)&&Object.hasOwn(counters,e.kind));
   ensure(Number.isSafeInteger(e.sequence)&&e.sequence>=0&&e.sequence<=head.sequence&&Number.isSafeInteger(e.position)&&e.position>=0&&Number.isFinite(e.time));
   ensure(e.kind==='ledger'?Number.isFinite(d.id):id(e.kind==='visitor'?d.orderId:d.id));
   if(e.kind==='token'||e.kind==='media')ensure(d.userId===e.owner);
   if(e.kind==='quiz')ensure(d.studentId===e.owner);
   if(e.kind==='service')ensure(d.buyerId===e.owner);
   if(e.kind==='studio')ensure(id(e.artifact));
   ensure(indexedDB.cmp(entryKey(space,e),key)===0);
   const k=counters[e.kind]+':'+JSON.stringify([e.owner]);
   totals.set(k,(totals.get(k)??0)+1);
   return;
  }
  const body=key[1]===0,k=body?key[2]:key[1];
  ensure(key.length===(body?3:2)&&id(k)&&value.key===k&&id(value.tag)&&value.value!==undefined);
  if(/^(prod:|guest:|roster-member:)/.test(k)){
   ensure(version===8&&!body);
   const cell=value as unknown as Cell;
   try{
    if(k.startsWith('prod:'))productEntry(cell);
    if(k.startsWith('guest:'))guests.update(encoder.encode(JSON.stringify([guestEntry(cell).row.id])));
   }catch{throw invalidArchive()}
   entities++;
   return;
  }
  if(k===shapeKey){
   ensure(active&&!body&&!shape&&Array.isArray(value.value)&&value.value.every(lane=>activityLanes.includes(lane)));
   shape=true;
   return;
  }
  if(k.startsWith('act-')){
   ensure(active&&!body);
   try{activityRow(value as unknown as Cell)}catch{throw invalidArchive()}
   activities++;
   return;
  }
  if(k.startsWith('dir-')){
   ensure(!body&&head.layout===6);
   let entry:ReturnType<typeof directoryEntry>;
   try{entry=directoryEntry(value as unknown as Cell)}
   catch{throw invalidArchive()}
   if(version===8&&entry.lane==='personal')ensure(!Object.hasOwn(entry.row,'trainingProducts'));
   if(entry.lane==='personal')profiles.update(encoder.encode(JSON.stringify([entry.id])));
   if(courseLists.some(lane=>lane===entry.lane))courses.update(encoder.encode(JSON.stringify([entry.lane,entry.id])));
   directoryRows++;
   return;
  }
  const {kind,ids}=tuple(k);
  if(head.layout===6){
   if(version===8&&kind==='commerce-visitor')balances.update(encoder.encode(JSON.stringify(ids)));
   if(kind==='wallet')wallets.update(encoder.encode(JSON.stringify(ids)));
   if(kind==='doc-course')materials.update(encoder.encode(JSON.stringify(ids)));
  }
  const data=value.value,ref=reference(data);
  if(kind==='progress'){
   const key='progress:'+JSON.stringify([ids[0]]);
   if(object(data)&&object(data.__studioStats)){
    const n=(totals.get(key)??0)-Number(data.__studioStats.count);
    ensure(Number.isSafeInteger(n)&&n>=0);
    if(n)totals.set(key,n);else totals.delete(key);
   }
  }else if(counted.has(kind)){
   ensure(object(data)&&data.count===(totals.get(k)??0));
   totals.delete(k);
  }
  if(kind==='wallet')ensure(Number.isFinite(data));
  if(kind==='chat-favorites')ensure(ids[1]==='list'&&Array.isArray(data)&&data.every(id));
  if(kind==='tasks'||kind==='artifacts')ensure(data===null||Array.isArray(data)&&data.every(id));
  if(kind==='chat-body'){
   const [owner,type,chat,n]=ids,name=JSON.stringify([owner,chat]);
   ensure(ids.length===4&&id(owner)&&id(chat)&&(type==='general'||type==='market')&&Number.isSafeInteger(n)&&n>=0);
   ensure(object(data)&&id(data.id)&&typeof data.text==='string');
   if(thread?.name!==name||thread.kind!==type){
    endThread();
    thread={name,kind:type,max:-1,count:0};
   }
   thread.count++;thread.max=Math.max(thread.max,n);
  }else if(kind==='chat-market'||kind==='chat-general'){
   ensure(object(data)&&object(data.chat)&&data.chat.id===ids[1]&&Array.isArray(data.chat.messages));
   ensure(typeof data.count==='number'&&Number.isSafeInteger(data.count)&&data.count>=0);
   if(kind==='chat-market')ensure(data.chat.principalId===ids[0]);
   if(data.count)chats[kind==='chat-market'?'market':'general'].header.update(encoder.encode(JSON.stringify([JSON.stringify(ids),data.count])));
  }
  if(kind.startsWith('doc-'))ensure(head.layout>=5);
  const doc=resourceId(k);
  if(doc){
   ensure(object(data)&&data.id===doc.id&&typeof data.content==='string'&&Number.isFinite(data.__resourceRank));
   if(body){
    ensure(!ref);
    bodies.update(encoder.encode(JSON.stringify([k,value.tag])));
   }else{
    ensure(ref&&ref.key===k&&ref.space===space&&ref.owner===doc.owner&&id(ref.tag)&&data.content==='');
    refs.update(encoder.encode(JSON.stringify([k,ref.tag])));
    ref.space=target;
   }
  }else if(kind==='artifact'||kind==='task'){
   ensure(object(data)&&data.id===ids[1]);
   if(kind==='artifact')ensure(typeof data.content==='string');
   const pair=encoder.encode(JSON.stringify([k,value.tag]));
   if(body){ensure(!Object.hasOwn(data,'__learningRef'));bodies.update(pair)}
   else if(Object.hasOwn(data,'__learningRef')){
    ensure(ref&&ref.space===space&&ref.owner===ids[0]&&ref.tag===value.tag);
    refs.update(pair);
    ref.space=target;
   }else ensure(kind==='task');
  }else ensure(!body&&!ref);
 }
 return {row,assets,track(line:string){for(const key of skillAssetKeys(line))assets.add(key)},
  finish(){
   endThread();
   ensure(!active||shape&&activities===expectedActivities);
   if(version===8){
    ensure(entities===expectedEntities);
    ensure(bytesToHex(guests.digest())===bytesToHex(balances.digest()));
   }
   if(head.layout===6){
    ensure(directoryRows===expectedDirectoryRows);
    ensure(bytesToHex(courses.digest())===bytesToHex(materials.digest()));
    ensure(bytesToHex(profiles.digest())===bytesToHex(wallets.digest()));
   }
   for(const chat of Object.values(chats))ensure(bytesToHex(chat.body.digest())===bytesToHex(chat.header.digest()));
   ensure(!totals.size&&bytesToHex(bodies.digest())===bytesToHex(refs.digest()));
  }};
}

// A market response may cite the same upload as the preceding user message.
// Only these typed references belong to the chat-file database.
function noteHeader(key:IDBValidKey[]){
 return typeof key[1]==='string'&&key[1].startsWith('doc-note:');
}
function attachments(key:IDBValidKey[],value:unknown){
 const out:{meta:ChatAttachment;citation?:Record<string,unknown>}[]=[];
 if(!object(value))return out;
 // Only the current note directory owns attachments. The immutable body
 // may still carry a superseded list after editing attachment metadata.
 if(noteHeader(key)&&object(value.value)){
  const items=value.value.attachments;
  if(items!==undefined){
   out.push(...noteAttachments(items).map(meta=>({meta})));
  }
  return out;
 }
 const item=key[1]===1&&value.kind==='media'?value.data:
  typeof key[1]==='string'&&key[1].startsWith('chat-body:')?value.value:undefined;
 if(!object(item))return out;
 if(item.attachment)out.push({meta:metadata(item.attachment)});
 const source=item.courseSource;
 if(object(source)&&source.attachment)out.push({meta:metadata(source.attachment),citation:source});
 return out;
}
function metadata(v:unknown):ChatAttachment{
 ensure(object(v)&&id(v.id)&&id(v.name)&&typeof v.type==='string'&&typeof v.size==='number'&&Number.isSafeInteger(v.size)&&v.size>=0);
 return v as ChatAttachment;
}
const info=({id,name,type,size}:ChatAttachment)=>JSON.stringify([id,name,type,size]);
function noteAttachments(items:unknown){
 ensure(Array.isArray(items)&&items.length<=5);
 const metas=items.map(metadata);
 ensure(new Set(metas.map(m=>m.id)).size===metas.length&&metas.every(m=>m.size>0)&&metas.reduce((sum,m)=>sum+m.size,0)<=20*1024*1024);
 return metas;
}
// Before the resource directory existed, note attachments lived inline in
// personal.learningNotes. Only a verified archive file frame may preserve
// an ID relationship. A bare ID never identifies a local browser upload.
function* rootNoteAttachments(data:unknown){
 if(!object(data)||!object(data.personal))return;
 for(const personal of Object.values(data.personal)){
  if(!object(personal)||personal.learningNotes===undefined)continue;
  ensure(Array.isArray(personal.learningNotes));
  for(const note of personal.learningNotes){
   ensure(object(note));
   if(note.attachments!==undefined)yield* noteAttachments(note.attachments);
  }
 }
}
function isolateRootNoteAttachments(data:unknown,files=new Map<string,ChatFile>()){
 const missing=new Map<string,ChatFile>();
 for(const meta of rootNoteAttachments(data)){
  let entry=files.get(meta.id)??missing.get(meta.id);
  if(!entry){entry={meta:{...meta},target:'missing:'+randomId(),missing:true};missing.set(meta.id,entry)}
  ensure(info(entry.meta)===info(meta));meta.id=entry.target;
 }
 return missing.size;
}
const fileHash=(meta:ChatAttachment)=>sha256.create().update(encoder.encode(info(meta)));
const chunkSize=32*1024;
function matches(file:Blob|undefined,meta:ChatAttachment):file is Blob{
 return file instanceof Blob&&file.size===meta.size&&file.type===meta.type&&(!(file instanceof File)||file.name===meta.name);
}
async function* fileBytes(file:Blob){
 for(let i=0;i<file.size;i+=chunkSize)yield new Uint8Array(await file.slice(i,i+chunkSize).arrayBuffer());
}
async function sameFile(key:string,meta:ChatAttachment,digest:string){
 const file=await readChatAttachment(key);
 if(!file)return false;
 if(!matches(file,meta))return false;
 const hash=fileHash(meta);
 for await(const bytes of fileBytes(file))hash.update(bytes);
 return bytesToHex(hash.digest())===digest;
}
type ChatFile={meta:ChatAttachment;target:string;staged?:boolean;missing?:boolean};
async function readFileRecord(space:string,meta:ChatAttachment,status:unknown,next:()=>Promise<unknown[]>):Promise<ChatFile>{
 if(status==='missing'){
  // A local, unrelated upload with a matching ID must never be exposed
  // through a dangling reference imported from another browser.
  const target=await readChatAttachment(meta.id)?'missing:'+randomId():meta.id;
  return {meta:{...meta},target,missing:true};
 }
 ensure(status==='file'&&meta.size>0&&meta.size<=10*1024*1024);
 const parts:Blob[]=[],hash=fileHash(meta);
 for(let offset=0;offset<meta.size;offset+=chunkSize){
  const [tag,key,text]=await next();
  ensure(tag==='bytes'&&key===meta.id&&typeof text==='string'&&text.length<=4*Math.ceil(chunkSize/3));
  const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  ensure(bytes.length===Math.min(chunkSize,meta.size-offset));
  hash.update(bytes);
  parts.push(new Blob([bytes]));
 }
 const [end,id,digest]=await next();
 ensure(end==='file-end'&&id===meta.id&&digest===bytesToHex(hash.digest()));
 const file=new File(parts,meta.name,{type:meta.type});
 ensure(matches(file,meta)&&!attachmentIssue(file,10));
 if(await sameFile(meta.id,meta,digest))return {meta,target:meta.id};
 const target='restored-chat-v1:'+digest;
 if(await sameFile(target,meta,digest))return {meta,target};
 await write(table=>{table.add(file,[space,5,'chat',target])});
 return {meta,target,staged:true};
}
export const missingChatFiles=(count:number)=>count?formatMessage('missingChatFiles',{count}):'';

function courseMeta(key:IDBValidKey[],cell:unknown){
 return typeof key[1]==='string'&&object(cell)?resourceAsset(key[1],cell.value):undefined;
}
function courseInfo(a:MaterialAsset){return JSON.stringify([a.id,a.kind,a.originalName,a.size])}
async function* records(snapshot:Snapshot,report?:(missing:number)=>void){
 const {raw,space}=snapshot;
 const data=root(raw),pointer=data.__learning;
 const head=await useTable('readonly',t=>checkRevision(t,snapshot));
 ensure(pointer.space===space&&(pointer.version>=7?6:pointer.version)===head.layout);
 const directoryRows=head.layout===6?await useTable('readonly',t=>promisifyRequest(
  t.count(IDBKeyRange.bound([space,'dir-'],[space,'dir-\uffff'])))):undefined;
 const activityRows=pointer.version>=7?await useTable('readonly',t=>promisifyRequest(
  t.count(IDBKeyRange.bound([space,'act-'],[space,'act-\uffff'])))):undefined;
 const entityRows=pointer.version===8?await useTable('readonly',async t=>{
  const counts=await Promise.all(['guest:','prod:','roster-member:'].map(prefix=>
   promisifyRequest(t.count(IDBKeyRange.bound([space,prefix],[space,prefix+'\uffff'])))));
  return counts.reduce((a,b)=>a+b,0);
 }):undefined;
 const check=verifier(space,head,directoryRows,pointer.version,activityRows,entityRows),hash=sha256.create();
 let count=0;
 function line(record:unknown[],asset=false){
  const text=JSON.stringify(record)+',\n';
  ensure(text.length<=maxLine);
  if(!asset)check.track(text);
  count++;
  return text;
 }
 function chunk(text:string){
  const bytes=encoder.encode(text);
  hash.update(bytes);
  return bytes;
 }
 const files=new Map<string,string>(),courses=new Map<string,string>();
 let missing=0;
 yield chunk(header+line(['root',raw,{...head,chatFiles:1,...(head.layout>=5?{noteFiles:1}:{}),courseFiles:1,directoryRows,activityRows,entityRows}]));
 for await(const batch of scan(snapshot)){
  let text='';
  for(const [key,value] of batch){
   check.row(key,value);
   const course=courseMeta(key,value);
   if(course){
    if(courses.has(course.id))ensure(courses.get(course.id)===courseInfo(course));
    else{
     courses.set(course.id,courseInfo(course));
     if(text){yield chunk(text);text=''}
     for await(const part of exportCourseFile(course)){
      if(part[0]==='courseFile'&&part[2]==='missing')missing++;
      yield chunk(line(part,true));
     }
    }
   }
   for(const {meta} of attachments(key,value)){
    const prior=files.get(meta.id);
    if(prior){ensure(prior===info(meta));continue}
    files.set(meta.id,info(meta));
    if(text){yield chunk(text);text=''}
    const file=await readChatAttachment(meta.id);
    if(!matches(file,meta)){
     missing++;
     yield chunk(line(['chat',meta,'missing'],true));
     continue;
    }
    ensure(!attachmentIssue(new File([file],meta.name,{type:meta.type}),10));
    yield chunk(line(['chat',meta,'file'],true));
    const digest=fileHash(meta);
    for await(const bytes of fileBytes(file)){
     digest.update(bytes);
     yield chunk(line(['bytes',meta.id,btoa(String.fromCharCode(...bytes))],true));
    }
    yield chunk(line(['file-end',meta.id,bytesToHex(digest.digest())],true));
   }
   text+=line(['row',key,value]);
   if(text.length>256*1024){yield chunk(text);text=''}
  }
  if(text)yield chunk(text);
 }
 // Layout 4 embeds notes in the root with no attachment frame owner
 // row. Do not promise note-file coverage for that legacy layout; report
 // note-only files as missing (shared chat/media frames already counted).
 if(head.layout===4){
  for(const meta of rootNoteAttachments(data)){
   const prior=files.get(meta.id);
   if(prior){ensure(prior===info(meta));continue}
   files.set(meta.id,info(meta));missing++;
  }
 }
 check.finish();
 for(const key of check.assets)yield chunk(line(['asset',key,await readBackupSkillAsset(key)],true));
 await useTable('readonly',t=>checkRevision(t,snapshot));
 report?.(missing);
 yield encoder.encode(JSON.stringify(['end',count,bytesToHex(hash.digest())])+'\n]}\n');
}

async function snapshotFor(store:Store,stored:boolean):Promise<Snapshot|undefined>{
 if(!stored)return archiveSnapshot(store).catch(()=>undefined);
 const {raw,space,sequence}=await replacementBaseline();
 if(raw&&space&&sequence!==undefined){
  try{if(root(raw).__learning.space===space)return {raw,space,sequence}}catch{/* damaged, legacy, or pending */}
 }
}
export async function backupStream(store:Store,stored=false,report?:(missing:number)=>void):Promise<ReadableStream<Uint8Array>>{
 const snapshot=await snapshotFor(store,stored);
 if(!snapshot){
  // Preserve the disaster-recovery path for original damaged input and
  // uncommitted edits that exist only in the failed page's journal.
  const saved=stored?await storedBackup():undefined;
  const fallback=saved??JSON.stringify(await portableProject(store));
  // Fallback JSON cannot export note files. Report the count when its
  // records are readable; an invalid disaster-recovery record remains
  // downloadable as raw evidence, not as a complete portable archive.
  let data:unknown;
  try{data=JSON.parse(fallback)}catch{/* preserve original damaged record */}
  if(object(data)&&Object.hasOwn(data,'__learning'))throw Error('完整备份暂不可读取，未导出仅含目录的文件，请恢复存储后重试。');
  const missing=isolateRootNoteAttachments(data);
  if(missing)report?.(missing);
  const raw=await exportSkillAssetBackup(fallback);
  return new Blob([raw]).stream();
 }
 const source=records(snapshot,report);
 return new ReadableStream({
  async pull(controller){
   const part=await source.next();
   if(part.done)controller.close();else controller.enqueue(part.value);
  },
  async cancel(){await source.return(undefined)}
 });
}
export async function backupBlob(store:Store,stored=false,report?:(missing:number)=>void){
 // Let the browser spool a downloadable Blob without building an in-memory
 // array of chunks, JSON records, or attachments in application state.
 return new Response(await backupStream(store,stored,report),{headers:{'Content-Type':'application/json'}}).blob();
}

async function* lines(file:Blob){
 const reader=file.stream().pipeThrough(new TextDecoderStream('utf-8',{fatal:true})).getReader();
 let pending='';
 try{
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   let start=0;
   for(let end=value.indexOf('\n');end!==-1;end=value.indexOf('\n',start)){
    pending+=value.slice(start,end+1);
    ensure(pending.length<=maxLine);
    yield pending;
    pending='';start=end+1;
   }
   pending+=value.slice(start);
   ensure(pending.length<=maxLine);
  }
  ensure(!pending);
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}

async function write(fill:(table:IDBObjectStore)=>void|Promise<void>){
 await useTable('readwrite',async table=>{
  const done=promisifyRequest(table.transaction);
  void done.catch(()=>{});
  try{await fill(table);await done}
  catch(error){
   try{table.transaction.abort()}catch{/* already aborted */}
   await done.catch(()=>{});
   throw error;
  }
 });
}
async function writeRows(space:string,rows:Row[]){
 if(!rows.length)return;
 await write(async table=>{
  const directory:Cell[]=[];
  for(const [key,value] of rows){
   const target=[space,...key.slice(1)];
   if(key[1]===2){table.put(true,target);continue}
   table.add(value,target);
   if(key[1]===1)indexHistoryEntry(table,space,value as Entry);
   else{
    const {key:k,value:data}=value as Cell;
    if(typeof key[1]==='string'){
     indexDirectory(table,space,value as Cell);
     if(k.startsWith('dir-'))directory.push(value as Cell);
     linkAsset(table,space,k,data);
    }
    if(key[1]===0?k.startsWith('artifact:')||resourceId(k):k.startsWith('chat-'))indexDocument(table,space,k,data);
   }
  }
  if(directory.length){
   const state=await storedStatistics(table,space);
   ensure(state);
   await seedStatistics(table,space,state,directory);
  }
 });
 rows.length=0;
}

// An interrupted import never owns the active project. A marker can authorize
// cleanup only for its own reserved UUID, paired atomically with a matching
// unpublished head. No external or file-supplied space is a deletion target.
const archiveLock=learningDB+':archive-restore';
const stageSpace=(token:string)=>'restore-v1:'+token;
const stageKey=(token:string)=>[archiveLock,token];
async function finishStage(token:string,published=false){
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(token))return;
 const space=stageSpace(token);
 function active(){
  if(published)return true;
  const raw=localStorage.getItem(STORE_KEY);
  if(!raw)return false;
  try{return JSON.parse(raw)?.__learning?.space===space}catch{return raw.includes(space)}
 }
 const hasFiles=await useTable('readonly',async table=>{
  const marker=await promisifyRequest(table.get(stageKey(token)));
  if(marker!=='files'&&marker!==true)return false;
  const head=await promisifyRequest(table.get([space]));
  return head?.__archiveStage===token&&supportedLayout(head.layout);
 });
 if(hasFiles){
  await finishArchivedChatFiles(token,active());
  await finishRestoredCourseFiles(token,active());
 }
 await write(async table=>{
  const [marker,head]=await Promise.all([
   promisifyRequest(table.get(stageKey(token))),promisifyRequest(table.get([space]))
  ]);
  if(marker!==true&&marker!=='files')return;
  if(head?.__archiveStage===token&&supportedLayout(head.layout)){
   // A crash can occur after the root switch and before marker removal.
   if(active()){
    delete head.__archiveStage;
    table.put(head,[space]);
   }else table.delete(IDBKeyRange.bound([space],[space,[]]));
  }
  table.delete(stageKey(token));
 });
}
export async function recoverAbandonedImports(){
 if(!navigator.locks)return;
 return navigator.locks.request(archiveLock,{ifAvailable:true},async lock=>{
  if(lock)await recoverStages();
 });
}
async function recoverStages(){
 let cursor:IDBValidKey=[archiveLock];
 for(;;){
  const range=IDBKeyRange.bound(cursor,[archiveLock,[]],true,true);
  const keys=await useTable('readonly',table=>promisifyRequest(table.getAllKeys(range,64)));
  for(const key of keys)if(Array.isArray(key)&&key.length===2&&id(key[1]))await finishStage(key[1]);
  if(keys.length<64)return;
  cursor=keys.at(-1)!;
 }
}

// v4 had only metadata. The staged v5 reference index covers all accounts,
// archives and libraries, excludes demos, and sorts duplicate links together.
// Probe by key without opening legacy blobs. Pin existing files until the
// user cancels or the new generation is active, as with a v5 restore.
async function missingLegacyFiles(space:string,token:string){
 let after:IDBValidKey=[space,6],previous:string|undefined,missing=0;
 for(;;){
  const range=IDBKeyRange.bound(after,[space,6,[]],true,true);
  const keys=await useTable('readonly',t=>promisifyRequest(t.getAllKeys(range,64)));
  const ids:string[]=[];
  for(const key of keys){
   ensure(Array.isArray(key)&&id(key[2]));
   if(key[2]!==previous)ids.push(key[2]);
   previous=key[2];
  }
  if(ids.length){
   const local=await checkStoredCourseFiles(ids);
   for(const [i,fileId] of ids.entries())if(!local[i]||!await pinStoredCourseFile(fileId,token))missing++;
  }
  if(keys.length<64)return missing;
  after=keys.at(-1)!;
 }
}

async function importRows(file:Blob,confirm:(missing:number)=>boolean,before:Awaited<ReturnType<typeof replacementBaseline>>){
 const source=lines(file);
 const token=randomId(),space=stageSpace(token);
 let staged=false,published=false;
 async function read(){
  const result=await source.next();
  ensure(!result.done);
  return result.value;
 }
 const hash=sha256.create();
 let count=0;
 function record(line:string){
  ensure(line.endsWith(',\n'));
  const part=parse(line.slice(0,-2));
  ensure(Array.isArray(part)&&part.length===3);
  hash.update(encoder.encode(line));count++;
  return part;
 }
 try{
  ensure(await read()===header);
  hash.update(encoder.encode(header));
  const first=await read(),[type,raw,saved]=record(first);
  ensure(type==='root');
  const data=root(raw),head=headOf(saved),check=verifier(data.__learning.space,head,saved.directoryRows,data.__learning.version,saved.activityRows,saved.entityRows);
  ensure((data.__learning.version>=7?6:data.__learning.version)===head.layout);
  if(head.layout>=5)ensure(saved.courseFiles===1);
  check.track(first);
  data.__learning.space=space;
  await write(table=>{
   table.add(true,stageKey(token));
   table.add({...head,__archiveStage:token},[space]);
   if(head.layout===6)table.add(emptyStatistics(head.sequence),[space,12]);
  });
  staged=true;
  const rows:Row[]=[],assets=new Set<string>();
  const files=new Map<string,ChatFile>(),waiting=new Set<string>(),legacyNotes=new Map<string,ChatFile>();
  const courses=new Map<string,string>();
  let coursePending:string|undefined,courseMissing=0;
  ensure(saved.chatFiles===1||saved.chatFiles===undefined);
  ensure(saved.noteFiles===undefined||saved.noteFiles===1&&saved.chatFiles===1&&head.layout>=5);
  let bytes=0;
  for(;;){
   const line=await read();
   if(!line.endsWith(',\n')){
    const end=parse(line);
    ensure(Array.isArray(end)&&end.length===3&&end[0]==='end'&&end[1]===count&&end[2]===bytesToHex(hash.digest()));
    ensure(await read()===']}\n'&&(await source.next()).done);
    break;
   }
   const [tag,key,value]=record(line);
   if(tag==='courseFile'){
    ensure(!assets.size&&head.layout>=5&&!coursePending&&!waiting.size);
    const {meta}=await importCourseFile(token,[tag,key,value],async()=>record(await read()));
    ensure(!courses.has(meta.id));
    courses.set(meta.id,courseInfo(meta));
    coursePending=meta.id;
    if(value==='missing')courseMissing++;
   }else if(tag==='chat'){
    const meta=metadata(key);
    ensure(!assets.size&&saved.chatFiles===1&&!files.has(meta.id)&&waiting.size<(saved.noteFiles?5:2));
    files.set(meta.id,await readFileRecord(space,meta,value,async()=>record(await read())));
    waiting.add(meta.id);
   }else if(tag==='row'){
    ensure(!assets.size);
    check.row(key,value,space);
    const course=courseMeta(key,value);
    if(coursePending)ensure(course?.id===coursePending);
    if(course)ensure(courses.get(course.id)===courseInfo(course));
    coursePending=undefined;
    const note=noteHeader(key),refs=attachments(key,value);
    ensure(waiting.size<=(note&&saved.noteFiles?5:2));
    for(const {meta,citation} of refs){
     // Older archives did not guarantee frames for note uploads. A
     // missing note reference is isolated even if a later chat frame
     // uses the old identifier, or the destination already has that ID.
     let entry=files.get(meta.id);
     if(note&&!saved.noteFiles&&!entry){
      entry=legacyNotes.get(meta.id);
      if(!entry){entry={meta:{...meta},target:'missing:'+randomId(),missing:true};legacyNotes.set(meta.id,entry)}
     }else if(!saved.chatFiles&&!entry){
      entry=await readFileRecord(space,meta,'missing',async()=>[]);files.set(meta.id,entry);
     }
     ensure(entry&&info(entry.meta)===info(meta));
     waiting.delete(meta.id);
     if(citation?.version===meta.id)citation.version=entry.target;
     meta.id=entry.target;
    }
    // The note body never determines the current attachments. Remove
    // snapshot metadata so a stale imported ID cannot become a link later.
    if(key[1]===0&&typeof key[2]==='string'&&key[2].startsWith('doc-note:')&&object(value.value))
     delete value.value.attachments;
    ensure(!waiting.size);
    check.track(line);
    rows.push([key,value]);
    bytes+=line.length;
    if(rows.length>=64||bytes>=1024*1024){await writeRows(space,rows);bytes=0}
   }else{
    ensure(tag==='asset'&&check.assets.has(key)&&!assets.has(key));
    await checkSkillAsset(key,value);
    await write(table=>{table.add(value,[space,5,key])});
    assets.add(key);
   }
  }
  check.finish();
  ensure(!coursePending&&!waiting.size&&assets.size===check.assets.size);
  await writeRows(space,rows);
  let rootData=data,legacyRootMissing=0;
  if(head.layout<6){
   // Upgrade only the unpublished stage, from the full legacy root. The
   // current account's projection is never a source for directory rows.
   if(head.layout===4)legacyRootMissing=isolateRootNoteAttachments(data,files);
   const previous=head.layout===4?resourceRoot(data):data;
   await write(async table=>{
    if(head.layout===4)await seedResources(table,space,data);
    await seedDirectory(table,space,previous,head.sequence);
    table.put({...head,layout:6,__archiveStage:token},[space]);
   });
   rootData={...directoryRoot(previous),__learning:{version:6,space}};
   if(head.layout===4)courseMissing=await missingLegacyFiles(space,token);
  }
  let missing=courseMissing+legacyNotes.size+legacyRootMissing,hasFiles=false;
  for(const item of files.values()){
   if(item.missing)missing++;
   if(item.staged)hasFiles=true;
  }
  if(!confirm(missing))return false;
  // The separate attachment DB is immutable by digest. Do not touch it
  // before both the file checksum and every individual digest have passed.
  for(const key of assets){
   const body=await useTable('readonly',t=>promisifyRequest(t.get([space,5,key])));
   await restoreBackupSkillAsset(key,body);
  }
  if(hasFiles){
   await write(table=>{table.put('files',stageKey(token))});
   for(const item of files.values())if(item.staged){
    const body=await useTable('readonly',t=>promisifyRequest(t.get([space,5,'chat',item.target])));
    ensure(body instanceof File&&matches(body,item.meta));
    await addArchivedChatFile(token,item.target,body);
   }
  }
  if(assets.size||hasFiles)await write(table=>{table.delete(IDBKeyRange.bound([space,5],[space,5,[]]))});
  if(head.layout>=5)await write(async table=>{
   ensure(await promisifyRequest(table.getKey([space,'doc-policy:[]'])));
   await reviewLibraries(table,space,data,()=>{});
  });
  await commitArchive(before,JSON.stringify(rootData),space);
  published=true;
  return true;
 }finally{
  await source.return(undefined).catch(()=>{});
  // If the browser cannot commit cleanup, retry it under the next lock.
  if(staged)await finishStage(token,published).catch(()=>{});
 }
}

export async function restoreBackupFile(file:Blob,confirm:(missing:number)=>boolean){
 const prefix=new TextDecoder().decode(await file.slice(0,header.length).arrayBuffer());
 if(prefix===header){
  const before=await replacementBaseline();
  if(!navigator.locks)return importRows(file,confirm,before);
  return navigator.locks.request(archiveLock,async()=>{
   await recoverStages();
   return importRows(file,confirm,before);
  });
 }
 // Existing, unframed project JSON retains the original size and migration checks.
 if(file.size>512*1024*1024)throw Error('备份文件过大。');
 const backup=await file.text();
 ensure(validStoredData(backup,localStorage));
 const before=await replacementBaseline(),data=parse(backup);
 const missing=isolateRootNoteAttachments(data);
 if(!confirm(missing))return false;
 const raw=await restoreSkillAssetBackup(JSON.stringify(data));
 await replaceProject(before,decodeStoredData(raw,localStorage));
 return true;
}
