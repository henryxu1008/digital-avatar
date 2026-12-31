import {createStore,promisifyRequest as request} from 'idb-keyval';
import {grams} from './search-records.ts';
import type {DocumentSection} from './course-file-meta.ts';

export type LocalDocument={blob:Blob;sections:DocumentSection[];pageCount?:number;indexLimited?:boolean};
type Header={version:2;labels:string[];pageCount?:number;indexLimited?:boolean;chunks:number;sheet:boolean};
type Chunk={index:number;text:string};
const files=createStore('digital-avatar-course-files-v1','files');
const prefix=(key:IDBValidKey[])=>IDBKeyRange.bound(key,[...key,[]],false,true);
const missing=()=>new Error('此设备没有文件原文，请由教师重新上传。');

async function write<T>(action:(table:IDBObjectStore)=>Promise<T>){
 return files('readwrite',async table=>{
  const done=request(table.transaction);
  void done.catch(()=>{});
  try{
   const result=await action(table);
   await done;
   return result;
  }catch(error){
   try{table.transaction.abort()}catch{/* already aborted */}
   await done.catch(()=>{});
   throw error;
  }
 });
}

// Preserve line boundaries for the existing excerpt and ranking rules. Group
// short paragraphs, keep page labels separate, and never index workbook rows
// twice. The empty posting covers unusually diverse text without losing hits.
function* chunks(text:string){
 for(let start=0;start<text.length;){
  const split=text.indexOf('\n',start+8192);
  const end=split<0?text.length:split+1;
  yield text.slice(start,end);
  start=end;
 }
}
// Both fresh uploads and streamed restores build the same derived index.
// A restore can flush each section before reading the next one. Publish the
// header last so a partially restored file cannot be opened as a document.
function documentWriter(id:string,data:Omit<LocalDocument,'sections'>){
 const head:Header={version:2,labels:[],pageCount:data.pageCount,indexLimited:data.indexLimited,chunks:0,sheet:false};
 const postings=new Map<string,number[]>();
 function append(table:IDBObjectStore,section:DocumentSection){
  const index=head.labels.push(section.label)-1;
  if(section.rows){table.add(section.rows,['file',id,'rows',index]);head.sheet=true}
  for(const text of chunks(section.text)){
   const position=head.chunks++;
   table.add({index,text},['file',id,'text',position]);
   const terms=postings.size>16384?['']:grams(section.label+' '+text,4096);
   for(const term of terms){
    let list=postings.get(term);
    if(!list){list=[];postings.set(term,list)}
    list.push(position);
   }
  }
 }
 function finish(table:IDBObjectStore,upgrade=false){
  for(const [term,positions] of postings)table.add(positions,['file',id,'index',term]);
  table[upgrade?'put':'add'](head,id);
 }
 return {append,finish};
}
function putDocument(table:IDBObjectStore,id:string,data:LocalDocument,upgrade=false){
 const writer=documentWriter(id,data);
 table.add(data.blob,['file',id,'blob']);
 for(const section of data.sections)writer.append(table,section);
 writer.finish(table,upgrade);
}
function removeDocument(table:IDBObjectStore,id:string){
 table.delete(id);
 table.delete(prefix(['file',id]));
 table.delete(['pending',id]);
}

