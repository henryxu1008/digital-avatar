import {createHash} from 'node:crypto';
import {Client} from 'minio';
import {fail} from './context.ts';

export const sha256=(input:Buffer|string)=>createHash('sha256').update(input).digest('hex');
const unavailable=()=>fail(503,'原件存储暂不可用，请核对后重试。');
const timeout=30_000;
function bounded<T>(work:Promise<T>){
 return new Promise<T>((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Resource storage timeout')),timeout);
  work.then(resolve,reject).finally(()=>clearTimeout(timer));
 });
}
type ObjectStorage={backend:string;bucket:string;client:Client};
let cached:{config:string;storage:ObjectStorage}|undefined;

// Private objects are 4 MiB slices, not public presigned URLs. A PG-only
// installation can back up every byte with its existing database archive.
// Record the destination on the manifest so a missing S3 configuration can
// never silently convert an existing object into a database-backed upload.
export function fileStorage(backend?:string):ObjectStorage|undefined{
 if(backend==='pg')return;
 const {TEACHING_FILES_S3_ENDPOINT:endpoint,TEACHING_FILES_S3_BUCKET:bucket,
  TEACHING_FILES_S3_ACCESS_KEY:accessKey,TEACHING_FILES_S3_SECRET_KEY:secretKey,TEACHING_FILES_S3_REGION:region}=process.env;
 if(!backend&&[endpoint,bucket,accessKey,secretKey,region].every(v=>v===undefined))return;
 if(!endpoint||!bucket||!accessKey||!secretKey)return unavailable();
 try{
  const url=new URL(endpoint),useSSL=url.protocol==='https:';
  if(!['http:','https:'].includes(url.protocol)||url.pathname!=='/'||url.username||url.password||url.search||url.hash)return unavailable();
  const id='s3:'+sha256(JSON.stringify([url.origin,bucket]));
  if(backend&&id!==backend)return unavailable();
  const config=sha256(JSON.stringify([id,accessKey,secretKey,region]));
  if(!cached||cached.config!==config){
   const client=new Client({endPoint:url.hostname,port:Number(url.port)||(useSSL?443:80),useSSL,pathStyle:true,
    accessKey,secretKey,region:region||undefined});
   cached={config,storage:{backend:id,bucket,client}};
  }
  return cached.storage;
 }catch{return unavailable()}
}
export function resourceObjectKey(iss:string,id:string,index:number){
 return 'resource-files/v1/'+sha256(iss)+'/'+id+'/'+index;
}
export async function storePart(store:ObjectStorage,iss:string,id:string,index:number,data:Buffer){
 try{
  await bounded(store.client.putObject(store.bucket,resourceObjectKey(iss,id,index),data,data.length,{'Content-Type':'application/octet-stream'}));
 }catch{return unavailable()}
}
export async function loadPart(store:ObjectStorage,iss:string,id:string,index:number,size:number){
 try{
  const stream=await bounded(store.client.getObject(store.bucket,resourceObjectKey(iss,id,index)));
  const timer=setTimeout(()=>stream.destroy(Error('Resource read timeout')),timeout);
  const parts:Buffer[]=[];
  let len=0;
  try{
   for await(const data of stream){
    len+=data.length;
    if(len>size)return unavailable();
    parts.push(data);
   }
   return Buffer.concat(parts,len);
  }finally{clearTimeout(timer);stream.destroy()}
 }catch{return unavailable()}
}
export async function purgeParts(store:ObjectStorage,iss:string,id:string,count:number){
 // Include the whole bounded range. A PUT might have succeeded just before
 // the process died, without committing its corresponding manifest row.
 const keys=Array.from({length:count},(_,i)=>resourceObjectKey(iss,id,i));
 try{
  const errors=await bounded(store.client.removeObjects(store.bucket,keys));
  if(errors.some(entry=>entry?.Error))return unavailable();
 }catch{return unavailable()}
}
