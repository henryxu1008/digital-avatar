import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {graphPath} from '../shared/knowledge-api.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {contend} from './teaching-postgres.mjs';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';

test('course knowledge graphs across HTTP clients, concurrent PostgreSQL transactions and restart',async t=>{
 // Opt into the existing administrator fixture to check that experiment grants
 // cannot be used to read, edit or restore a course graph.
 const {request,pool,courseId,otherCourseId,restart}=await teachingTestServer(t,{browser:false,experiments:true});
 const teacher='T001',colleague='T002',student='S001',other='S003',admin='A001';
 const base=graphPath(courseId),elsewhere=graphPath(otherCourseId);
 const versions=base+'/versions',restore=base+'/restore';
 const roster=experimentSnapshot(),course=roster.courses[0];
 const [assignment,practice]=course.questions;
 const published={id:practice.id,version:practice.version,point:practice.point,material:practice.material};
 const empty={revision:0,entities:[],relations:[]};
 const draft=(description='比较训练误差与验证误差。')=>({
  expectedRevision:0,
  entities:[
   {id:'training',name:'训练集',description:'拟合模型。'},
   {id:'validation',name:'验证集',description:'评估模型。'},
   {id:'evaluation',name:'评估误差',description,quiz:{point:practice.point,questionIds:[practice.id]}},
  ],
  relations:[
   {id:'first',source:'training',target:'validation',relation:'先修'},
   {id:'second',source:'validation',target:'evaluation',relation:'依赖'},
  ],
  questionVersions:[{id:practice.id,version:practice.version}],
 });
 const model=({entities,relations},revision)=>({entities,relations,revision});
 const action=(user,path,body)=>({user,path,body,key:randomUUID()});
 const send=({user,path,body,key})=>request(user,path,{body,key});
 async function expect(status,user,path,options){
  const response=await request(user,path,options);
  assert.equal(response.status,status,user+' '+path+' '+JSON.stringify(response.data).slice(0,280));
  assert.equal(response.cache,'no-store');
  return response.data;
 }
 const get=(user,path=base)=>expect(200,user,path);
 const reject=(status,user,path,body)=>expect(status,user,path,{body});
 async function recorded(key,count){
  const {rows}=await pool.query(`SELECT
   (SELECT count(*)::int FROM teaching.events WHERE request_id=$1) AS events,
   (SELECT count(*)::int FROM teaching.receipts WHERE request_id=$1) AS receipts`,[key]);
  assert.deepEqual(rows[0],{events:count,receipts:count});
 }
 const saved=[];
 async function remember(job,receipt){
  assert.equal(receipt.requestId,job.key);
  assert.equal(receipt.kind,job.path===restore?'restoreGraph':'graph');
  assert.deepEqual(receipt.targets,[{courseId,revision:job.body.expectedRevision+1}]);
  assert.ok(Number.isFinite(Date.parse(receipt.committedAt)));
  assert.doesNotMatch(JSON.stringify(receipt),/entities|relations|questionIds|description/);
  await recorded(job.key,1);
  saved.push({...job,receipt});
 }
 // Stop the first transaction immediately before its event is recorded.
 // The competing request must also be waiting in PostgreSQL before release.
 const race=(a,b)=>contend(pool,'LOCK TABLE teaching.events IN SHARE MODE',[()=>send(a),()=>send(b)]);
 let first,second;

 await t.test('only this section can see published practice references and only teachers may edit',async()=>{
  const initial={courseId,canEdit:false,model:empty,materials:course.materials,questions:[published]};
  assert.deepEqual(await get(student),initial);
  const editable=await get(teacher);
  assert.match(editable.materialsDigest,/^[a-f0-9]{64}$/);
  assert.deepEqual(editable,{...initial,canEdit:true,materialsDigest:editable.materialsDigest});
  assert.deepEqual(await get(colleague),editable);
  assert.deepEqual(await get(teacher,versions+'?page=1&pageSize=20'),{courseId,page:1,pageSize:20,total:0,items:[]});
  await expect(404,other,base);
  await expect(404,colleague,elsewhere);
  await expect(404,teacher,base,{overrides:{courseIds:[otherCourseId]}});
  await expect(404,teacher,base,{overrides:{courseIds:[otherCourseId]},body:draft()});
  await expect(403,teacher,base,{headers:{origin:'https://other.test'},body:draft()});
  await reject(404,student,base,draft());
  await reject(404,colleague,elsewhere,draft());
  await expect(403,admin,base);
  await reject(403,admin,base,draft());
  await expect(400,teacher,versions+'?page=0');
 });

 await t.test('invalid edges, a mixed cycle and invalid practice bindings leave no graph or receipt',async()=>{
  const input=draft(),[a,b,c]=input.entities;
  const invalid=[
   {...input,entities:[{...a,keyword:'训练'},b,c]},
   {...input,entities:[a,{...b,name:a.name},c]},
   {...input,entities:[a,b,{...c,description:'字'.repeat(501)}]},
   {...input,relations:[{id:'missing',source:a.id,target:'absent',relation:'先修'}]},
   {...input,relations:[...input.relations,{id:'loop',source:c.id,target:a.id,relation:'先修'}]},
   {...input,questionVersions:undefined},
   {...input,questionVersions:[...input.questionVersions,...input.questionVersions]},
   {...input,questionVersions:[...input.questionVersions,{id:'extra',version:1}]},
  ];
  for(const body of invalid){
   const key=randomUUID();
   await expect(400,teacher,base,{body,key});
   await recorded(key,0);
  }
  for(const source of [assignment,{...practice,point:'错误知识点'},{...practice,version:2}]){
   const quiz={point:source.point,questionIds:[source.id]};
   await reject(409,teacher,base,{...input,entities:[a,b,{...c,quiz}],questionVersions:[{id:source.id,version:source.version}]});
  }
  assert.deepEqual((await get(student)).model,empty);
  assert.equal((await get(teacher,versions)).total,0);
 });

 await t.test('two teachers racing to create the first revision leave one committed model',async()=>{
  const jobs=[action(teacher,base,draft('甲的说明')),action(colleague,base,draft('乙的说明'))];
  const results=await race(...jobs);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results.findIndex(r=>r.status===200);
  await remember(jobs[winner],results[winner].data);
  await recorded(jobs[1-winner].key,0);
  first=model(jobs[winner].body,1);
  assert.deepEqual((await get(student)).model,first);
  assert.deepEqual((await get(teacher,elsewhere)).model,empty);
  await expect(404,teacher,elsewhere+'/versions/1');
  await expect(404,student,versions);
  await expect(404,student,versions+'/1');
  await reject(404,student,restore,{expectedRevision:1,revision:1});
  await expect(403,admin,versions);
  await expect(403,admin,versions+'/1');
  await reject(403,admin,restore,{expectedRevision:1,revision:1});
  await reject(409,teacher,base,draft());
  await expect(409,jobs[winner].user,base,{key:jobs[winner].key,body:jobs[1-winner].body});
  await expect(404,jobs[1-winner].user,'/receipts/'+jobs[winner].key);
 });

 await t.test('same-key retries commit one edit, preserve the original and paginate newest first',async()=>{
  const body={expectedRevision:1,entities:first.entities.slice(0,2),relations:first.relations.slice(0,1)};
  const job=action(colleague,base,body);
  const responses=await race(job,job);
  assert.deepEqual(responses.map(r=>r.status),[200,200]);
  assert.deepEqual(responses[0].data,responses[1].data);
  await remember(job,responses[0].data);
  second=model(body,2);
  assert.deepEqual((await get(student)).model,second);
  const preview=await get(teacher,versions+'/1');
  assert.deepEqual(preview.model,first);
  assert.equal(preview.canEdit,false);
  const list=await get(teacher,versions+'?page=1&pageSize=1');
  assert.equal(list.courseId,courseId);
  assert.equal(list.total,2);
  assert.equal(list.items.length,1);
  const earlier=await get(colleague,versions+'?page=2&pageSize=1');
  assert.equal(earlier.page,2);
  assert.equal(earlier.pageSize,1);
  assert.equal(earlier.items.length,1);
  for(const [entry,expected] of [[list.items[0],second],[earlier.items[0],first]]){
   assert.equal(entry.revision,expected.revision);
   assert.equal(entry.author,roster.accounts.find(a=>a.id===saved[expected.revision-1].user).name);
   assert.equal(entry.entityCount,expected.entities.length);
   assert.equal(entry.relationCount,expected.relations.length);
   assert.ok(Number.isFinite(Date.parse(entry.createdAt)));
   assert.equal(entry.restoredFrom,undefined);
  }
  await expect(404,teacher,versions+'/99');
  await reject(404,teacher,restore,{expectedRevision:2,revision:99});
  await reject(409,teacher,restore,{expectedRevision:1,revision:1});
  assert.deepEqual((await get(student)).model,second);
 });

 await t.test('restore appends a new revision and restart preserves history and original receipts',async()=>{
  const job=action(teacher,restore,{expectedRevision:2,revision:1});
  await remember(job,await expect(200,job.user,job.path,{key:job.key,body:job.body}));
  const current={...first,revision:3};
  assert.deepEqual((await get(student)).model,current);
  const history=await get(colleague,versions);
  assert.deepEqual(history.items.map(row=>row.revision),[3,2,1]);
  assert.equal(history.items[0].restoredFrom,1);
  await restart();
  for(const {user,path,key,body,receipt} of saved){
   assert.deepEqual(await get(user,'/receipts/'+key),receipt);
   assert.deepEqual(await expect(200,user,path,{body,key}),receipt);
   await expect(404,user,'/receipts/'+key,{overrides:{courseIds:[otherCourseId]}});
   await recorded(key,1);
  }
  assert.deepEqual(await get(teacher,versions),history);
  assert.deepEqual((await get(teacher,versions+'/2')).model,second);
  assert.deepEqual((await get(student)).model,current);
 });

 let revision=roster.revision;
 async function replace(mutate){
  const snapshot=structuredClone(roster);
  snapshot.revision=++revision;
  mutate(snapshot);
  await replaceRoster(pool,snapshot);
 }
 await t.test('a changed practice version cannot silently retarget a saved binding or a restore',async()=>{
  // The same question ID and point remain published, but the actual question has changed.
  const old={...draft(),expectedRevision:3};
  Object.assign(practice,{version:2,question:'如何识别训练数据过拟合？'});
  await replace(s=>{s.courses[1].questions.push({...practice,id:'other-class'})});
  const unbound=structuredClone(first);
  delete unbound.entities[2].quiz;
  for(const user of [student,teacher]){
   const current=await get(user);
   assert.deepEqual(current.questions,[{...published,version:2}]);
   assert.deepEqual(current.model,{...unbound,revision:3});
  }
  assert.deepEqual((await get(colleague,versions+'/1')).model,unbound);
  await reject(409,teacher,base,old);
  const foreign={...draft(),expectedRevision:3,questionVersions:[{id:'other-class',version:2}]};
  foreign.entities[2].quiz.questionIds=['other-class'];
  await reject(409,teacher,base,foreign);
  const restored=await expect(200,teacher,restore,{body:{expectedRevision:3,revision:1}});
  assert.deepEqual(restored.targets,[{courseId,revision:4}]);
  assert.deepEqual((await get(student)).model,{...unbound,revision:4});
  const fresh={...draft(),expectedRevision:4};
  await expect(200,teacher,base,{body:fresh});
  assert.deepEqual((await get(student)).model,model(fresh,5));
  await replace(s=>{s.courses[0].questions.find(q=>q.practice).enabled=false});
  const inactive=await get(student);
  assert.deepEqual(inactive.questions,[]);
  assert.equal(inactive.model.entities[2].quiz,undefined);
  await reject(409,teacher,base,{...fresh,expectedRevision:5});
 });

 await t.test('ended sections are read-only, and revoked teachers and students lose access immediately',async()=>{
  const body={...draft('结课后的尝试。'),expectedRevision:5},rollback={expectedRevision:5,revision:2};
  const restoreJob=saved.find(job=>job.path===restore);
  await replace(s=>{s.courses[0].phase='已结束'});
  assert.equal((await get(teacher)).canEdit,false);
  assert.equal((await get(student)).model.revision,5);
  assert.equal((await get(teacher,versions)).total,5);
  await reject(409,teacher,base,body);
  await reject(409,teacher,restore,rollback);
  assert.deepEqual((await send(restoreJob)).data,restoreJob.receipt);
  await replace(s=>{s.courses[0].teacherIds=[colleague]});
  for(const path of [base,versions,versions+'/1','/receipts/'+restoreJob.key])await expect(404,teacher,path);
  await reject(404,teacher,base,body);
  await reject(404,teacher,restore,rollback);
  assert.equal((await send(restoreJob)).status,404);
  assert.equal((await get(colleague,versions)).total,5);
  await replace(s=>{s.classes[0].studentIds=['S002'];s.classes[1].studentIds.push(student)});
  await expect(404,student,base);
  assert.deepEqual((await get(student,elsewhere)).model,empty);
  await replace(s=>{s.courses[0].linked=false});
  for(const user of [teacher,colleague,student])await expect(404,user,base);
  for(const job of saved){
   await expect(404,job.user,'/receipts/'+job.key);
   assert.equal((await send(job)).status,404);
  }
 });
});
