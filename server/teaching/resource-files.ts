import {createRoute,type OpenAPIHono,z} from '@hono/zod-openapi';
import type {Context} from 'hono';
import type {Pool} from 'pg';
import {teachingBase} from '../../shared/request-limits.mjs';
import {fileDigestSchema,fileInitSchema,fileStatusSchema,resourceFilesPath,type FileInfo} from '../../shared/resource-files.ts';
import {noticeUploadPath} from '../../shared/school-notice-media.ts';
import {type Actor} from './context.ts';
import {inTransaction} from './db.ts';
import {
 beginResourceFile,cancelResourceFile,completeResourceFile,getResourceUpload,openResourceFile,putResourcePart,requireResourceFile,
} from './resource-uploads.ts';
export {cleanupResourceFiles,openResourceFile,readResourceFile,requireResourceFile,resourceFileInfo} from './resource-uploads.ts';

const headers=z.object({'x-teaching-actor':z.string().min(1)});
const params=z.object({fileId:z.uuid()});
const json=<T extends z.ZodType>(schema:T)=>({'application/json':{schema}});
const problem={description:'Request failed',content:json(z.object({error:z.string()}))};
const errors={400:problem,401:problem,403:problem,404:problem,409:problem,413:problem,503:problem};
const responses={200:{description:'Upload status',content:json(fileStatusSchema)},...errors};
const binary={'application/octet-stream':{schema:{type:'string' as const,format:'binary'}}};

type Env={Variables:{actor:Actor}};

export function registerResourceFiles(app:OpenAPIHono<Env,{},typeof teachingBase>,pool:Pool,notice=false){
 const path=notice?noticeUploadPath:resourceFilesPath,file=path+'/{fileId}';
 app.openapi(createRoute({method:'post',path,request:{
  headers:headers.extend({'idempotency-key':z.uuid()}),body:{required:true,content:json(fileInitSchema)},
 },responses}),async c=>c.json(await beginResourceFile(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],c.req.valid('json'),notice),200));
 app.openapi(createRoute({method:'get',path:file,request:{headers,params},responses}),
  async c=>c.json(await getResourceUpload(pool,c.get('actor'),c.req.valid('param').fileId,notice),200));
 app.openapi(createRoute({method:'post',path:file+'/parts/{index}',request:{
  headers:headers.extend({'x-part-sha256':fileDigestSchema}),
  params:params.extend({index:z.string().regex(/^(0|[1-9][0-9]{0,2})$/)}),body:{required:true,content:binary},
 },responses}),async c=>{
  const {fileId,index}=c.req.valid('param');
  const bytes=Buffer.from(await c.req.arrayBuffer());
  return c.json(await putResourcePart(pool,c.get('actor'),fileId,Number(index),c.req.valid('header')['x-part-sha256'],bytes,notice),200);
 });
 for(const op of ['complete','cancel'] as const){
  if(notice&&op==='complete')continue;
  app.openapi(createRoute({method:'post',path:file+'/'+op,request:{headers,params,
   body:{required:true,content:json(z.strictObject({}))}},responses}),async c=>{
   const a=c.get('actor'),id=c.req.valid('param').fileId;
   return c.json(op==='complete'?await completeResourceFile(pool,a,id):await cancelResourceFile(pool,a,id,notice),200);
  });
 }
 if(notice)return; // No owner-only download or independent completion for announcement originals.
 app.openapi(createRoute({method:'get',path:file+'/content',request:{headers,params},
  responses:{200:{description:'Private original',content:binary},...errors}}),async c=>{
  const {fileId}=c.req.valid('param'),actor=c.get('actor');
  const check=()=>inTransaction(pool,client=>requireResourceFile(client,actor,fileId));
  return downloadResourceFile(c,pool,actor,fileId,check);
 });
}

export async function downloadResourceFile(c:Context,pool:Pool,actor:Actor,fileId:string,check:()=>Promise<FileInfo>){
 const authorize=async()=>{
  const file=await check();
  if(file.fileId!==fileId)throw Error('File reference changed');
  return file;
 };
 const original=await authorize();
 const iterator=openResourceFile(pool,actor.iss,fileId);
 // Verify the first part before committing HTTP 200. Never buffer an entire
 // textbook. Revocation during a large download stops subsequent slices.
 let first=await iterator.next();
 c.header('Content-Type','application/octet-stream');
 c.header('Content-Length',String(original.size));
 c.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(original.name).replace(/['()*]/g,
  char=>'%'+char.charCodeAt(0).toString(16).toUpperCase()));
 return c.body(new ReadableStream<Uint8Array>({
  async pull(controller){
   const part=first.done?await iterator.next():first;
   first={done:true,value:undefined};
   if(part.done){controller.close();return}
   await authorize();
   controller.enqueue(part.value);
  },
  async cancel(){await iterator.return(undefined)},
 }),200);
}
