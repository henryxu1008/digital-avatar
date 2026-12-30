import {reserveOperation} from './operation-receipt.ts';
import {update} from 'idb-keyval';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import type {Me} from '../shared/teaching-api.ts';
import type {FilePurpose} from '../shared/resource-files.ts';
import {type ResourceCommand,resourceCommandSchema} from '../shared/resource-api.ts';
import {type AvatarCommand,avatarCommandSchema} from '../shared/avatar-api.ts';
import {libraryReceiptSchema,libraryPath,saveLibrarySchema,type SaveLibrary} from '../shared/library-api.ts';
import {actorKey,request,TeachingError} from './remote-teaching/client.ts';
import {teachingDrafts} from './remote-teaching/draft-store.ts';
import {upload,type Upload,uploadSchema} from './remote-teaching/resource-transfers.ts';
import {resourceResult} from './remote-teaching/resource-journal.ts';
import {avatarResult} from './remote-teaching/avatar-journal.ts';

function key(me:Me,operation:string,command:unknown){
 const digest=bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(command))));
 return 'upstream-assets/v1/'+actorKey(me)+'/'+operation+'/'+digest;
}

// Re-selecting the same original on a device resumes the same upload. The
// actor, purpose, name, length and full file hash all participate in the key.
// Persist no file bytes here. The upload service owns all completed parts.
export async function uploadOriginal(me:Me,file:File,purpose:FilePurpose,signal:AbortSignal){
 let scope='';
 const choose=async(fresh:Upload)=>{
  scope=key(me,'upload',fresh.body);
  let chosen=fresh;
  await update<Upload>(scope,old=>chosen=old?uploadSchema.parse(old):fresh,teachingDrafts);
  return chosen;
 };
 const remember=async(session:Upload)=>{
  await update<Upload>(scope,old=>{
   if(!old||old.id!==session.id)throw Error('上传记录已变化，请重新选择原件。');
   return old.fileId?old:session;
  },teachingDrafts);
 };
 const state=await upload(me,file,purpose,choose,signal,()=>{},remember);
 if(state.status!=='ready'){
  await update<Upload|undefined>(scope,old=>old?.fileId===state.fileId?undefined:old,teachingDrafts);
  throw Error('原件上传已过期，请重新选择。');
 }
 return state;
}

export type AssetReadback={signal:AbortSignal;finish?:()=>Promise<void>};
async function run<T>(me:Me,operation:string,command:unknown,send:(id:string,check:boolean)=>Promise<T>,readback?:AssetReadback){
 const started=Date.now(),scope=key(me,operation,command);
 const {id,prior,confirm:finish}=await reserveOperation(scope,started);
 const confirm=async(value:T)=>{
  // Keep the key pending until the upstream page has read its server projection.
  // A failed refresh after a committed create must recover this same record.
  if(readback)readback.finish=finish;
  else await finish();
  return value;
 };
 if(prior){
  try{return await confirm(await send(id,true))}
  catch(e){if(!(e instanceof TeachingError&&e.status===404))throw e}
 }
 try{return await confirm(await send(id,false))}
 catch(e){
  if(e instanceof TeachingError&&e.status<500)throw e;
  try{return await confirm(await send(id,true))}catch{throw e}
 }
}
export function writeAsset(me:Me,input:ResourceCommand,context:AbortSignal|AssetReadback){
 const readback='signal' in context?context:undefined;
 const signal='signal' in context?context.signal:context;
 const command=resourceCommandSchema.parse(input);
 return run(me,'resource',command,(id,check)=>resourceResult(me,{id,command},check,signal),readback);
}
export function writeAvatar(me:Me,input:AvatarCommand,readback:AssetReadback){
 const command=avatarCommandSchema.parse(input);
 return run(me,'avatar',command,(id,check)=>avatarResult(me,{id,command},check,readback.signal),readback);
}
export function writeLibrary(me:Me,libraryId:string|undefined,input:SaveLibrary,readback:AssetReadback){
 const body=saveLibrarySchema.parse(input);
 const command=libraryId?{kind:'save' as const,libraryId,body}:{kind:'create' as const,body};
 return run(me,'library',command,async(id,check)=>{
  const path=libraryPath+(check?'/receipts/'+id:libraryId?'/'+libraryId:'');
  const result=await request(path,libraryReceiptSchema,me,readback.signal,check?undefined:{id,command});
  if(result.requestId!==id||result.revision!==body.expectedRevision+(body.reindex?0:1)||libraryId&&result.libraryId!==libraryId)
   throw Error('知识库保存回执与原请求不匹配。');
  return result;
 },readback);
}
