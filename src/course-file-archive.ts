import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {z} from 'zod';
import {fileKind,type MaterialAsset} from './course-file-meta.ts';
import {openCourseArchive,stageRestoredCourseFile,pinStoredCourseFile,type LocalDocument} from './course-file-store.ts';

const encoder=new TextEncoder(),block=32*1024;
const sectionLimit=128*1024*1024;
const metaSchema=z.strictObject({
 id:z.string().min(1).max(100),kind:z.enum(['pdf','docx','pptx','xlsx']),
 originalName:z.string().min(1).max(1024),size:z.int().positive().max(25*1024*1024),publishedAt:z.string()
}).refine(meta=>fileKind(meta.originalName)===meta.kind);
const sectionSchema=z.strictObject({
 label:z.string(),text:z.string(),rows:z.array(z.array(z.string()).max(100)).max(2000).optional()
});
const infoSchema=z.tuple([z.string().max(256),z.int().positive().nullable(),z.boolean().nullable(),z.int().min(0).max(100000)]);
function ensure(ok:unknown):asserts ok{
 if(!ok)throw Error('备份格式无效，未恢复。');
}
function validate<T>(schema:z.ZodType<T>,value:unknown){
 const result=schema.safeParse(value);
 ensure(result.success);
 return result.data;
}
function hashFor(meta:MaterialAsset,info:unknown){
 return sha256.create().update(encoder.encode(JSON.stringify([meta.id,meta.kind,meta.size,info])));
}
function sectionText(section:LocalDocument['sections'][number]){
 const {label,text,rows}=validate(sectionSchema,section);
 return JSON.stringify({label,text,rows});
}
async function* content(meta:MaterialAsset,doc:NonNullable<Awaited<ReturnType<typeof openCourseArchive>>>):AsyncGenerator<unknown[]>{
 const {blob,sections,pageCount,indexLimited}=doc;
 const info=validate(infoSchema,[blob.type,pageCount??null,indexLimited??null,doc.total]);
 ensure(blob.size===meta.size);
 const hash=hashFor(meta,info);
 yield ['course-info',meta.id,info];
 for(let offset=0;offset<blob.size;offset+=block){
  const bytes=new Uint8Array(await blob.slice(offset,offset+block).arrayBuffer());
  hash.update(bytes);
  yield ['course-bytes',meta.id,btoa(String.fromCharCode(...bytes))];
 }
 for await(const section of sections){
  const text=sectionText(section);
  if(text.length>sectionLimit)throw Error('单节课程资料过大，无法完成备份。请拆分工作表后重试。');
  hash.update(encoder.encode(text));
  yield ['course-section',meta.id,text.length];
  for(let offset=0;offset<text.length;offset+=block)yield ['course-text',meta.id,text.slice(offset,offset+block)];
 }
 yield ['course-end',meta.id,bytesToHex(hash.digest())];
}
export async function* exportCourseFile(meta:MaterialAsset):AsyncGenerator<unknown[]>{
 validate(metaSchema,meta);
 const doc=await openCourseArchive(meta.id);
 yield ['courseFile',meta,doc?'file':'missing'];
 if(doc)yield* content(meta,doc);
}

// IDs occur in frozen versions and historical citations as well as metadata.
// Never silently rebind a missing or conflicting original to a local file.
export async function importCourseFile(token:string,first:unknown[],next:()=>Promise<unknown[]>){
 ensure(first.length===3&&first[0]==='courseFile');
 const meta=validate(metaSchema,first[1]),target=meta.id;
 const existing=await pinStoredCourseFile(target,token);
 if(first[2]==='missing'){ensure(!existing);return {meta,target}}
 ensure(first[2]==='file');
 async function read(tag:string){
  const frame=await next();
  ensure(frame?.length===3&&frame[0]===tag&&frame[1]===target);
  return frame[2];
 }
 const info=validate(infoSchema,await read('course-info'));
 const [type,pageCount,indexLimited,total]=info;
 const hash=hashFor(meta,info),parts:Blob[]=[];
 for(let offset=0;offset<meta.size;offset+=block){
  const text=await read('course-bytes');
  ensure(typeof text==='string'&&text.length<=4*Math.ceil(block/3));
  const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  ensure(bytes.length===Math.min(block,meta.size-offset));
  hash.update(bytes);
  parts.push(new Blob([bytes]));
 }
 // The size budget is per decoded section, shared with the writer. Excel
 // shared strings can expand into many otherwise small worksheets.
 async function* sections(){
  for(let i=0;i<total;i++){
   const size=await read('course-section');
   ensure(typeof size==='number'&&Number.isSafeInteger(size)&&size>0&&size<=sectionLimit);
   let text='';
   while(text.length<size){
    const chunk=await read('course-text');
    ensure(typeof chunk==='string'&&chunk.length===Math.min(block,size-text.length));
    text+=chunk;
   }
   const section=validate(sectionSchema,JSON.parse(text));
   ensure(sectionText(section)===text);
   hash.update(encoder.encode(text));
   yield section;
  }
  const digest=await read('course-end');
  ensure(bytesToHex(hash.digest())===digest);
  if(existing){
   const doc=await openCourseArchive(target);
   ensure(doc);
   for await(const row of content(meta,doc))if(row[0]==='course-end')ensure(row[2]===digest);
  }
 }
 if(existing){
  for await(const _ of sections()){/* verify every incoming frame without changing the pinned file */}
 }else{
  await stageRestoredCourseFile(target,{blob:new Blob(parts,{type}),pageCount:pageCount??undefined,indexLimited:indexLimited??undefined},token,sections());
 }
 return {meta,target};
}
