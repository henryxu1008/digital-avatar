// Run with node --experimental-strip-types tests/resource-files-s3.mjs <approved-minio-image> [--large].
// Only the isolated Testcontainer is used. No supplied bucket or credentials.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';
import test from 'node:test';
import {clearFileConfig,isolatedMinio} from './resource-files-minio.mjs';
import {materializeResourceArchive,resourceArchive} from '../server/teaching/resource-recovery.ts';
import {createTeachingApp} from '../server/teaching/api.ts';
import {beginResourceFile,putResourcePart,completeResourceFile,openResourceFile,
 cancelResourceFile,cleanupResourceFiles} from '../server/teaching/resource-uploads.ts';
import {sha256} from '../server/teaching/resource-file-store.ts';
import {filePartBytes,maxFileBytes} from '../shared/resource-files.ts';
import {migrate} from '../server/teaching/db.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';

const image=process.argv[2];
if(!image||image.startsWith('-'))throw Error('Pass the local MinIO test image as the first argument.');
const sampleBytes=process.argv.includes('--large')?maxFileBytes:25*1024*1024+1;
const sample=Buffer.alloc(filePartBytes,'a');
function* chunks(){
 for(let i=0;i<sampleBytes;i+=sample.length)yield sample.subarray(0,Math.min(sampleBytes-i,sample.length));
}
const hash=createHash('sha256');
for(const part of chunks())hash.update(part);
const file={purpose:'knowledge',name:'测试教材.txt',size:sampleBytes,sha256:hash.digest('hex')};
const status=expected=>e=>e.status===expected;
test('private MinIO upload, receipt replay, recovery, corruption detection and abandoned part cleanup',async t=>{
 const {pool,container}=await teachingDatabase(t);
 await migrate(pool);
 await seedTeaching(pool);
 const actor={iss:teachingSnapshot().iss,sub:'S001',role:'学生端',courseIds:[]};
 const {client,bucket}=await isolatedMinio(t,image);
 const list=async()=>{
  const objects=[];
  for await(const item of client.listObjectsV2(bucket,'',true))objects.push(item.name);
  return objects;
 };
 const key=randomUUID();
 const {fileId}=await beginResourceFile(pool,actor,key,file);
 let n=0;
 for(const bytes of chunks()){
  const part=()=>putResourcePart(pool,actor,fileId,n,sha256(bytes),bytes);
  const ack=await part();
  if(n===0){
   assert.deepEqual(await part(),ack);
   assert.deepEqual(await beginResourceFile(pool,actor,key,file),ack);
  }
  n++;
 }
 const metadata=await pool.query('SELECT count(*)::int AS n,count(bytes)::int AS buffered FROM teaching.resource_file_parts');
 assert.deepEqual(metadata.rows[0],{n,buffered:0});
 const original=await list();
 assert.equal(original.length,n);
 assert.ok(original.every(key=>!key.includes('S001')&&!key.includes(file.name)));
 const complete=()=>completeResourceFile(pool,actor,fileId);
 const done=await complete();
 assert.equal(done.status,'ready');
 assert.deepEqual(await complete(),done);
 async function download(){
  const digest=createHash('sha256');
  let bytes=0;
  for await(const piece of openResourceFile(pool,actor.iss,fileId)){
   assert.ok(piece.length<=filePartBytes);
   digest.update(piece);
   bytes+=piece.length;
  }
  return {bytes,sha256:digest.digest('hex')};
 }
 assert.deepEqual(await download(),{bytes:file.size,sha256:file.sha256});
 t.diagnostic(JSON.stringify({bytes:sampleBytes,parts:n,verified:true}));
 process.env.TEACHING_FILES_S3_BUCKET='wrong-destination';
 await assert.rejects(download(),status(503));
 process.env.TEACHING_FILES_S3_BUCKET=bucket;
 const retry=await beginResourceFile(pool,actor,randomUUID(),file);
 await putResourcePart(pool,actor,retry.fileId,0,sha256(sample),sample);
 assert.equal((await list()).length,n+1);
 // A process could die between object PUT and the metadata commit.
 const pendingKey=(await list()).find(name=>name.includes('/'+retry.fileId+'/'));
 await client.putObject(bucket,pendingKey.slice(0,-1)+'1',sample);
 assert.equal((await list()).length,n+2);
 await cancelResourceFile(pool,actor,retry.fileId);
 assert.deepEqual(await list(),original);
 const abandoned=await beginResourceFile(pool,actor,randomUUID(),file);
 await putResourcePart(pool,actor,abandoned.fileId,0,sha256(sample),sample);
 await pool.query("UPDATE teaching.resource_files SET expires_at=now()-interval '1 day' WHERE id=$1",[abandoned.fileId]);
 assert.equal(await cleanupResourceFiles(pool,actor.iss),1);
 assert.deepEqual(await list(),original);
 const first=original.find(name=>name.endsWith('/0'));
 const root=await mkdtemp(join(tmpdir(),'resource-archive-'));
 t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
 const archive=await resourceArchive(pool,root,'capture');
 assert.equal(archive.objects,n);
 assert.equal(archive.externalFiles,1);
 assert.equal(archive.count,1);
 await client.putObject(bucket,first,Buffer.alloc(filePartBytes,'b'));
 await assert.rejects(download(),status(503));
 await client.removeObject(bucket,first);
 await assert.rejects(download(),status(503));
 clearFileConfig();
 assert.deepEqual(await resourceArchive(pool,root,'verify'),archive);
 // Even if the staged object is the correct length and the SQL dump is
 // complete, a different archive generation cannot silently pass recovery.
 await writeFile(join(root,first),Buffer.alloc(filePartBytes,'b'));
 await assert.rejects(resourceArchive(pool,root,'verify'),/does not match/);
 await writeFile(join(root,first),sample);
 if(!process.argv.includes('--large')){
  // The exact rollback copy must never be rewritten. Only an isolated second
  // restore may serve S3 originals directly from the database.
  await assert.rejects(materializeResourceArchive(pool,root),/isolated originals/);
  const restored='originals_'+randomUUID().replaceAll('-','');
  const script='/tmp/teaching-archive.sh';
  await container.copyContentToContainer([{target:script,content:await readFile(new URL('../deploy/teaching-archive.sh',import.meta.url),'utf8')}]);
  for(const [op,db] of [['backup',container.getDatabase()],['restore',restored]]){
   const copy=await container.exec(['sh',script,op,db,'/tmp/teaching-dump'],{env:{PGUSER:container.getUsername()}});
   assert.equal(copy.exitCode,0,copy.output);
  }
  const url=new URL(container.getConnectionUri());
  url.pathname='/'+restored;
  const target=new Pool({connectionString:url.href});
  try{
   await materializeResourceArchive(target,root);
   const app=createTeachingApp(target,()=>actor,'https://school.test');
   const reply=await app.request('/api/teaching/v1/resource-files/'+fileId+'/content',{
    headers:{'X-Teaching-Actor':encodeURIComponent(JSON.stringify([actor.iss,actor.sub,actor.role]))},
   });
   assert.equal(reply.status,200);
   assert.equal(sha256(Buffer.from(await reply.arrayBuffer())),file.sha256);
  }finally{await target.end()}
  assert.equal((await pool.query('SELECT count(bytes)::int AS n FROM teaching.resource_file_parts')).rows[0].n,0);
  t.diagnostic('Original HTTP download verified from a separate restored database after source object removal');
 }
});
