import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import test from 'node:test';
import {fileInitSchema,filePartBytes,maxFileBytes,resourceFilesPath as base} from '../shared/resource-files.ts';
import {teachingBase,teachingLimits,requestBytes} from '../shared/request-limits.mjs';
import {cleanupResourceFiles,openResourceFile} from '../server/teaching/resource-files.ts';
import {contend} from './teaching-postgres.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

// Isolate the HTTP child from any configured external bucket and quota.
for(const key of Object.keys(process.env))if(key.startsWith('TEACHING_FILES_'))delete process.env[key];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const file=bytes=>({name:'教师复核材料.txt',purpose:'knowledge',size:bytes.length,sha256:hash(bytes)});
const actor='S001',other='S002';
const path=id=>base+'/'+id;
const success=({status,data})=>{assert.equal(status,200,status===200?undefined:JSON.stringify(data));return data};

test('4 MiB binary parts preserve existing teaching limits and enforce file metadata',()=>{
 const text=file(Buffer.from('说明'));
 for(const size of [25*1024**2-1,25*1024**2,25*1024**2+1,500_000_000])assert.ok(fileInitSchema.safeParse({...text,size}).success);
 for(const patch of [{size:0},{size:500_000_001},{size:0.5},{name:'../foo.md'},{name:'C:\\foo.md'},
  {name:'a.exe'},{name:'a.pdf',purpose:'skill'},{name:'a.txt',backend:'s3'},{sha256:'bad'},{name:'a.txt\0.md'}])
  assert.equal(fileInitSchema.safeParse({...text,...patch}).success,false);
 assert.equal(filePartBytes,4*1024**2);
 assert.equal(maxFileBytes,500_000_000);
 assert.equal(requestBytes(teachingBase+path(randomUUID())+'/parts/1'),filePartBytes);
 assert.equal(requestBytes(teachingBase+'/avatars'),teachingLimits.work);
 assert.equal(requestBytes(teachingBase+'/courses/3/experiments/submissions'),30*1024**2);
});

