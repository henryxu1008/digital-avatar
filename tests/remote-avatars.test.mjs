import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {Pool} from 'pg';
import {avatarDraftFieldsSchema,avatarFieldsSchema,avatarPath as base} from '../shared/avatar-api.ts';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {
 capabilities,executeAvatar,getAvatar,getAvatarReceipt,listAvatars,
} from '../server/teaching/avatars.ts';
import {migrate,teachingDatabaseReady} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession,endSchoolSession,readSchoolSession} from '../server/teaching/school-sessions.ts';
import {web} from './deployment-fixture.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';
import {contend,installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';

const fields={name:'复习伙伴',intro:'数学和物理',identity:'学习助手',style:'简洁',values:'尊重',boundaries:'先提示，再解答'};
const create={...fields,expectedRevision:0};
const path=id=>base+'/'+id;
const receipt=key=>base+'/receipts/'+key;
const source={space:'a'.repeat(64),legacyId:17};

test('avatar drafts preserve unfinished text and use the same length limits as submissions',()=>{
 const draft={...fields,name:' ',intro:'  介绍  ',identity:''};
 assert.deepEqual(avatarDraftFieldsSchema.parse(draft),draft);
 assert.equal(avatarFieldsSchema.safeParse(draft).success,false);
 const submitted=avatarFieldsSchema.parse({...draft,name:'  私人  '});
 assert.equal(submitted.name,'私人');
 assert.equal(submitted.intro,'介绍');
 for(const schema of [avatarDraftFieldsSchema,avatarFieldsSchema]){
  for(const invalid of [{name:'x'.repeat(61)},{style:'x'.repeat(1001)},{intro:'x'.repeat(301)},{enabled:true}])
   assert.equal(schema.safeParse({...fields,...invalid}).success,false);
 }
});

test('private avatars persist across production HTTP clients and isolate owners, roles, schools and commands',async t=>{
 const {request,pool,env,restart}=await teachingTestServer(t,{browser:false,experiments:true});
 const roster=experimentSnapshot(2);
 // Personal data belongs to the account, independent of class membership.
 const student='S900',teacher='T001',peer='S001',admin='A001';
 roster.accounts.push({id:student,name:'独立学生',role:'学生端',enabled:true});
 await replaceRoster(pool,roster);
 const call=(sub,url,options={})=>request(sub,url,{...options,overrides:{
  iss:env.SKILL_SESSION_ISSUER,...(sub===student?{courseIds:[]}:{}),...options.overrides}});
 async function expect(status,sub,url,options){
  const res=await call(sub,url,options);
  assert.equal(res.status,status,sub+' '+url+' '+JSON.stringify(res.data).slice(0,180));
  assert.equal(res.cache,'no-store');
  return res.data;
 }
 const get=(url,sub=student)=>expect(200,sub,url);
 const write=(url,body,key=randomUUID())=>expect(200,student,url,{body,key});
 const race=jobs=>contend(pool,'LOCK TABLE teaching.avatar_revisions IN SHARE MODE',
  jobs.map(({url,...options})=>()=>call(student,url,options)));
 let initial,other,own,latest;
 const key=randomUUID();

 await t.test('capabilities use the active roster identity, without granting managers access',async()=>{
  const paths=Object.keys((await get('/openapi.json',teacher)).paths);
  for(const endpoint of ['/capabilities',base,receipt('{requestId}'),path('{avatarId}'),path('{avatarId}/archive'),path('{avatarId}/restore')])
   assert.ok(paths.some(p=>p.endsWith(endpoint)),endpoint);
  for(const [user,role] of [[student,'学生端'],[teacher,'教师端'],[admin,'管理端']]){
   assert.deepEqual(await get('/capabilities',user),{privateAvatars:user!==admin,role});
  }
  await expect(403,admin,base);
  await expect(403,admin,base,{body:create,overrides:{permissions:['knowledge:manage']}});
  const visitor={role:'访客端',courseIds:[]};
  await expect(401,'visitor:demo','/capabilities',{overrides:visitor});
  await expect(401,'visitor:demo',base,{body:create,overrides:visitor});
  await expect(404,student,'/capabilities',{overrides:{role:'教师端'}});
  await expect(404,student,'/capabilities',{overrides:{role:'管理端',permissions:['knowledge:manage']}});
  await expect(403,teacher,base,{headers:{'x-teaching-actor':'stale'}});
  for(const invalid of ['archived=yes','page=0','pageSize=101'])await expect(400,student,base+'?'+invalid);
  for(const patch of [{name:' '},{style:'x'.repeat(1001)},{intro:'bad\0'},{ownerId:peer},{visibility:'公开'},
   {knowledgeIds:[]},{primary:true},{archived:true},{source:{...source,legacyId:0}},
   {source:{...source,space:'invalid'}},{source:{...source,owner:student}},{expectedRevision:1}]){
   await expect(400,student,base,{key,body:{...create,...patch}});
  }
  await expect(404,student,receipt(key));
  assert.deepEqual(await get(base),{page:1,pageSize:15,items:[],total:0});
 });

 await t.test('a duplicate create in flight has one durable receipt and one head',async()=>{
  const job={url:base,key,body:create};
  const [a,b]=await race([job,job]);
  assert.deepEqual([a.status,b.status],[200,200]);
  assert.deepEqual(a.data,b.data);
  initial=a.data;
  own=path(initial.avatarId);
  assert.deepEqual(initial,{avatarId:initial.avatarId,revision:1,requestId:key});
  await restart();
  assert.deepEqual(await get(receipt(key)),initial);
  assert.deepEqual(await write(base,create,key),initial);
  await expect(409,student,base,{key,body:{...create,name:'另一份'}});
  const record=await get(own);
  assert.deepEqual(record,{...fields,avatarId:initial.avatarId,revision:1,archived:false,primary:true,updatedAt:record.updatedAt});
  assert.deepEqual(await get(base+'?pageSize=1'),{items:[record],pageSize:1,page:1,total:1});
  for(const user of [teacher,peer]){
   await expect(404,user,own);
   await expect(404,user,receipt(key));
   await expect(404,user,own+'/archive',{body:{expectedRevision:1}});
   await expect(404,user,own,{body:{...fields,expectedRevision:1}});
  }
  await expect(403,admin,own);
  await expect(403,admin,receipt(key));
 });

 await t.test('one stale concurrent edit loses without a receipt, preserving the winner and immutable text',async()=>{
  const jobs=['设备甲','设备乙'].map(intro=>({url:own,key:randomUUID(),body:{...fields,intro,expectedRevision:1}}));
  const results=await race(jobs);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results.findIndex(r=>r.status===200);
  latest=jobs[winner].body.intro;
  const saved=results[winner].data;
  assert.equal(saved.revision,2);
  assert.equal((await get(own)).intro,latest);
  await expect(404,student,receipt(jobs[1-winner].key));
  assert.deepEqual(await write(own,jobs[winner].body,jobs[winner].key),saved);
  await expect(409,student,own+'/archive',{key:saved.requestId,body:{expectedRevision:2}});
  const versions=await pool.query('SELECT intro FROM teaching.avatar_revisions WHERE avatar_id=$1 ORDER BY revision',[initial.avatarId]);
  assert.deepEqual(versions.rows.map(r=>r.intro),[fields.intro,latest]);
  for(const table of ['avatar_revisions','avatar_receipts']){
   await assert.rejects(pool.query('UPDATE teaching.'+table+' SET revision=revision'),{code:'55000'});
   await assert.rejects(pool.query('DELETE FROM teaching.'+table),{code:'55000'});
  }
 });

 await t.test('archive retires old references and restore retains text and primary ordering',async()=>{
  other=await write(base,{...create,name:'另一位'});
  await expect(409,student,own+'/restore',{body:{expectedRevision:2}});
  const archived=await write(own+'/archive',{expectedRevision:2});
  await expect(404,student,own);
  assert.equal((await get(path(other.avatarId))).primary,true);
  assert.deepEqual((await get(base+'?archived=true')).items.map(a=>[a.archived,a.primary,a.revision]),[[true,false,3]]);
  await expect(409,student,own,{body:{...fields,expectedRevision:3}});
  await expect(409,student,own+'/archive',{body:{expectedRevision:3}});
  assert.deepEqual(await write(base,create,key),initial);
  const restored=await write(own+'/restore',{expectedRevision:3});
  assert.equal(restored.revision,4);
  assert.deepEqual(await write(own+'/archive',{expectedRevision:2},archived.requestId),archived);
  const current=await get(own);
  assert.equal(current.intro,latest);
  assert.equal(current.primary,true);
  assert.equal((await get(base+'?page=2&pageSize=1')).items[0].primary,false);
  assert.deepEqual(await get(base+'?page=3&pageSize=1'),{items:[],page:3,pageSize:1,total:2});
 });

 await t.test('concurrent imports use stable aliases, including after a server edit or archive',async()=>{
  const make=()=>({key:randomUUID(),url:base,body:{...create,source}});
  const [a,b]=await race([make(),make()]);
  assert.deepEqual([a.status,b.status],[200,200]);
  assert.equal(a.data.avatarId,b.data.avatarId);
  assert.notEqual(a.data.requestId,b.data.requestId);
  for(const {data} of [a,b])assert.deepEqual(await get(receipt(data.requestId)),data);
  const imported=path(a.data.avatarId);
  await write(imported,{...fields,name:'已在校园端编辑',expectedRevision:1});
  const again=await write(base,make().body);
  assert.equal(again.avatarId,a.data.avatarId);
  assert.equal(again.revision,1);
  assert.equal((await get(imported)).name,'已在校园端编辑');
  await write(imported+'/archive',{expectedRevision:2});
  assert.equal((await write(base,make().body)).revision,1);
  await expect(404,student,imported);
  const changed=randomUUID();
  await expect(409,student,base,{key:changed,body:{...create,name:'来源更新',source}});
  await expect(404,student,receipt(changed));
  const otherSource={...create,source:{...source,space:'b'.repeat(64)}};
  await expect(409,student,base,{key:a.data.requestId,body:otherSource});
  const another=await write(base,otherSource);
  const peerCopy=await expect(200,peer,base,{body:make().body,key:a.data.requestId});
  assert.equal(new Set([a.data.avatarId,another.avatarId,peerCopy.avatarId]).size,3);
  assert.equal((await get(base)).total,3);
  assert.equal((await get(base+'?archived=true')).total,1);
 });

 await t.test('same ID in a different school, inactive actors and role changes cannot inherit a personal collection',async()=>{
  const otherSchool={...roster,iss:'https://other.test'};
  await replaceRoster(pool,otherSchool);
  env.SKILL_SESSION_ISSUER=otherSchool.iss;
  await restart();
  assert.equal((await get(base)).total,0);
  await expect(404,student,own);
  await expect(404,student,receipt(key));
  assert.notEqual((await write(base,create,key)).avatarId,initial.avatarId);
  env.SKILL_SESSION_ISSUER=roster.iss;
  await restart();
  const owner=roster.accounts.find(a=>a.id===student);
  roster.revision++;
  owner.enabled=false;
  await replaceRoster(pool,roster);
  for(const url of [base,own,'/capabilities',receipt(key)])await expect(404,student,url);
  await expect(404,student,base,{body:create,key});
  roster.revision++;
  owner.enabled=true;
  owner.role='教师端';
  await replaceRoster(pool,roster);
  await expect(404,student,own);
  const overrides={role:owner.role};
  assert.equal((await expect(200,student,base,{overrides})).total,0);
  await expect(404,student,own,{overrides});
  await expect(404,student,receipt(key),{overrides});
  assert.notEqual((await expect(200,student,base,{body:create,key,overrides})).avatarId,initial.avatarId);
 });
});

test('036 upgrade, minimum Web grants and revocation during a private avatar request',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const roster=experimentSnapshot(),{iss}=roster;
 roster.accounts.find(a=>a.id==='T001').oidcSubject='Teacher';
 await installTeachingRelease(t,pool,36);
 assert.equal(await teachingDatabaseReady(pool,iss,false),false);
 await migrate(pool);
 await initializePilotDatabase({...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:iss,
  PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 await replaceRoster(pool,roster);
 const db=new Pool({connectionString:await pilotRuntime(pool,connectionString)});
 try{
  const ready=()=>teachingDatabaseReady(db,iss,false);
  assert.equal(await ready(),true);
  for(const [permission,table] of [
   ['INSERT','avatar_receipts'],['SELECT','avatar_revisions'],['INSERT','avatar_revisions'],
   ['UPDATE(revision)','avatars'],['UPDATE(archived)','avatars'],
  ]){
   await pool.query('REVOKE '+permission+' ON teaching.'+table+' FROM campus_runtime');
   assert.equal(await ready(),false,permission+' on '+table);
   await pool.query('GRANT '+permission+' ON teaching.'+table+' TO campus_runtime');
  }
  assert.equal(await ready(),true);
  await assert.rejects(db.query('UPDATE teaching.avatars SET owner_id=owner_id'),{code:'42501'});
  const login=()=>createSchoolSession(db,iss,'Teacher',600);
  const deviceA=await login(),deviceB=await login();
  const teacher=await readSchoolSession(db,iss,deviceA.sessionId);
  const imported={kind:'create',body:{...create,source}};
  const key=randomUUID();
  // Fail the final insert after claiming both the source and the receipt.
  // A retry must still be able to use the original request and source.
  await pool.query('REVOKE INSERT ON teaching.avatar_revisions FROM campus_runtime');
  try{
   await assert.rejects(executeAvatar(db,teacher,key,imported),{code:'42501'});
  }finally{
   await pool.query('GRANT INSERT ON teaching.avatar_revisions TO campus_runtime');
  }
  await assert.rejects(getAvatarReceipt(db,teacher,key),{status:404});
  assert.equal((await listAvatars(db,teacher,false,1,15)).total,0);
  const first=await executeAvatar(db,teacher,key,imported);
  const actor=await readSchoolSession(db,iss,deviceB.sessionId);
  assert.deepEqual(await getAvatarReceipt(db,actor,key),first);
  const edited=await executeAvatar(db,actor,randomUUID(),{
   kind:'save',avatarId:first.avatarId,body:{...fields,expectedRevision:1,name:'设备乙修改'},
  });
  assert.equal(edited.revision,2);
  assert.equal((await getAvatar(db,teacher,first.avatarId)).name,'设备乙修改');
  await endSchoolSession(db,iss,deviceA.sessionId);
  await assert.rejects(capabilities(db,teacher),{status:401});
  assert.equal((await capabilities(db,actor)).privateAvatars,true);
  // Both HTTP requests had valid actors before waiting on the roster lock.
  // Removing the session during that wait must retire both a retry and a new write.
  const interrupted=randomUUID();
  const statuses=await contend(pool,'LOCK TABLE teaching.schools IN ACCESS EXCLUSIVE MODE',[
   ()=>executeAvatar(db,actor,key,imported).catch(e=>e.status),
   ()=>executeAvatar(db,actor,interrupted,{kind:'archive',avatarId:first.avatarId,body:{expectedRevision:2}}).catch(e=>e.status),
  ],client=>client.query('DELETE FROM teaching.school_sessions WHERE iss=$1 AND account_id=$2',[iss,actor.sub]));
  assert.deepEqual(statuses,[401,401]);
  await assert.rejects(listAvatars(db,actor,false,1,15),{status:401});
  await assert.rejects(getAvatarReceipt(db,actor,key),{status:401});
  const fresh=(await login()).actor;
  assert.equal((await getAvatar(db,fresh,first.avatarId)).revision,2);
  assert.deepEqual(await executeAvatar(db,fresh,key,imported),first);
  await assert.rejects(getAvatarReceipt(db,fresh,interrupted),{status:404});
  assert.equal((await listAvatars(db,fresh,false,1,15)).total,1);
 }finally{await db.end()}
});
