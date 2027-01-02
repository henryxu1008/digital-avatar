import {noticeUploadPath} from '../../shared/school-notice-media.ts';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {z} from 'zod';
import {fileInitSchema,filePartBytes,fileStatusSchema,maxFileBytes,resourceFilesPath,
 type FileInfo,type FileStatus} from '../../shared/resource-files.ts';
import {resourcePath,resourceSchema,type Resource} from '../../shared/resource-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {schoolFetch,schoolSession} from '../school-session.ts';
import {downloadStudioFile} from '../studio-download.ts';
import {actorKey,base,request,TeachingError} from './client.ts';

// Only metadata is durable. A file selected after reopening must match the
// entire original, including parts already present on the server.
export const uploadSchema=z.strictObject({id:z.uuid(),body:fileInitSchema,fileId:z.uuid().optional()});
export type Upload=z.infer<typeof uploadSchema>;
type Progress=(phase:string,done:number,total:number)=>void;
export const fileBytes=(size:number)=>size>=1e6?(size/1e6).toFixed(2)+' MB':size>=1e3?(size/1e3).toFixed(1)+' KB':size+' B';

export async function checksum(file:Blob,signal:AbortSignal,progress?:Progress){
 const hash=sha256.create();
 for(let i=0;i<file.size;i+=filePartBytes){
  signal.throwIfAborted();
  const part=new Uint8Array(await file.slice(i,i+filePartBytes).arrayBuffer());
  signal.throwIfAborted();
  hash.update(part);
  progress?.('校验文件',i+part.length,file.size);
 }
 return bytesToHex(hash.digest());
}

async function checked(response:Response){
 if(!response.ok){
  const error=await response.json().catch(()=>undefined);
  throw new TeachingError(response.status,typeof error?.error==='string'?error.error:'文件服务暂时不可用。');
 }
 return response;
}

async function post(me:Me,suffix:string,signal:AbortSignal,part?:Uint8Array<ArrayBuffer>,start?:Upload,path=resourceFilesPath){
 const headers:Record<string,string>={'X-Teaching-Actor':actorKey(me),
  'Content-Type':part?'application/octet-stream':'application/json'};
 if(start)headers['Idempotency-Key']=start.id;
 if(part)headers['X-Part-Sha256']=bytesToHex(sha256(part));
 const response=await checked(await schoolFetch(base+path+suffix,{
  method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers,
  body:part??JSON.stringify(start?.body??{}),signal:AbortSignal.any([signal,AbortSignal.timeout(600000)]),
 }));
 return fileStatusSchema.parse(await response.json());
}

function verify(session:Upload,file:FileStatus){
 const {name,size,sha256,purpose}=session.body;
 if(session.fileId&&session.fileId!==file.fileId||file.name!==name||file.size!==size||file.sha256!==sha256||
  file.purpose!==purpose||file.partBytes!==filePartBytes)throw Error('Unexpected upload response');
 return file;
}

const uploadPath=(session:Upload)=>session.body.purpose==='announcement'?noticeUploadPath:resourceFilesPath;
export async function inspectUpload(me:Me,session:Upload,signal:AbortSignal){
 const file=session.fileId?await request(uploadPath(session)+'/'+session.fileId,fileStatusSchema,me,signal):
  await post(me,'',signal,undefined,session,uploadPath(session));
 return verify(session,file);
}

export async function cancelUpload(me:Me,session:Upload,signal:AbortSignal){
 const file=await inspectUpload(me,session,signal);
 if(file.status!=='uploading')return file;
 return verify(session,await post(me,'/'+file.fileId+'/cancel',signal,undefined,undefined,uploadPath(session)));
}

export async function upload(me:Me,file:File,purpose:FileStatus['purpose'],resume:Upload|undefined|((fresh:Upload)=>Promise<Upload>),signal:AbortSignal,
 progress:Progress,remember:(session:Upload)=>Promise<void>){
 if(!file.size||file.size>maxFileBytes)throw new TeachingError(400,'请选择非空且不超过 500 MB 的文件。');
 const body=fileInitSchema.safeParse({name:file.name,size:file.size,purpose,sha256:await checksum(file,signal,progress)});
 if(!body.success)throw new TeachingError(400,'文件名、类型或大小不符合当前资源的要求。');
 const fresh:Upload={id:crypto.randomUUID(),body:body.data};
 const session=typeof resume==='function'?await resume(fresh):resume??fresh;
 if(session.body.sha256!==body.data.sha256||session.body.name!==body.data.name||
   session.body.size!==body.data.size||session.body.purpose!==purpose)
  throw new TeachingError(400,'文件与上次上传的原件不一致，请重新选择。');
 await remember(session);
 signal.throwIfAborted();
 const state=await inspectUpload(me,session,signal);
 if(state.status!=='uploading')return state;
 const current={...session,fileId:state.fileId};
 if(!session.fileId)await remember(current);
 const chunks=Math.ceil(file.size/state.partBytes);
 const received=new Set(state.received);
 for(let i=0;i<chunks;i++){
  signal.throwIfAborted();
  if(received.has(i))continue;
  progress('上传分片',received.size,chunks);
  const part=new Uint8Array(await file.slice(i*state.partBytes,(i+1)*state.partBytes).arrayBuffer());
  const status=verify(current,await post(me,'/'+state.fileId+'/parts/'+i,signal,part,undefined,uploadPath(current)));
  if(status.status!=='uploading')return status;
  if(!status.received.includes(i))throw Error('Part not confirmed');
  received.add(i);
 }
 if(purpose==='announcement')return {...state,received:Array.from({length:chunks},(_,i)=>i)};
 progress('核对服务器原件',chunks,chunks);
 return verify(current,await post(me,'/'+state.fileId+'/complete',signal));
}

