import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {
 fileInfoSchema,fileInitSchema,filePartBytes,fileStatusSchema,type FileInfo,type FileInit,type FileStatus,
} from '../../shared/resource-files.ts';
import {type Actor,fail,knowledgeAdmin} from './context.ts';
import {inTransaction,lockSchool,lockCapability} from './db.ts';
import {noticeAuthority} from './school-notice-authority.ts';
import {fileStorage,loadPart,purgeParts,sha256,storePart} from './resource-file-store.ts';

type Connection=Pool|PoolClient;
type Upload=FileInfo&{backend:string;status:FileStatus['status']};
const projection=`id AS "fileId",name,size_bytes::int AS size,sha256,purpose,backend,
 CASE WHEN status='uploading' AND expires_at<=now() THEN 'expired' ELSE status END AS status`;
const owner=(a:Actor)=>[a.iss,a.sub,a.role];
const owned='iss=$1 AND owner_id=$2 AND owner_role=$3';
const missing=()=>fail(404,'原件不存在或无权访问。');
const incomplete=()=>fail(409,'原件尚未就绪，请先核对上传状态。');
const partCount=(f:FileInfo)=>Math.ceil(f.size/filePartBytes);
const partSize=(f:FileInfo,i:number)=>Math.min(f.size-i*filePartBytes,filePartBytes);
function info({fileId,name,size,sha256,purpose}:Upload){
 return fileInfoSchema.parse({fileId,name,size,sha256,purpose});
}

async function authorize(c:PoolClient,actor:Actor,notice=false){
 if(notice)return noticeAuthority(c,actor,true);
 if(actor.role==='管理端'&&!knowledgeAdmin(actor))return lockCapability(c,actor,'skills:manage');
 await lockSchool(c,actor);
}
async function ownedFile(c:PoolClient,actor:Actor,id:string,notice=false){
 const {rows}=await c.query<Upload>(`SELECT ${projection} FROM teaching.resource_files
  WHERE ${owned} AND id=$4 FOR UPDATE`,[...owner(actor),id]);
 if(notice?rows[0]?.purpose!=='announcement':rows[0]?.purpose==='announcement'||actor.role==='管理端'&&!knowledgeAdmin(actor)&&rows[0]?.purpose!=='skill')return missing();
 return rows[0]??missing();
}
async function progress(c:PoolClient,iss:string,f:Upload):Promise<FileStatus>{
 const {rows}=await c.query<{part_index:number}>(`SELECT part_index FROM teaching.resource_file_parts
  WHERE iss=$1 AND file_id=$2 ORDER BY part_index`,[iss,f.fileId]);
 return fileStatusSchema.parse({...info(f),status:f.status,partBytes:filePartBytes,received:rows.map(row=>row.part_index)});
}