test('originals use the production HTTP stack, database recovery and current school authorization',async t=>{
 const {origin,authorization,env,request,restart,pool}=await teachingTestServer(t,{browser:false});
 const status=(id,user=actor)=>request(user,path(id));
 const complete=(id,user=actor)=>request(user,path(id)+'/complete',{body:{}});
 const cancel=(id,user=actor)=>request(user,path(id)+'/cancel',{body:{}});
 const download=(id,user=actor)=>request(user,path(id)+'/content',{binary:true});
 const begin=(body,key=randomUUID(),user=actor)=>request(user,base,{key,body});
 async function put(id,index,bytes,user=actor,checksum=hash(bytes),type='application/octet-stream'){
  const response=await fetch(origin+teachingBase+path(id)+'/parts/'+index,{
   method:'POST',headers:{authorization:authorization(user),'content-type':type,'x-part-sha256':checksum,
    'x-teaching-actor':encodeURIComponent(JSON.stringify([env.SKILL_SESSION_ISSUER,user,'学生端']))},body:bytes,
  });
  return {status:response.status,data:await response.json()};
 }
 let saved;
 await t.test('concurrent idempotent start, duplicate part, wrong length, whole digest and file signature',async()=>{
  const bytes=Buffer.from('原始资料'),body=file(bytes),key=randomUUID();
  const [a,b]=await contend(pool,'LOCK TABLE teaching.resource_files IN SHARE MODE',[()=>begin(body,key),()=>begin(body,key)]);
  assert.deepEqual(success(a),success(b));
  const id=a.data.fileId;
  assert.equal((await begin({...body,name:'other.txt'},key)).status,409);
  assert.equal((await begin({...body,size:maxFileBytes+1})).status,400);
  assert.equal((await complete(id)).status,409);
  assert.equal((await put(id,0,Buffer.from('短'))).status,400);
  assert.equal((await put(id,1,bytes)).status,400);
  assert.equal((await put(id,0,bytes,actor,hash('invalid'))).status,400);
  assert.equal((await put(id,0,bytes,actor,body.sha256,'application/json')).status,400);
  assert.equal((await put(id,0,Buffer.alloc(filePartBytes+1,'a'))).status,413);
  const [p,q]=await Promise.all([put(id,0,bytes),put(id,0,bytes)]);
  assert.deepEqual(success(p),success(q));
  assert.deepEqual(p.data.received,[0]);
  assert.equal((await put(id,0,Buffer.alloc(bytes.length,'a'))).status,409);
  const [r,s]=await Promise.all([complete(id),complete(id)]);
  assert.deepEqual(success(r),success(s));
  assert.equal(r.data.status,'ready');
  assert.deepEqual(success(await put(id,0,bytes)),r.data);
  assert.equal((await cancel(id)).status,409);
  const response=await download(id);
  assert.deepEqual(success(response),bytes);
  assert.equal(response.cache,'no-store');
  assert.match(response.headers.get('content-disposition'),/^attachment;/);
  assert.equal(response.headers.get('content-type'),'application/octet-stream');
  saved=id;
  const wrong=success(await begin({...body,sha256:hash('different')})).fileId;
  success(await put(wrong,0,bytes));
  assert.equal((await complete(wrong)).status,409);
  assert.equal((await download(wrong)).status,409);
  assert.equal(success(await cancel(wrong)).status,'cancelled');
  assert.deepEqual(success(await cancel(wrong)).received,[]);
  const fake=success(await begin({...body,name:'fake.pdf'})).fileId;
  assert.equal((await put(fake,0,bytes)).status,400);
  await cancel(fake);
  await assert.rejects(pool.query('DELETE FROM teaching.resource_file_parts WHERE file_id=$1',[id]),/Retained resource part/);
 });
 await t.test('files either side of the old preview cap resume after process restart, including out-of-order writes',async()=>{
  for(const size of [25*1024**2-1,25*1024**2,25*1024**2+1]){
   const bytes=Buffer.alloc(size,97),body=file(bytes),key=randomUUID();
   const id=success(await begin(body,key)).fileId;
   const slices=Math.ceil(size/filePartBytes);
   const part=i=>put(id,i,bytes.subarray(i*filePartBytes,(i+1)*filePartBytes));
   success(await part(slices-1));
   if(size===25*1024**2+1)await restart();
   assert.deepEqual(success(await begin(body,key)).received,[slices-1]);
   assert.equal((await download(id)).status,409);
   for(let i=0;i<slices-1;i++)success(await part(i));
   assert.equal(success(await complete(id)).status,'ready');
   const original=success(await download(id));
   assert.equal(original.length,size);
   assert.equal(hash(original),body.sha256);
  }
 });
 await t.test('reserved bytes count toward quota; expiry and cancellation release the reservation',async()=>{
  const bytes=Buffer.from('unfinished'),part=file(bytes);
  const pending=success(await begin(part)).fileId;
  success(await put(pending,0,bytes));
  await pool.query("UPDATE teaching.resource_files SET expires_at=now()-interval '1 second' WHERE id=$1",[pending]);
  assert.equal(success(await status(pending)).status,'expired');
  assert.equal((await complete(pending)).status,409);
  assert.equal((await put(pending,0,bytes)).status,409);
  assert.equal(await cleanupResourceFiles(pool,env.SKILL_SESSION_ISSUER),1);
  assert.deepEqual(success(await status(pending)).received,[]);
  const reserved={...part,size:maxFileBytes};
  const ids=[];
  for(let n=0;n<3;n++)ids.push(success(await begin(reserved)).fileId);
  const responses=await Promise.all([begin({...reserved,size:300_000_000}),begin({...reserved,size:300_000_000})]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  ids.push(responses.find(r=>r.status===200).data.fileId);
  assert.equal((await begin(reserved)).status,409);
  success(await cancel(ids.shift()));
  ids.push(success(await begin(reserved)).fileId);
  for(const id of ids)success(await cancel(id));
 });
 await t.test('other accounts and a revoked owner cannot resume, finalize, cancel or download',async()=>{
  const bytes=Buffer.from('private');
  const pending=success(await begin(file(bytes))).fileId;
  const denied=async user=>{
   for(const r of await Promise.all([status(saved,user),download(saved,user),put(pending,0,bytes,user),
    cancel(pending,user),complete(pending,user)]))assert.equal(r.status,404);
  };
  await denied(other);
  const roster=teachingSnapshot(2);
  roster.accounts.find(a=>a.id===actor).enabled=false;
  await replaceRoster(pool,roster);
  await denied(actor);
  assert.equal((await begin(file(bytes))).status,404);
  const read=async()=>{for await(const _ of openResourceFile(pool,'different-school',saved))assert.fail()};
  await assert.rejects(read(),e=>e.status===404);
 });
});