// A foreground identity recheck also cancels pending downloads. Never expose
// a bucket URL or rely on the owner-only upload endpoint for a shared file.
export async function readResourceBlob(me:Me,item:Resource,file:FileInfo,lifetime:AbortSignal){
 const signal=schoolSession?.guardRead(lifetime)??lifetime;
 const path=resourcePath+'/'+item.resourceId;
 const response=await checked(await schoolFetch(base+path+'/content?revision='+item.revision,{
  method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',
  headers:{'X-Teaching-Actor':actorKey(me)},signal:AbortSignal.any([signal,AbortSignal.timeout(600000)]),
 }));
 const blob=await response.blob();
 if(blob.size!==file.size||await checksum(blob,signal)!==file.sha256)
  throw new TeachingError(409,'下载原件与登记的大小或摘要不符，已停止保存。');
 const current=await request(path,resourceSchema,me,signal);
 if(current.revision!==item.revision||current.fileId!==file.fileId||!current.available&&!current.canEdit)
  throw new TeachingError(409,'资源已变化，已停止下载。请核对版本与授权。');
 signal.throwIfAborted();
 return blob;
}

export type SchoolOriginal={me:Me;resourceId:string;revision:number;courseId?:number;official?:boolean;file?:FileInfo};
export async function readSchoolOriginal(source:SchoolOriginal,fileId:string,lifetime:AbortSignal){
 const signal=schoolSession?.guardRead(lifetime)??lifetime;
 const {me,resourceId,revision}=source;
 if(source.courseId||source.official){
  const {courseId,file}=source;
  if(!file||file.fileId!==fileId)throw new TeachingError(409,'资料原件已更新。');
  const path=source.official?base+'/library-graphs/'+encodeURIComponent(resourceId)+'/originals/'+revision+'/'+fileId:
   base+'/courses/'+courseId+'/editions/'+encodeURIComponent(resourceId)+'/'+revision+'/'+fileId;
  const response=await checked(await schoolFetch(path,{credentials:'same-origin',redirect:'error',cache:'no-store',
   headers:{'X-Teaching-Actor':actorKey(me)},signal:AbortSignal.any([signal,AbortSignal.timeout(600000)])}));
  const blob=await response.blob();
  if(blob.size!==file.size||await checksum(blob,signal)!==file.sha256)throw new TeachingError(409,'附件与原件不一致。');
  signal.throwIfAborted();
  return blob;
 }
 const path=resourcePath+'/'+resourceId+'?revision='+revision;
 const current=()=>request(path,resourceSchema,me,signal);
 const item=await current();
 if(item.revision!==revision||!item.canEdit)throw new TeachingError(409,'资源已变化，请重新打开。');
 if(item.file?.fileId===fileId)return readResourceBlob(me,item,item.file,signal);
 const file=item.privateMeta?.kind==='note'&&item.privateMeta.files?.find(f=>f.fileId===fileId);
 if(!file)throw new TeachingError(404,'附件已失效。');
 const blob=await readOwnedOriginal(me,file,signal);
 if((await current()).revision!==revision)throw new TeachingError(409,'附件与原件不一致。');
 signal.throwIfAborted();
 return blob;
}

// The caller rechecks the current association after the private bytes arrive.
export async function readOwnedOriginal(me:Me,file:FileInfo,lifetime:AbortSignal){
 const signal=schoolSession?.guardRead(lifetime)??lifetime;
 const response=await checked(await schoolFetch(base+resourceFilesPath+'/'+file.fileId+'/content',{
  method:'GET',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'X-Teaching-Actor':actorKey(me)},
  signal:AbortSignal.any([signal,AbortSignal.timeout(600000)]),
 }));
 const blob=await response.blob();
 if(blob.size!==file.size||await checksum(blob,signal)!==file.sha256)
  throw new TeachingError(409,'附件与原件不一致。');
 signal.throwIfAborted();
 return blob;
}

export async function downloadResource(me:Me,item:Resource,file:FileInfo,lifetime:AbortSignal){
 const blob=await readResourceBlob(me,item,file,lifetime);
 lifetime.throwIfAborted();
 downloadStudioFile(blob,file.name);
}
