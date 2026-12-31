import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,mkdir,open,readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import type {Pool} from 'pg';
import {filePartBytes} from '../../shared/resource-files.ts';
import {snapshot,inTransaction} from './db.ts';
import {fileStorage,loadPart,resourceObjectKey,sha256} from './resource-file-store.ts';

type Original={id:string;iss:string;size:number;sha256:string;backend:string;status:'uploading'|'ready'};
const mismatch=()=>{throw Error('Resource file archive does not match the teaching database')};
async function regular(path:string,size?:number){
 const stat=await lstat(path);
 if(!stat.isFile()||stat.nlink!==1||size!==undefined&&stat.size!==size)mismatch();
}

// The joint pilot backup freezes all writers and envelops every file in its
// existing independent manifest. This additional inventory binds the restored
// SQL references to exactly the original byte ranges, including pending parts.
// Its rows contain no display names, subjects, bucket URLs or credentials.
export async function resourceArchive(pool:Pool,root:string,mode:'capture'|'verify'){
 const folder=join(root,'resource-files'),manifest=join(folder,'inventory.ndjson');
 const digest=createHash('sha256');
 let count=0,objects=0,externalFiles=0;
 const inventory=await snapshot(pool,async c=>{
  const {rows:[tables]}=await c.query(`SELECT to_regclass('teaching.resource_files') AS files,
   to_regclass('teaching.resource_file_parts') AS parts,EXISTS(SELECT 1 FROM teaching.migrations WHERE version=38) AS installed`);
  if(!tables.installed&&!tables.files&&!tables.parts)return false;
  if(!tables.installed||!tables.files||!tables.parts)mismatch();
  await c.query(`DECLARE recovery_files NO SCROLL CURSOR FOR SELECT id,iss,size_bytes::int AS size,sha256,backend,status
   FROM teaching.resource_files WHERE status IN ('uploading','ready') ORDER BY iss COLLATE "C",id`);
  if(mode==='capture')await mkdir(folder,{mode:0o700});
  const output=mode==='capture'?await open(manifest,'wx',0o600):undefined;
  try{
   for(;;){
    const {rows}=await c.query<Original>('FETCH FORWARD 64 FROM recovery_files');
    if(!rows.length)break;
    for(const f of rows){
     count++;
     const {rows:parts}=await c.query<{i:number;sha256:string;external:boolean}>(`SELECT part_index AS i,sha256,bytes IS NULL AS external
      FROM teaching.resource_file_parts WHERE iss=$1 AND file_id=$2 ORDER BY part_index`,[f.iss,f.id]);
     const expected=Math.ceil(f.size/filePartBytes),external=f.backend!=='pg';
     if(external)externalFiles++;
     if(f.status==='ready'&&parts.length!==expected)mismatch();
     if(external&&!/^s3:[0-9a-f]{64}$/.test(f.backend))mismatch();
     const hash=createHash('sha256');
     for(const part of parts){
      if(part.i<0||part.i>=expected||part.external!==external)mismatch();
      const size=Math.min(filePartBytes,f.size-part.i*filePartBytes);
      let data:Buffer;
      if(external){
       const file=join(root,resourceObjectKey(f.iss,f.id,part.i));
       if(mode==='capture'){
        const store=fileStorage(f.backend);
        if(!store)throw Error('External storage is not configured');
        data=await loadPart(store,f.iss,f.id,part.i,size);
        await mkdir(dirname(file),{mode:0o700,recursive:true});
        await writeFile(file,data,{mode:0o600,flag:'wx'});
       }else{
        // Recovery MUST NOT silently read a live object when the archive is incomplete.
        await regular(file,size);
        data=await readFile(file);
       }
       objects++;
      }else{
       const {rows:[row]}=await c.query<{bytes:Buffer}>(`SELECT bytes FROM teaching.resource_file_parts
        WHERE iss=$1 AND file_id=$2 AND part_index=$3`,[f.iss,f.id,part.i]);
       data=row.bytes;
      }
      if(data.length!==size||sha256(data)!==part.sha256)mismatch();
      hash.update(data);
     }
     if(f.status==='ready'&&hash.digest('hex')!==f.sha256)mismatch();
     const line=JSON.stringify({school:sha256(f.iss),id:f.id,bytes:f.size,sha256:f.sha256,backend:f.backend,status:f.status,parts})+'\n';
     digest.update(line);
     if(output)await output.writeFile(line);
    }
   }
  }finally{await output?.close()}
  await c.query('CLOSE recovery_files');
  return true;
 });
 // An old release has no file tables or inventory. A rehearsal may add the
 // tables when upgrading its second database, which must still have zero files.
 if(inventory){
  if(mode==='verify'&&!count){
   const absent=await lstat(folder).then(()=>false,(error:NodeJS.ErrnoException)=>{
    if(error.code==='ENOENT')return true;
    throw error;
   });
   if(absent)return {count,objects,externalFiles};
  }
  await regular(manifest);
  const actual=createHash('sha256');
  for await(const data of createReadStream(manifest))actual.update(data);
  if(actual.digest('hex')!==digest.digest('hex'))mismatch();
 }
 return {count,objects,externalFiles};
}

// Use ONLY the second, newly restored database. Never rewrite the checkpoint
// copy or the source bucket. Every read uses local archive bytes, and the
// ordinary web role cannot change either storage column.
export async function materializeResourceArchive(pool:Pool,root:string){
 const {rows:[target]}=await pool.query('SELECT current_database() AS db');
 if(!/^originals_[a-f0-9]{32}$/.test(target.db))throw Error('Expected isolated originals restore target');
 const summary=await resourceArchive(pool,root,'verify');
 if(!summary.externalFiles)return;
 await inTransaction(pool,async c=>{
  await c.query('LOCK TABLE teaching.resource_files,teaching.resource_file_parts IN ACCESS EXCLUSIVE MODE');
  await c.query(`DECLARE restore_parts NO SCROLL CURSOR FOR
   SELECT p.iss,p.file_id,p.part_index,p.sha256 FROM teaching.resource_file_parts p
    JOIN teaching.resource_files f ON f.iss=p.iss AND f.id=p.file_id
    WHERE f.backend<>'pg' AND f.status IN ('uploading','ready')`);
  let copied=0;
  for(;;){
   const {rows}=await c.query<{iss:string;file_id:string;part_index:number;sha256:string}>('FETCH FORWARD 128 FROM restore_parts');
   if(!rows.length)break;
   for(const part of rows){
    const path=join(root,resourceObjectKey(part.iss,part.file_id,part.part_index));
    const bytes=await readFile(path);
    if(sha256(bytes)!==part.sha256)mismatch();
    const result=await c.query(`UPDATE teaching.resource_file_parts SET bytes=$4
     WHERE iss=$1 AND file_id=$2 AND part_index=$3 AND bytes IS NULL`,[part.iss,part.file_id,part.part_index,bytes]);
    if(result.rowCount!==1)mismatch();
    copied++;
   }
  }
  if(copied!==summary.objects)mismatch();
  await c.query('CLOSE restore_parts');
  await c.query("UPDATE teaching.resource_files SET backend='pg' WHERE backend<>'pg'");
 });
}
