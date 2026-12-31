import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {pilotRuntime} from './pilot-runtime.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {web} from './deployment-fixture.mjs';
import {createTeachingApp} from '../server/teaching/api.ts';
import {migrate} from '../server/teaching/db.ts';
import {createSchoolSession,endSchoolSession} from '../server/teaching/school-sessions.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {schoolDirectoryPageSchema} from '../shared/teaching-api.ts';

test('directory:read is independently granted, paged, revision-bound and revoked under the web role',async t=>{
 let runtime;
 t.after(()=>runtime?.end());
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot(),issuer=roster.iss;
 await initializePilotDatabase({...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:issuer,
  PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 roster.accounts.push(
  {id:'A001',name:'读目录',enabled:true,role:'管理端',oidcPermissions:['directory:read']},
  {id:'A002',name:'财务',enabled:true,role:'管理端',oidcPermissions:['credits:manage']},
  {id:'A003',name:'已停用',enabled:false,role:'管理端',oidcPermissions:['directory:read']},
  {id:'A004',name:'路由',enabled:true,role:'管理端',oidcPermissions:['models:manage']});
 for(const a of roster.accounts)a.oidcSubject='private-'+a.id;
 roster.classes.push({id:'C00',name:'已建空班',teacherIds:[],studentIds:[]});
 const [courseId]=[...(await replaceRoster(pool,roster)).values()];
 runtime=new Pool({connectionString:await pilotRuntime(pool,connectionString)});
 const login=id=>createSchoolSession(runtime,issuer,'private-'+id,1200);
 const a=await login('A001'),b=await login('A001'),finance=await login('A002'),routing=await login('A004');
 const request=(actor,path='/directory',method='GET',key=[actor.iss,actor.sub,actor.role])=>
  createTeachingApp(runtime,()=>actor,issuer).request('/api/teaching/v1'+path,{method,
   headers:{'x-teaching-actor':encodeURIComponent(JSON.stringify(key)),origin:issuer,'Content-Type':'application/json'}});
 const get=async(actor,params={})=>{
  const response=await request(actor,'/directory?'+new URLSearchParams(params));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  const text=await response.text();
  assert.doesNotMatch(text,/private-|oidc|subject|password|phone|contact|studentIds|teacherIds|question/i);
  return schoolDirectoryPageSchema.parse(JSON.parse(text));
 };
 const profile=await (await request(a.actor,'/me?workspace=upstream')).json();
 assert.deepEqual(profile.permissions,['directory:read']);
 assert.deepEqual(profile.courses,[]);assert.equal(profile.routingTargets,undefined);
 for(const other of [finance.actor,routing.actor,(await login('T001')).actor,(await login('S001')).actor,
   {...finance.actor,permissions:['directory:read']},{...finance.actor,permissions:['*']}]){
  assert.equal((await request(other)).status,403);
 }
 assert.equal((await request(a.actor,'/directory','GET',[issuer,'A002','管理端'])).status,403);
 assert.equal((await request(a.actor,'/directory','POST')).status,403);
 assert.equal((await request(a.actor,'/courses/'+courseId+'/works')).status,403);
 assert.equal((await request(a.actor,'/directory?pageSize=101')).status,400);
 assert.equal((await request(a.actor,'/directory?permission=directory:write')).status,400);
 const first=await get(a.actor,{role:'师生',pageSize:2});
 assert.equal(first.total,5);assert.equal(first.revision,1);
 assert.deepEqual(first.items.map(x=>x.id),['S001','S002']);
 assert.deepEqual(first.counts,{students:3,teachers:2,admins:4,activeAdmins:3,classes:3});
 assert.deepEqual(first.grants.map(g=>[g.permission,g.count]),[['credits:manage',1],['directory:read',1],['models:manage',1]]);
 const [next,retry]=await Promise.all([a.actor,b.actor].map(who=>get(who,{role:'师生',pageSize:2,page:2,revision:1})));
 assert.deepEqual(next,retry);
 assert.deepEqual(next.items.map(x=>x.id),['S003','T001']);
 assert.deepEqual((await get(a.actor,{q:'学生',role:'学生端'})).items.map(x=>x.id),['S001','S002','S003']);
 assert.deepEqual((await get(b.actor,{role:'管理端',permission:'directory:read'})).items.map(x=>x.id),['A001']);
 assert.deepEqual((await get(a.actor,{enabled:false})).items,[{id:'A003',name:'已停用',role:'管理端',enabled:false,permissions:[]}]);
 assert.equal((await get(b.actor,{q:'A00%'})).total,0);
 await endSchoolSession(runtime,issuer,a.sessionId);
 assert.equal((await request(a.actor)).status,401);
 const updated={...roster,revision:2,classes:roster.classes.filter(c=>c.id!=='C00'),accounts:roster.accounts.filter(a=>a.id!=='A003')};
 await replaceRoster(pool,updated);
 assert.equal((await request(b.actor,'/directory?page=2&revision=1')).status,409);
 const fresh=await get(b.actor,{role:'管理端'});
 assert.equal(fresh.total,3);assert.equal(fresh.counts.classes,2);
 assert.equal(fresh.items.some(a=>a.id==='A003'),false);
 updated.accounts.find(a=>a.id==='A001').oidcPermissions=['safety:manage'];
 await replaceRoster(pool,{...updated,revision:3});
 assert.equal((await request(b.actor)).status,401);
 assert.equal((await request((await login('A001')).actor)).status,403);
 updated.accounts.find(a=>a.id==='A001').oidcPermissions=['courses:read'];
 await replaceRoster(pool,{...updated,revision:4});
 const school=(await login('A001')).actor;
 assert.equal((await request(school)).status,403);
 const classes=await request(school,'/directory/classes');
 assert.equal(classes.status,200);
 const records=await classes.json();
 assert.equal(records.classes.length,2);
 assert.deepEqual(records.classes.map(r=>r.courses.length),[1,1]);
 assert.deepEqual(records.classes[0].people.filter(p=>p.role==='学生端').map(p=>p.id),['S001','S002']);
 assert.equal((await request(school,'/directory/classes?revision=3')).status,409);
 assert.equal((await request(school,'/directory/classes','POST')).status,403);
 assert.equal((await request(school,'/courses/'+records.classes[0].courses[0].id+'/works')).status,403);
 updated.accounts.find(a=>a.id==='A001').oidcPermissions=[];
 await replaceRoster(pool,{...updated,revision:5});
 assert.equal((await request(school,'/directory/classes')).status,401);
});