// Pending quota and creation share one transaction. Reserving the declared
// size serializes competing tabs and devices even before their first part.
function quota(){
 const limit=Number(process.env.TEACHING_FILES_QUOTA_BYTES??2_000_000_000);
 if(!Number.isSafeInteger(limit)||limit<1)fail(503,'原件配额配置无效。');
 return limit;
}
export async function beginResourceFile(pool:Pool,actor:Actor,key:string,body:FileInit,notice=false){
 const file=fileInitSchema.parse(body);
 if(notice!==(file.purpose==='announcement'))fail(403,'原件用途与上传入口不匹配。');
 if(!notice&&actor.role==='管理端'&&!(knowledgeAdmin(actor)?['knowledge','avatar','skill']:['skill']).includes(file.purpose))fail(403,'无权管理私人工作区。');
 const result=await inTransaction(pool,async c=>{
  await authorize(c,actor,notice);
  const who=owner(actor);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['resource-quota',...who])]);
  const {rows:[original]}=await c.query<Upload>(`SELECT ${projection} FROM teaching.resource_files
   WHERE ${owned} AND request_id=$4 FOR UPDATE`,[...who,key]);
  if(original){
   if(original.name!==file.name||original.size!==file.size||original.sha256!==file.sha256||original.purpose!==file.purpose)
    fail(409,'上传编号已用于其他文件。');
   return progress(c,actor.iss,original);
  }
  const {rows:[reserved]}=await c.query<{bytes:string}>(`SELECT coalesce(sum(size_bytes),0) AS bytes
   FROM teaching.resource_files WHERE ${owned} AND (status='ready' OR (status='uploading' AND expires_at>now()))`,who);
  if(Number(reserved.bytes)+file.size>quota())fail(409,'原件配额不足，请先取消未完成的上传。');
  const {rows:[created]}=await c.query<Upload>(`INSERT INTO teaching.resource_files
   (iss,owner_id,owner_role,request_id,id,name,size_bytes,sha256,purpose,backend)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${projection}`,
   [...who,key,randomUUID(),file.name,file.size,file.sha256,file.purpose,fileStorage()?.backend??'pg']);
  return progress(c,actor.iss,created);
 });
 // Reap old attempts only after successful authentication. A storage outage
 // leaves a durable cleanup marker and does not invalidate a new reservation.
 await cleanupResourceFiles(pool,actor.iss,2).catch(()=>undefined);
 return result;
}
export function getResourceUpload(pool:Pool,actor:Actor,fileId:string,notice=false){
 return inTransaction(pool,async c=>{
  await authorize(c,actor,notice);
  return progress(c,actor.iss,await ownedFile(c,actor,fileId,notice));
 });
}
function checkSignature(f:FileInfo,data:Buffer){
 const starts=(hex:string)=>data.subarray(0,hex.length/2).toString('hex')===hex;
 const riff=(kind:string)=>starts('52494646')&&data.toString('ascii',8,12)===kind;
 const ext=f.name.slice(f.name.lastIndexOf('.')+1).toLowerCase();
 const ok=()=>{
  switch(ext){
   case 'pdf':return data.subarray(0,1024).includes('%PDF-');
   case 'zip':case 'docx':case 'pptx':case 'xlsx':return starts('504b0304');
   case 'doc':case 'ppt':return starts('d0cf11e0a1b11ae1');
   case 'gif':return starts('474946383761')||starts('474946383961');
   case 'ogg':return starts('4f67675300');
   case 'webm':return starts('1a45dfa3')&&data.subarray(4,256).includes('webm');
   case 'mov':case 'm4a':case 'mp4':return data.toString('ascii',4,8)==='ftyp';
   case 'png':return starts('89504e470d0a1a0a');
   case 'jpg':case 'jpeg':return starts('ffd8ff');
   case 'webp':return riff('WEBP');
   case 'wav':return riff('WAVE');
   case 'mp3':return starts('494433')||(data.length>=2&&data[0]===255&&(data[1]&224)===224);
   default:return !data.subarray(0,4096).includes(0);
  }
 };
 if(!ok())fail(400,'原件内容与文件类型不符。');
}
export function putResourcePart(pool:Pool,actor:Actor,id:string,index:number,checksum:string,bytes:Buffer,notice=false){
 return inTransaction(pool,async c=>{
  await authorize(c,actor,notice);
  const file=await ownedFile(c,actor,id,notice);
  if(file.status==='expired'||file.status==='cancelled')return incomplete();
  if(!Number.isSafeInteger(index)||index<0||index>=partCount(file)||bytes.length!==partSize(file,index)||sha256(bytes)!==checksum)
   fail(400,'分片序号、长度或摘要不匹配。');
  const params=[actor.iss,id,index];
  const {rows:[old]}=await c.query<{sha256:string}>(`SELECT sha256 FROM teaching.resource_file_parts
   WHERE iss=$1 AND file_id=$2 AND part_index=$3`,params);
  if(old){
   if(old.sha256!==checksum)fail(409,'该序号已经保存了不同的分片。');
   return progress(c,actor.iss,file);
  }
  if(file.status!=='uploading')return incomplete();
  if(!index)checkSignature(file,bytes);
  const store=fileStorage(file.backend);
  if(store)await storePart(store,actor.iss,id,index,bytes);
  await c.query(`INSERT INTO teaching.resource_file_parts(iss,file_id,part_index,sha256,bytes)
   VALUES ($1,$2,$3,$4,$5)`,[...params,checksum,store?null:bytes]);
  await c.query("UPDATE teaching.resource_files SET expires_at=now()+interval '24 hours' WHERE iss=$1 AND id=$2",[actor.iss,id]);
  return progress(c,actor.iss,file);
 });
}

