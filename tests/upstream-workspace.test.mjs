import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {createTeachingApp} from '../server/teaching/api.ts';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {env,request} from './managed-skill-fixture.mjs';
import {canPage,canReadSchoolDirectory,isFull} from '../src/identity.ts';
import {canManageAdminPage} from '../src/admin-roles.ts';
import {enforceRoute} from '../server/workspace-settings.mjs';
import {defaultRuntimeValues} from '../src/runtime-settings.ts';

test('active commands only use available entry points and never start archived pages',()=>{
 const base=new URL('../',import.meta.url);
 const {scripts}=JSON.parse(readFileSync(new URL('package.json',base),'utf8'));
 for(const [name,script] of Object.entries(scripts)){
  assert.doesNotMatch(script,/archive\/pre-upstream-pages|vite\.market-admin\.config/,name);
  for(const [file] of script.matchAll(/\b(?:tests|server|tools)\/[\w\-/.]+\.(?:mjs|ts)\b/g)){
   assert.ok(existsSync(new URL(file,base)),name+' points to a missing file '+file);
  }
 }
});

test('school directory browsing never grants a local administrator write role',()=>{
 const viewer={id:'viewer',status:'启用',role:'管理端',access:'受限管理',adminRoleId:'school'};
 const me={userId:viewer.id,role:viewer.role,permissions:['directory:read']};
 const pages=['管理员账号','用户管理','组织管理','用户与权限'];
 const store={users:[viewer],school:me,adminRoles:[{id:'school',enabled:true,pages,groups:['用户与权限']}]};
 for(const page of pages){
  assert.ok(canReadSchoolDirectory(store,viewer,page));
  assert.ok(canPage(viewer,viewer.role,page,store));
  assert.equal(canManageAdminPage(store,viewer,page),false);
  assert.equal(canPage(viewer,viewer.role,page,{...store,school:{...me,permissions:[]}}),false);
  assert.equal(canReadSchoolDirectory({...store,school:{...me,userId:'peer'}},viewer,page),false);
 }
 assert.equal(isFull(viewer),false);
 assert.equal(canPage(viewer,viewer.role,'课程与班级',store),false);
});

test('upstream me returns only the assigned roster and admits non-teaching operators to their own scope',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const snapshot=teachingSnapshot();
 const perms=['safety:manage','content:review','open:manage','models:manage'];
 snapshot.accounts.push(...perms.map((p,i)=>({id:'operator'+i,name:p,role:'管理端',oidcSubject:'op'+i,oidcPermissions:[p],enabled:true})));
 const courses=[...(await replaceRoster(pool,snapshot)).values()];
 const actor={iss:snapshot.iss,sub:'T001',role:'教师端',courseIds:courses,permissions:[]};
 const app=createTeachingApp(pool,()=>({...actor}),snapshot.iss);
 const get=(path='/me?workspace=upstream')=>app.request('/api/teaching/v1'+path,{headers:{'X-Teaching-Format':'2'}});
 const teacher=await (await get()).json();
 assert.deepEqual(teacher.courses.map(c=>c.students.map(s=>s.id)),[['S001','S002'],['S003']]);
 assert.equal((await (await get('/me')).json()).courses[0].students,undefined);
 actor.sub='T002';
 assert.equal((await (await get()).json()).courses.length,1);
 actor.sub='S001';actor.role='学生端';
 const student=await (await get()).json();
 assert.equal(student.courses.length,1);assert.equal(student.courses[0].students,undefined);
 assert.equal(student.courses[0].materials,undefined);
 actor.role='管理端';actor.courseIds=[];
 for(const [i,p] of perms.entries()){
  actor.sub='operator'+i;actor.permissions=[p];
  const res=await get();assert.equal(res.status,200);
  const admin=await res.json();assert.deepEqual(admin.permissions,[p]);assert.deepEqual(admin.courses,[]);
  if(i===3)assert.equal(admin.routingTargets.courses.length,2);
  else assert.equal(admin.routingTargets,undefined);
  assert.equal((await get('/courses/'+courses[0]+'/works')).status,403);
  actor.permissions=[];
  assert.equal((await get()).status,403);
 }
});

