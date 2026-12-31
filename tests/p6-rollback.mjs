// Requires local Git history and Docker. Never loads a configured site.
import assert from 'node:assert/strict';
import {releaseDirectory} from './p6-release.mjs';
import {copyFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {Pool} from 'pg';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {migrate} from '../server/teaching/db.ts';
import {loadRedis} from './p6-load-redis.mjs';
import {startWeb} from './p6-load-market.mjs';

const shared=process.argv.includes('--shared');
const release=shared?'608259b9baebe153f98b02ea949e5e8ee43b1cc8':'3af09b7a32ad4cc58011ad6e54f8f22b2be30a5a';
async function oldCode(t){
 const dir=await releaseDirectory(t,release);
 await mkdir(join(dir,'tests'));
 const worker=join(dir,'tests','p6-load-web.mjs');
 await copyFile(new URL('./p6-load-web.mjs',import.meta.url),worker);
 return worker;
}

test('P6 switch between isolated releases, reject rollback after the first new write',async testContext=>{
 const cleanup=[],t={after:f=>cleanup.unshift(f)};
 testContext.after(async()=>{
  const errors=[];
  for(const close of cleanup)try{await close()}catch(e){errors.push(e)}
  if(errors.length)throw new AggregateError(errors);
 });
 const worker=await oldCode(t);
 const {pool:admin,connectionString}=await teachingDatabase(t);
 const url=db=>new URL('/'+db,connectionString).href;
 await admin.query('CREATE DATABASE previous');
 const source=new Pool({connectionString:url('previous')});
 const roster=teachingSnapshot();
 let ids;
 try{
  await installTeachingRelease(t,source,shared?47:46);
  ids=await replaceRoster(source,roster);
 }finally{await source.end()}
 await admin.query('CREATE DATABASE candidate TEMPLATE previous');
 const previous=new Pool({connectionString:url('previous')}),candidate=new Pool({connectionString:url('candidate')});
 t.after(()=>Promise.all([previous.end(),candidate.end()]));
 const frozen=await databaseCheckpoint(previous);
 await verifyCheckpoint(candidate,frozen,{requireAccess:true});
 await migrate(candidate);
 if(shared)await (await import('../server/shared-import.mjs')).initializeShared(candidate,roster.iss);
 const [courseId,otherCourseId]=roster.courses.map(c=>ids.get(c.externalId));
 const origin='https://rollback.invalid';
 async function boot(name,worker){
  const {env:store}=await loadRedis(t);
  const env={...store,...(shared&&name==='candidate'?{PLATFORM_SHARED_STATE:'postgres'}:{}),SKILL_SESSION_ISSUER:roster.iss,TEACHING_DATABASE_URL:url(name),
   PLATFORM_ORIGIN:origin,SKILL_ALLOWED_ORIGIN:origin,SKILL_SESSION_SECRET:randomUUID(),
   SKILL_SESSION_AUDIENCE:'p6',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()};
  return startWeb(t,name,{worker,env,model:{url:'http://127.0.0.1:1'},courseId,otherCourseId});
 }
 const old=await boot('previous',worker),next=await boot('candidate');
 const probe=node=>node.request('S001','/me');
 const before=await probe(old);
 assert.equal(before.status,200);
 const after=await probe(next);
 assert.equal(after.status,200);
 assert.deepEqual(after.data,before.data);
 const upgraded=await databaseCheckpoint(candidate);
 // Traffic is frozen in this fixture. Never use the DB check alone to
 // authorize a real site rollback with mutable Redis, SQLite or S3.
 async function switchBack(){
  await verifyCheckpoint(candidate,upgraded,{requireAccess:true});
  await verifyCheckpoint(previous,frozen,{requireAccess:true});
  assert.deepEqual((await probe(old)).data,before.data);
 }
 await switchBack();
 assert.equal((await probe(next)).status,200);
 const disabled=teachingSnapshot(2);
 disabled.accounts.find(a=>a.id==='S001').enabled=false;
 await replaceRoster(candidate,disabled);
 const denied=await probe(next);
 assert.equal(denied.status,404); // same non-disclosing response as an absent teaching account
 assert.equal((await next.request('S002','/me')).status,200);
 await assert.rejects(switchBack(),/checkpoint mismatch/);
 assert.equal((await probe(next)).status,denied.status);
 testContext.diagnostic(JSON.stringify({release,rollback:'verified',afterWrite:'blocked',revoked:denied.status}));
});