async function* parts(c:Connection,iss:string,file:Upload){
 const storage=fileStorage(file.backend),hash=createHash('sha256');
 for(let index=0;index<partCount(file);index++){
  const {rows:[part]}=await c.query<{sha256:string;bytes:Buffer|null}>(`SELECT sha256,bytes FROM teaching.resource_file_parts
   WHERE iss=$1 AND file_id=$2 AND part_index=$3`,[iss,file.fileId,index]);
  if(!part)return incomplete();
  const size=partSize(file,index);
  const data=storage?await loadPart(storage,iss,file.fileId,index,size):part.bytes;
  if(!data||data.length!==size||sha256(data)!==part.sha256)return fail(503,'原件分片校验失败。');
  hash.update(data);
  if(index===partCount(file)-1&&hash.digest('hex')!==file.sha256)fail(409,'整份原件摘要不匹配，请取消后重新上传。');
  yield data;
 }
}

export async function completeResourceFile(pool:Pool,actor:Actor,id:string){
 const initial=await inTransaction(pool,async c=>{
  await authorize(c,actor);
  const file=await ownedFile(c,actor,id);
  const status=await progress(c,actor.iss,file);
  if(file.status==='ready')return {ready:status};
  if(file.status!=='uploading'||status.received.length!==partCount(file))return incomplete();
  return {file};
 });
 if(initial.ready)return initial.ready;
 // Do not hold the school or manifest lock for a 500 MB hash pass. Accepted
 // slices cannot be replaced. Revalidate both authority and state at commit.
 for await(const _ of parts(pool,actor.iss,initial.file)){/* verify all bytes */}
 return inTransaction(pool,async c=>{
  await authorize(c,actor);
  const file=await ownedFile(c,actor,id);
  if(file.status==='ready')return progress(c,actor.iss,file);
  if(file.status!=='uploading')return incomplete();
  await c.query("UPDATE teaching.resource_files SET status='ready',expires_at=NULL WHERE iss=$1 AND id=$2",[actor.iss,id]);
  return progress(c,actor.iss,{...file,status:'ready'});
 });
}

// Close the session before deleting any objects. A crash or failed DELETE
// leaves expires_at set, permitting a later reaper to retry the same keys.
async function purge(pool:Pool,iss:string,id:string){
 return inTransaction(pool,async c=>{
  const {rows:[f]}=await c.query<Upload>(`SELECT ${projection} FROM teaching.resource_files
   WHERE iss=$1 AND id=$2 AND status IN ('expired','cancelled') AND expires_at IS NOT NULL FOR UPDATE SKIP LOCKED`,[iss,id]);
  if(!f)return false;
  const store=fileStorage(f.backend);
  if(store)await purgeParts(store,iss,id,partCount(f));
  await c.query('DELETE FROM teaching.resource_file_parts WHERE iss=$1 AND file_id=$2',[iss,id]);
  await c.query('UPDATE teaching.resource_files SET expires_at=NULL WHERE iss=$1 AND id=$2',[iss,id]);
  return true;
 });
}
export async function cleanupResourceFiles(pool:Pool,iss:string,limit=32){
 const {rows}=await pool.query<{id:string}>(`WITH due AS (
  SELECT iss,id FROM teaching.resource_files WHERE iss=$1 AND expires_at<=now()
  ORDER BY expires_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)
  UPDATE teaching.resource_files f SET status=CASE WHEN status='uploading' THEN 'expired' ELSE status END,
    expires_at=now()+interval '5 minutes' FROM due WHERE f.iss=due.iss AND f.id=due.id RETURNING f.id`,[iss,limit]);
 let cleaned=0;
 for(const {id} of rows)if(await purge(pool,iss,id))cleaned++;
 return cleaned;
}
export async function cancelResourceFile(pool:Pool,actor:Actor,id:string,notice=false){
 await inTransaction(pool,async c=>{
  await authorize(c,actor,notice);
  const file=await ownedFile(c,actor,id,notice);
  if(file.status==='ready')fail(409,'已完成的原件不能通过取消上传删除。');
  if(file.status==='uploading'||file.status==='expired')
   await c.query(`UPDATE teaching.resource_files SET status=$3,expires_at=now()
    WHERE iss=$1 AND id=$2 AND status='uploading'`,[actor.iss,id,file.status==='expired'?'expired':'cancelled']);
 });
 await purge(pool,actor.iss,id);
 return getResourceUpload(pool,actor,id,notice);
}