test('two gateway instances share one atomic model revision, replay receipts and enforce routing and rollback',async t=>{
 const redis=await teachingTestWallet(t);
 const {pool,connectionString}=await teachingDatabase(t);await migrate(pool);
 const {schoolProbeKey}=await import('../server/ai-accounting.mjs');
 let probes=0,transportFails=false;
 const make=(db=redis)=>createSkillGateway({env:{...env,TEACHING_DATABASE_URL:connectionString},accountingPool:async()=>pool,redis:db,fetcher:async()=>{
  probes++;if(transportFails)throw Error('isolated response lost');
  return Response.json({choices:[{message:{content:'OK'},finish_reason:'stop'}],usage:{prompt_tokens:3,completion_tokens:1}});
 }});
 const a=make(),b=make();
 t.after(async()=>{await Promise.all([a.close(),b.close()])});
 const call=(g,body,permissions=['models:manage'])=>g(request('管理端','A001',body,permissions));
 const read={action:'platform-workspace-settings'};
 const get=async g=>(await call(g,read)).body;
 const model={id:17,provider:'OpenAI',name:'fixture-model',inputRate:'2',outputRate:'3'};
 assert.equal((await call(a,{action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'test-value'})).status,200);
 const sync={action:'platform-model-sync',requestId:randomUUID(),expectedRevision:0,models:[model]};
 const editor={id:17,provider:'OpenAI',name:model.name,enabled:true,pointRates:{inputRate:'2',outputRate:'3'}};
 const first={...sync,editor:[editor]};
 const second={...sync,requestId:randomUUID(),models:[{...model,name:'other'}]};
 const concurrent=await Promise.all([call(a,first),call(b,second)]);
 assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
 const winner=concurrent[0].status===200?first:second;
 const current=await get(b);
 assert.equal(current.revision,1);
 assert.equal(current.models[0].name,winner.models[0].name);
 assert.equal(JSON.parse(await redis(['GET','course-ai:config:17'])).model,current.models[0].name);
 assert.equal((await call(b,winner)).body.revision,1);
 assert.equal((await call(b,{...winner,models:[]})).status,409);
 const trial={action:'provider-chat',owner:'A001',provider:'OpenAI',model:current.models[0].name,
  modelId:17,revision:1,id:randomUUID(),system:'',input:'试调'};
 assert.equal((await call(a,trial)).body.text,'OK');
 assert.equal((await call(b,trial)).body.text,'OK');
 assert.equal(probes,1);
 assert.equal(await redis(['LLEN','skill:usage:A001']),0);
 // The user closed the dialog before seeing the first response. Another server
 // can recover this sender's receipt, but cannot send a second provider request.
 const routeProbe={...trial,action:'provider-trial',id:randomUUID()};
 const lookup={action:'provider-trial-status',owner:routeProbe.owner,id:routeProbe.id};
 assert.equal((await call(b,lookup)).body.trialState,'not-recorded');assert.equal(probes,1);
 const cancelledProbe={...routeProbe,id:randomUUID()},cancel={...lookup,id:cancelledProbe.id,action:'provider-trial-cancel'};
 assert.equal((await call(b,{...lookup,id:cancelledProbe.id})).body.trialState,'not-recorded');
 assert.equal((await call(b,cancel,[])).status,403);
 assert.equal((await call(b,cancel)).body.trialState,'rejected-before-dispatch');
 assert.equal((await call(a,cancelledProbe)).body.trialState,'rejected-before-dispatch');assert.equal(probes,1);
 const invalid={...routeProbe,revision:undefined,id:randomUUID()};assert.equal((await call(a,invalid)).body.trialState,'rejected-before-dispatch');assert.equal((await call(b,{...lookup,id:invalid.id})).body.trialState,'rejected-before-dispatch');
 assert.equal((await call(b,{...routeProbe,id:randomUUID(),modelId:18})).status,409);
 assert.equal((await call(a,{...routeProbe,id:randomUUID()},[])).status,403);assert.equal(probes,1);
 const absent=await call(a,{...routeProbe,id:undefined});assert.equal(absent.status,400);
 const denied={...routeProbe,id:randomUUID()};assert.equal((await call(a,denied,[])).body.trialState,'rejected-before-dispatch');
 assert.equal((await call(b,{...lookup,id:denied.id})).body.trialState,'rejected-before-dispatch');
 // Both workers read an empty receipt. Delay B *after* this read; A finishes and releases
 // its ordinary request lock first. Redis's durable NX dispatch fence still prevents a second call.
 let seen,unpause;const readEmpty=new Promise(r=>seen=r),resume=new Promise(r=>unpause=r);
 const slower=make(async command=>{const value=await redis(command);if(command[0]==='GET'&&command[1].startsWith('school-route-trial:')&&!value){seen();await resume}return value});
 t.after(()=>slower.close());
 const delayed=call(slower,routeProbe);await readEmpty;
 let performed;try{performed=await call(a,routeProbe)}finally{unpause()}
 assert.deepEqual((await delayed).body,performed.body);
 assert.equal(performed.status,200);
 assert.equal((await call(b,{...lookup,owner:'A002'})).status,403);
 assert.equal((await call(b,lookup,[])).status,403);
 assert.deepEqual((await call(b,lookup)).body,performed.body);
 assert.deepEqual((await call(b,routeProbe)).body,performed.body);
 assert.equal(probes,2);assert.equal(performed.body.inputTokens,3);
 const scoped=schoolProbeKey(env.SKILL_SESSION_ISSUER,'A001',routeProbe.id);
 const audit=await pool.query('SELECT channel,outcome FROM teaching.studio_provider_calls WHERE batch_key=$1',[scoped]);assert.deepEqual(audit.rows,[{channel:'probe',outcome:'validated'}]);
 const uncertain={...routeProbe,id:randomUUID()};transportFails=true;
 assert.equal((await call(a,uncertain)).body.trialState,'dispatch-unknown');assert.equal(probes,3);
 assert.equal((await call(b,{...lookup,id:uncertain.id})).body.trialState,'dispatch-unknown');
 assert.equal((await call(b,{...cancel,id:uncertain.id})).body.trialState,'dispatch-unknown');
 assert.equal((await call(b,uncertain)).body.trialState,'dispatch-unknown');assert.equal(probes,3);transportFails=false;
 const publish={action:'platform-workspace-publish',expectedRevision:1,requestId:randomUUID(),
  routing:{automaticRouting:false,scenes:{'课堂答疑':17},sensitiveCourseIds:[],localEndpoints:{},
   defaultModelId:17,restrictUsers:true,allowedUserIds:['S001','S002']}};
 assert.equal((await call(a,publish,[])).status,403);
 assert.equal((await call(a,publish)).status,200);
 assert.equal((await call(b,publish)).body.revision,2);
 assert.equal((await call(b,{...trial,id:randomUUID()})).status,409);
 assert.equal((await call(b,{...routeProbe,id:randomUUID()})).status,409);
 assert.equal(probes,3);
 const routing={...publish.routing,failover:{enabled:true,modelIds:[18]}};
 const trace=modelId=>enforceRoute({revision:2,routing},{role:'学生端',sub:'S001'},{action:'course-ai-chat',modelId,revision:1});
 assert.deepEqual(trace(17),{workspaceRevision:2,modelRevision:1,modelId:17,scene:'课堂答疑',route:'scene'});
 assert.equal(trace(18).route,'failover');
 assert.throws(()=>trace(19),{status:409});
 assert.equal((await b(request('学生端','S003',{action:'course-ai-available'}))).status,403);
 const learner=await b(request('学生端','S001',read));
 assert.deepEqual(learner.body.routing.allowedUserIds,['S001']);
 assert.equal(JSON.stringify(learner.body).includes('test-value'),false);
 const runtime={action:'platform-workspace-publish',expectedRevision:2,requestId:randomUUID(),
  runtime:{version:2,values:{...defaultRuntimeValues(),attachmentLimitMB:3},reason:'授课'}};
 assert.equal((await call(b,runtime)).status,200);
 const rollback={...runtime,expectedRevision:3,requestId:randomUUID(),
  runtime:{version:3,values:defaultRuntimeValues(),reason:'恢复',rollbackFrom:1}};
 assert.equal((await call(a,rollback)).status,200);
 assert.equal((await get(b)).runtimeConfig.activeVersion,3);
 assert.equal((await get(a)).revision,4);
 assert.equal((await call(b,{...sync,models:[],requestId:randomUUID(),expectedRevision:4})).status,409);
 assert.equal((await get(a)).revision,4);
});