// A v1 value was one structured clone containing the original and every page.
// Migrate only the requested file. Reread inside the write transaction so a
// concurrent delete or upgrade cannot be undone by an older reader.
async function header(id:string):Promise<Header|undefined>{
 const row=await files('readonly',t=>request<Header|LocalDocument|undefined>(t.get(id)));
 if(!row||'version' in row)return row;
 return write(async t=>{
  const current=await request<Header|LocalDocument|undefined>(t.get(id));
  if(!current||'version' in current)return current;
  putDocument(t,id,current,true);
  return request<Header>(t.get(id));
 });
}
export function checkStoredCourseFiles(ids:string[]){
 return files('readonly',t=>Promise.all(ids.map(id=>request(t.getKey(id)))));
}
// Inventory must not upgrade v1 documents. Read one original at a time and
// leave parsed sections and search indexes on disk.
export function storedCourseBlob(id:string){
 return files('readonly',async table=>{
  const head=await request<Header|LocalDocument|undefined>(table.get(id));
  if(!head)return;
  return 'version' in head?await request<Blob|undefined>(table.get(['file',id,'blob'])):head.blob;
 });
}
export async function storedCourseFileSize(id:string){
 return (await storedCourseBlob(id))?.size;
}
async function sections(id:string,head:Header,withRows:boolean){
 const result:DocumentSection[]=head.labels.map(label=>({label,text:''}));
 await files('readonly',async table=>{
  if(!await request(table.getKey(id)))throw missing();
  const rows=await request<Chunk[]>(table.getAll(prefix(['file',id,'text'])));
  if(rows.length!==head.chunks)throw missing();
  for(const row of rows)result[row.index].text+=row.text;
  if(withRows&&head.sheet)await Promise.all(result.map(async(section,i)=>{
   const data=await request(table.get(['file',id,'rows',i]));
   if(data)section.rows=data;
  }));
 });
 return result;
}
export async function readStoredCourseFile(id:string):Promise<LocalDocument|undefined>{
 const head=await header(id);
 if(!head)return;
 const blob=await files('readonly',t=>request<Blob|undefined>(t.get(['file',id,'blob'])));
 if(!blob)throw missing();
 return {blob,pageCount:head.pageCount,indexLimited:head.indexLimited,sections:await sections(id,head,true)};
}
// Archive reads are independent of the preview UI. Never getAll() the
// text or row data of a whole workbook just to emit its first section.
export async function openCourseArchive(id:string){
 const head=await header(id);
 if(!head)return;
 const blob=await files('readonly',t=>request<Blob|undefined>(t.get(['file',id,'blob'])));
 if(!blob)throw missing();
 async function* stream(current:Header){
  let offset=0,at=0,batch:Chunk[]=[];
  for(const [index,label] of current.labels.entries()){
   const section:DocumentSection={label,text:''};
   while(at<batch.length||offset<current.chunks){
    if(at===batch.length){
     const count=Math.min(32,current.chunks-offset);
     const range=IDBKeyRange.bound(['file',id,'text',offset],['file',id,'text',offset+count],false,true);
     batch=await files('readonly',t=>request<Chunk[]>(t.getAll(range,count)));
     if(batch.length!==count)throw missing();
     offset+=count;at=0;
    }
    if(batch[at].index!==index)break;
    section.text+=batch[at++].text;
   }
   if(current.sheet){
    const rows=await files('readonly',t=>request<string[][]|undefined>(t.get(['file',id,'rows',index])));
    if(rows)section.rows=rows;
   }
   yield section;
  }
  if(at!==batch.length||offset!==current.chunks)throw missing();
 }
 return {blob,pageCount:head.pageCount,indexLimited:head.indexLimited,total:head.labels.length,sections:stream(head)};
}
export async function readStoredSections(id:string){
 const head=await header(id);
 if(!head)throw missing();
 return sections(id,head,false);
}

// Index results are candidates only. The caller still applies the exact text
// matcher to each block. Teaching prompts also need the first few unmatched
// lines as fallback when the language model is asked a general question.
export async function visitCourseText(id:string,terms:string[],fallback:()=>boolean,visit:(label:string,text:string)=>void,check:()=>void){
 const head=await header(id);
 if(!head)throw missing();
 check();
 const positions=await files('readonly',async table=>{
  if(!await request(table.getKey(id)))throw missing();
  const keys=new Set(['',...terms.map(t=>t.slice(0,2))]);
  const lists=await Promise.all([...keys].map(k=>request<number[]|undefined>(table.get(['file',id,'index',k]))));
  return new Set(lists.flatMap(list=>list||[]));
 });
 check();
 const matches=[...positions].sort((a,b)=>a-b);
 let cursor=0,next=0;
 while(cursor<head.chunks){
  check();
  const batch:number[]=[];
  while(cursor<head.chunks&&batch.length<8){
   const match=matches[next];
   if(!fallback()){
    if(match===undefined){cursor=head.chunks;break}
    cursor=match;
   }
   batch.push(cursor);
   if(match===cursor)next++;
   cursor++;
  }
  if(!batch.length)break;
  const rows=await files('readonly',table=>Promise.all(batch.map(i=>request<Chunk|undefined>(table.get(['file',id,'text',i])))));
  check();
  for(const row of rows){
   if(!row)throw missing();
   visit(head.labels[row.index],row.text);
  }
 }
}