// An announcement upload remains expiring staging data until the publication commits.
// Caller holds the school and notice locks; a failed publication rolls back ready.
export async function promoteNoticeUpload(c:PoolClient,actor:Actor,id:string){
 const file=await ownedFile(c,actor,id,true);
 if(file.status!=='uploading')return incomplete();
 for await(const _ of parts(c,actor.iss,file)){/* verify every slice and whole original */}
 await c.query("UPDATE teaching.resource_files SET status='ready',expires_at=NULL WHERE iss=$1 AND id=$2",[actor.iss,id]);
}

// A generated image awaiting an original settlement is pinned but still
// unreadable. In a known rejection the ordinary upload reaper may reclaim
// it; an unknown debit retains the same original until reconciliation.
export async function generatedUpload(c:PoolClient,actor:Actor,pin:Pick<FileInfo,'fileId'|'name'|'size'|'sha256'>,op:'pin'|'release'|'deliver'){
 const f=await ownedFile(c,actor,pin.fileId);
 if(f.purpose!=='workspace'||f.status!=='uploading'||f.name!==pin.name||f.sha256!==pin.sha256||f.size!==pin.size)return incomplete();
 if(op!=='release')for await(const _ of parts(c,actor.iss,f)){/* verify all slices and actual SHA */ }
 const update=op==='pin'?"expires_at='infinity'":op==='release'?"expires_at=now()":"status='ready',expires_at=NULL";
 const sealed=op==='pin'?'':" AND expires_at='infinity'";
 const u=await c.query('UPDATE teaching.resource_files SET '+update+' WHERE iss=$1 AND id=$2'+sealed,[actor.iss,pin.fileId]);
 if(u.rowCount!==1)return incomplete();
}
export async function requireResourceFile(c:PoolClient,actor:Actor,fileId:string):Promise<FileInfo>{
 await authorize(c,actor);
 const {rows:[f]}=await c.query<Upload>(`SELECT ${projection} FROM teaching.resource_files
  WHERE ${owned} AND id=$4`,[...owner(actor),fileId]);
 if(!f||f.purpose==='announcement'||actor.role==='管理端'&&!knowledgeAdmin(actor)&&f.purpose!=='skill')return missing();
 if(f.status!=='ready')return incomplete();
 return info(f);
}
// These readers are internal to authorized resources. Cross-owner access must
// already have passed the caller's version, school and publication checks.
async function readyFile(c:Connection,iss:string,id:string){
 const {rows:[file]}=await c.query<Upload>(`SELECT ${projection} FROM teaching.resource_files
  WHERE iss=$1 AND id=$2 AND status='ready'`,[iss,id]);
 return file??missing();
}
export async function resourceFileInfo(c:Connection,iss:string,fileId:string){
 return info(await readyFile(c,iss,fileId));
}
export async function* openResourceFile(c:Connection,iss:string,fileId:string){
 yield* parts(c,iss,await readyFile(c,iss,fileId));
}
export const readResourceFile=openResourceFile;