// File drafts span two databases. A tab keeps the per-upload lock until the
// reference transaction settles. Closing a tab releases the lock, while the
// durable pending marker lets the next activation clean up abandoned uploads.
const leases=new Map<string,()=>void>();
const lockName=(id:string)=>'digital-avatar-course-files:'+id;
async function reserve(id:string){
 if(!navigator.locks){leases.set(id,()=>{});return}
 await new Promise<void>((resolve,reject)=>{
  void navigator.locks.request(lockName(id),()=>new Promise<void>(release=>{
   leases.set(id,release);resolve();
  })).catch(reject);
 });
}
function release(id:string){
 leases.get(id)?.();
 leases.delete(id);
}
export async function saveCourseDraft(id:string,data:LocalDocument){
 await reserve(id);
 try{
  await write(async table=>{
   putDocument(table,id,data);
   table.add(true,['pending',id]);
  });
 }catch(error){release(id);throw error}
}
export async function releaseCourseDraft(id:string,committed:Promise<void>){
 // A stale editor can fail before dispatching a transaction. A successful
 // flush of the new session does not prove this particular upload was linked.
 // Leave the marker until a sweep checks the durable reference table.
 try{await committed}finally{release(id)}
}
export async function discardCourseDraft(id:string){
 if(!leases.has(id))return;
 try{
  await write(async table=>{
   if(await request(table.get(['pending',id])))removeDocument(table,id);
  });
 }finally{release(id)}
}

export async function stageRestoredCourseFile(id:string,data:Omit<LocalDocument,'sections'>,token:string,sections:AsyncIterable<DocumentSection>){
 const writer=documentWriter(id,data);
 const marker=['file',id,'restore'];
 await write(async table=>{
  if(await request(table.getKey(id)))throw Error('备份格式无效，未恢复。');
  table.add(data.blob,['file',id,'blob']);
  table.add(token,marker);
  table.add(id,['restore',token,id]);
 });
 const apply=(append:(table:IDBObjectStore)=>void)=>write(async table=>{
  if(await request(table.get(marker))!==token)throw missing();
  append(table);
 });
 for await(const section of sections)await apply(table=>writer.append(table,section));
 await apply(table=>writer.finish(table));
}
// Pin a matching local original until publication succeeds or rolls back.
// A failed restore may release this pin, never erase the pre-existing file.
export async function pinStoredCourseFile(id:string,token:string){
 function pin(){
  return write(async table=>{
   if(!await request(table.getKey(id)))return false;
   table.add(token,['file',id,'restore']);
   table.add({id},['restore',token,id]);
   return true;
  });
 }
 // A pending marker can outlive a tab crash. Pin only while the uploader's
 // lease is free; the durable restore marker protects subsequent comparison.
 if(leases.has(id))throw Error('备份格式无效，未恢复。');
 if(!navigator.locks)return pin();
 return navigator.locks.request(lockName(id),{ifAvailable:true},lock=>{
  if(!lock)throw Error('备份格式无效，未恢复。');
  return pin();
 });
}
export async function finishRestoredCourseFiles(token:string,published:boolean){
 await write(async table=>{
  const ids=await request<(string|{id:string})[]>(table.getAll(prefix(['restore',token])));
  for(const saved of ids){
   const id=typeof saved==='string'?saved:saved.id;
   const marker=['file',id,'restore'];
   if(await request(table.get(marker))===token){
    if(published||typeof saved!=='string')table.delete(marker);
    else removeDocument(table,id);
    if(published)table.delete(['pending',id]);
   }
   table.delete(['restore',token,id]);
  }
 });
}

// Callers hold the project migration lock exclusively and check the committed
// reference table (including inactive accounts) before requesting deletion.
export async function collectCourseFile(id:string):Promise<boolean>{
 if(!navigator.locks)return false;
 return navigator.locks.request(lockName(id),{ifAvailable:true},async lock=>{
  if(!lock)return false;
  return write(async table=>{
   if(await request(table.get(['file',id,'restore'])))return false;
   removeDocument(table,id);
   return true;
  });
 });
}

export async function sweepCourseFiles(referenced:(id:string)=>Promise<boolean>,all=false){
 if(!navigator.locks)return;
 let after:IDBValidKey=all?'':['pending'];
 const end:IDBValidKey=all?new Uint8Array():['pending',[]];
 for(;;){
  const range=IDBKeyRange.bound(after,end,true,true);
  const keys=await files('readonly',table=>request(table.getAllKeys(range,64)));
  for(const key of keys){
   const id=typeof key==='string'?key:Array.isArray(key)?key[1]:undefined;
   if(typeof id!=='string')continue;
   if(!await referenced(id))await collectCourseFile(id);
   else if(!all)await write(async table=>{table.delete(['pending',id])});
  }
  if(keys.length<64)return;
  after=keys.at(-1)!;
 }
}
