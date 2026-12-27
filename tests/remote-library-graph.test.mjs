import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {libraryPath as base,libraryTag} from '../shared/library-api.ts';
import {createContentSafetyService} from '../server/content-safety.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {contend} from './teaching-postgres.mjs';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';

const path=id=>base+'/'+id;
const receipt=key=>base+'/receipts/'+key;
const list=scope=>base+'?scope='+scope+'&page=1&pageSize=50';
const library=(name,scope='personal')=>({
 scope,name,intro:'基础知识与拓展阅读',enabled:true,visibility:scope==='personal'?'internal':'public',expectedRevision:0,
 entries:[
  {id:'reading',title:'几何光学',content:'比较光的反射与折射。',enabled:true},
  {id:'retired',title:'停用资料',content:'未公开的旧版内容',enabled:false},
 ],
 entities:[
  {id:'light',name:'光的传播',description:'介绍基本概念。',keyword:'光学'},
  {id:'refraction',name:'折射定律',description:'分析折射现象。'},
  {id:'lens',name:'透镜成像',description:'由折射定律推导。'},
 ],
 relations:[
  {id:'one',source:'light',target:'refraction',relation:'先修'},
  {id:'two',source:'refraction',target:'lens',relation:'依赖'},
 ],
});

test('personal and official libraries share PostgreSQL versioning without sharing access',async t=>{
 const {request,pool,courseId,env,restart}=await teachingTestServer(t,{browser:false,experiments:true});
 const student={sub:'S900'},teacher={sub:'T900'},peer={sub:'S001'};
 const manager={sub:'A001',permissions:['knowledge:manage']};
 const reviewer={sub:'A001',permissions:['experiments:manage','experiments:finalize']};
 const roster=experimentSnapshot(2);
 // Neither owner has a class or a course in this school's roster.
 roster.accounts.push({id:student.sub,name:'独立学生',role:'学生端',enabled:true},
  {id:teacher.sub,name:'独立教师',role:'教师端',enabled:true});
 await replaceRoster(pool,roster);
 let revision=roster.revision;
 async function replace(change){
  const next=structuredClone(roster);
  next.revision=++revision;
  change(next);
  await replaceRoster(pool,next);
 }
 function call({sub,...claims},url,options={}){
  return request(sub,url,{...options,overrides:{iss:env.SKILL_SESSION_ISSUER,courseIds:[],...claims}});
 }
 async function expect(status,actor,url,options){
  const result=await call(actor,url,options);
  assert.equal(result.status,status,actor.sub+' '+url+' '+JSON.stringify(result.data).slice(0,250));
  assert.equal(result.cache,'no-store');
  return result.data;
 }
 const get=(actor,url)=>expect(200,actor,url);
 const job=(actor,url,body)=>({actor,url,body,key:randomUUID()});
 const send=({actor,url,body,key})=>call(actor,url,{body,key});
 const race=(a,b)=>contend(pool,'LOCK TABLE teaching.library_versions IN SHARE MODE',[()=>send(a),()=>send(b)]);
 const saved=[];
 async function remember(action,result){
  const {actor,key,body,url}=action;
  const {libraryId}=result;
  assert.ok(libraryId);
  if(url!==base)assert.equal(url,path(libraryId)+(url.endsWith('/restore')?'/restore':''));
  assert.deepEqual(result,{libraryId,revision:body.expectedRevision+1,requestId:key});
  assert.deepEqual(await get(actor,receipt(key)),result);
  saved.push({...action,result});
  return path(libraryId);
 }
 async function write(actor,url,body){
  const action=job(actor,url,body);
  return remember(action,await expect(200,actor,url,{key:action.key,body}));
 }
 async function denied(actor,url,body){
  await expect(404,actor,url);
  await expect(404,actor,url+'/versions');
  await expect(404,actor,url+'/versions/1');
  await expect(404,actor,url,{body});
  await expect(404,actor,url+'/restore',{body:{expectedRevision:body.expectedRevision,revision:1}});
 }
 const personal=library('个人光学笔记'),official=library('公开光学讲义','official');
 let own,other,shared;

 await t.test('knowledge management is independent of experiment grants and course membership',async()=>{
  for(const actor of [teacher,student]){
   const me=await get(actor,'/me');
   assert.deepEqual(me.courses,[]);
   assert.ok(!me.knowledgeManager);
   assert.equal((await get(actor,list('personal'))).total,0);
   await expect(404,actor,base,{body:official});
  }
  assert.equal((await get(manager,'/me')).knowledgeManager,true);
  assert.ok(!(await get(reviewer,'/me')).knowledgeManager);
  await expect(403,reviewer,list('official'));
  await expect(403,reviewer,base,{body:official});
  await expect(403,{...manager,courseIds:[courseId]},'/courses/'+courseId+'/experiments');
  await expect(404,manager,base,{body:personal});
  await expect(404,{...teacher,permissions:manager.permissions},base,{body:official});
 });

 await t.test('library writes validate the model, scope, entry identity and absence of course bindings',async()=>{
  const [a,b,c]=personal.entities;
  for(const patch of [
   {visibility:'public'},{enabled:false},{ownerId:teacher.sub},
   {entries:[personal.entries[0],personal.entries[0]]},
   {entities:[a,{...b,name:a.name},c]},
   {entities:[a,b,{...c,keyword:a.keyword}]},
   {entities:[a,b,{...c,quiz:{point:'过拟合',questionIds:['p1']}}]},
   {relations:[{id:'missing',source:a.id,target:'absent',relation:'先修'}]},
   {relations:[...personal.relations,{id:'loop',source:c.id,target:a.id,relation:'依赖'}]},
  ]){
   const key=randomUUID();
   await expect(400,student,base,{body:{...personal,...patch},key});
   await expect(404,student,receipt(key));
  }
  assert.equal((await get(student,list('personal'))).total,0);
 });

 await t.test('one create retry produces one private library, invisible even to administrators',async()=>{
  const create=job(student,base,personal);
  const results=await race(create,create);
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  assert.deepEqual(results[0].data,results[1].data);
  own=await remember(create,results[0].data);
  await expect(409,student,base,{key:create.key,body:{...personal,name:'不同内容'}});
  const detail=await get(student,own);
  const conditional={headers:{'if-none-match':libraryTag(detail)}};
  const unchanged=await call(student,own,conditional);
  assert.equal(unchanged.status,304);
  assert.equal(unchanged.headers.get('etag'),libraryTag(detail));
  assert.equal(unchanged.cache,'no-store');
  await expect(404,teacher,own,conditional);
  assert.equal(detail.canEdit,true);
  assert.deepEqual(detail.entries,personal.entries);
  assert.deepEqual(detail.model,{revision:1,entities:personal.entities,relations:personal.relations});
  other=await write(teacher,base,library('教师私人资料'));
  assert.notEqual(other,own);
  assert.deepEqual((await get(student,list('personal'))).items.map(i=>path(i.libraryId)),[own]);
  assert.deepEqual((await get(teacher,list('personal'))).items.map(i=>path(i.libraryId)),[other]);
  for(const actor of [peer,teacher,manager]){
   await denied(actor,own,{...personal,expectedRevision:1});
   await expect(404,actor,receipt(create.key));
  }
  await denied(student,other,{...personal,expectedRevision:1});
  await expect(404,student,own,{body:{...official,expectedRevision:1}});
 });

 await t.test('competing edits commit one version, with atomic content and graph restoration',async()=>{
  const edits=['甲','乙'].map(mark=>job(student,own,{
   ...personal,expectedRevision:1,intro:mark,entries:[{...personal.entries[0],content:mark+'的正文'}],
   entities:[{...personal.entities[0],description:mark+'的说明'}],relations:[],
  }));
  const results=await race(...edits);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const index=results.findIndex(r=>r.status===200),winner=edits[index];
  await remember(winner,results[index].data);
  await expect(404,student,receipt(edits[1-index].key));
  const current=await get(student,own);
  assert.deepEqual(current.entries,winner.body.entries);
  assert.deepEqual(current.model,{revision:2,entities:winner.body.entities,relations:[]});
  const history=own+'/versions';
  const preview=await get(student,history+'/1');
  assert.equal(preview.canEdit,false);
  assert.deepEqual(preview.entries,personal.entries);
  await expect(409,student,own+'/restore',{body:{expectedRevision:1,revision:1}});
  await expect(404,student,own+'/restore',{body:{expectedRevision:2,revision:99}});
  await write(student,own+'/restore',{expectedRevision:2,revision:1});
  const restored=await get(student,own);
  assert.deepEqual(restored.entries,personal.entries);
  assert.deepEqual(restored.model,{revision:3,entities:personal.entities,relations:personal.relations});
  const page=await get(student,history+'?page=1&pageSize=2');
  assert.equal(page.total,3);
  assert.deepEqual(page.items.map(i=>i.revision),[3,2]);
  assert.equal(page.items[0].restoredFrom,1);
  assert.deepEqual((await get(student,history+'/2')).entries,winner.body.entries);
  assert.equal((await get(teacher,other)).model.revision,1);
 });

 await t.test('only the enabled public version and enabled entries are visible outside governance',async()=>{
  shared=await write(manager,base,official);
  const hidden=await write(manager,base,{...official,name:'内部讲义',visibility:'internal'});
  const paused=await write(manager,base,{...official,name:'暂停开放讲义',enabled:false});
  const catalog=list('official');
  assert.equal((await get(manager,catalog)).total,3);
  assert.deepEqual((await get(manager,shared)).entries,official.entries);
  assert.equal((await get(manager,paused)).canEdit,true);
  for(const actor of [student,teacher]){
   const page=await get(actor,catalog);
   assert.equal(page.total,1);
   assert.equal(path(page.items[0].libraryId),shared);
   assert.equal(page.items[0].entryCount,1);
   assert.equal(page.items[0].canEdit,false);
   const detail=await get(actor,shared);
   assert.equal(detail.canEdit,false);
   assert.deepEqual(detail.entries,[official.entries[0]]);
   assert.deepEqual(detail.model,{revision:1,entities:official.entities,relations:official.relations});
   assert.doesNotMatch(JSON.stringify([page,detail]),/retired|停用资料|未公开的旧版内容/);
   for(const url of [hidden,paused,shared+'/versions',shared+'/versions/1'])await expect(404,actor,url);
   await expect(404,actor,shared,{body:{...official,expectedRevision:1}});
   await expect(404,actor,shared+'/restore',{body:{expectedRevision:1,revision:1}});
  }
  await expect(404,student,shared,{body:{...personal,expectedRevision:1}});
  const readerTag=libraryTag(await get(student,shared));
  await expect(304,student,shared,{headers:{'if-none-match':readerTag}});
  await expect(200,manager,shared,{headers:{'if-none-match':readerTag}});
  await write(manager,shared,{...official,expectedRevision:1,enabled:false});
  await expect(404,student,shared,{headers:{'if-none-match':readerTag}});
  // The manager owns both commands, so neither a key nor a version number
  // alone can select a snapshot belonging to a different library.
  const change=saved.find(item=>item.url===shared);
  await expect(409,manager,hidden,{body:change.body,key:change.key});
  await expect(404,manager,hidden+'/restore',{body:{expectedRevision:1,revision:2}});
  assert.equal((await get(manager,hidden)).model.revision,1);
  await expect(404,student,shared);
  await write(manager,shared+'/restore',{expectedRevision:2,revision:1});
  const restored=await get(manager,shared);
  assert.equal(restored.visibility,'internal');
  assert.equal(restored.model.revision,3);
  const records=await get(manager,shared+'/versions');
  assert.deepEqual(records.items.map(v=>[v.visibility,v.enabled,v.name,v.entryCount]),[
   ['internal',true,official.name,2],['public',false,official.name,2],['public',true,official.name,2],
  ]);
  assert.equal((await get(manager,shared+'/versions/1')).visibility,'public');
  assert.equal((await get(student,catalog)).total,0);
  await expect(404,student,shared);
  await write(manager,shared,{...official,expectedRevision:3});
  assert.equal((await get(teacher,shared)).model.revision,4);
 });

 await t.test('restart preserves private and official revisions and replays only the original receipts',async()=>{
  await restart();
  for(const {actor,url,body,key,result} of saved){
   assert.deepEqual(await get(actor,receipt(key)),result);
   assert.deepEqual(await expect(200,actor,url,{body,key}),result);
  }
  assert.equal((await get(student,own+'/versions')).total,3);
  assert.equal((await get(manager,shared+'/versions')).total,4);
  const publication=saved.find(job=>job.url===shared);
  await expect(403,reviewer,receipt(publication.key));
  await expect(403,reviewer,publication.url,{key:publication.key,body:publication.body});
  await expect(404,student,receipt(publication.key));
 });

 await t.test('losing an account or changing its role revokes reads, writes, history and receipts',async()=>{
  await replace(s=>{s.accounts.find(a=>a.id===student.sub).role='教师端'});
  const reassigned={...student,role:'教师端'};
  assert.equal((await get(reassigned,list('personal'))).total,0);
  await denied(reassigned,own,{...personal,expectedRevision:3});
  await expect(404,reassigned,receipt(saved[0].key));
  await expect(404,student,own);
  await replace(s=>{
   for(const account of s.accounts)if([student.sub,manager.sub].includes(account.id))account.enabled=false;
  });
  await expect(404,student,shared);
  await expect(404,manager,shared);
  for(const item of saved.filter(job=>job.actor!==teacher)){
   await expect(404,item.actor,receipt(item.key));
   assert.equal((await send(item)).status,404);
  }
  assert.equal((await get(teacher,shared)).model.revision,4);
  await replace(()=>{});
 });

 await t.test('the same subjects in another school see independent catalogs, IDs and request keys',async()=>{
  const second={...roster,iss:'https://second-school.test'};
  await replaceRoster(pool,second);
  // Run the same HTTP server against the same isolated database for issuer B.
  env.SKILL_SESSION_ISSUER=second.iss;
  await restart();
  assert.equal((await get(student,list('personal'))).total,0);
  assert.equal((await get(manager,list('official'))).total,0);
  await denied(student,own,{...personal,expectedRevision:3});
  await denied(manager,shared,{...official,expectedRevision:4});
  await expect(404,teacher,shared);
  await expect(404,student,receipt(saved[0].key));
  const separate=await expect(200,student,base,{body:personal,key:saved[0].key});
  assert.notEqual(path(separate.libraryId),own);
  env.SKILL_SESSION_ISSUER=roster.iss;
  await restart();
  assert.deepEqual(await get(student,receipt(saved[0].key)),saved[0].result);
  assert.equal((await get(student,own)).model.revision,3);
 });

 await t.test('publication checks apply to entries and entities, including after a policy change',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'library-graph-'));
  const db=join(dir,'safety.sqlite');
  env.CONTENT_SAFETY_DB=db;
  const safety=createContentSafetyService({CONTENT_SAFETY_DB:db});
  try{
   const current=safety.read();
   await restart();
   const term='测试限发词条';
   const flagged=library('历史公开内容','official');
   flagged.entities[0].description=term;
   const published=await write(manager,base,flagged);
   const prior=await get(student,published);
   assert.equal(prior.model.entities[0].description,term);
   const before=await get(student,list('official'));
   assert.ok(before.items.some(row=>path(row.libraryId)===published));
   safety.save(manager,{expectedVersion:current.version,policies:current.policies,
    rules:[{id:'publication',term,scope:'公开发布',level:'高',enabled:true,updatedAt:new Date().toISOString()}]});
   for(const reader of [student,teacher]){
    await expect(404,reader,published,{headers:{'if-none-match':libraryTag(prior)}});
    const visible=await get(reader,list('official'));
    assert.equal(visible.total,before.total-1);
    assert.ok(!visible.items.some(row=>path(row.libraryId)===published));
   }
   assert.equal((await get(manager,published)).model.entities[0].description,term);
   await expect(400,manager,base,{body:{...flagged,name:'审核图谱节点'}});
   const entry=library('审核正文','official');
   entry.entries[0].content=term;
   await expect(400,manager,base,{body:entry});
   const internal=await write(manager,base,{...flagged,name:'内部草稿',visibility:'internal'});
   await expect(400,manager,internal,{body:{...flagged,name:'内部草稿',expectedRevision:1}});
   assert.equal((await get(manager,internal)).visibility,'internal');
   const privateUrl=await write(student,base,{...personal,name:'私人草稿',entities:flagged.entities});
   assert.equal((await get(student,privateUrl)).model.entities[0].description,term);
  }finally{
   safety.close();
   delete env.CONTENT_SAFETY_DB;
   // Release the child process's SQLite handle before removing the fixture on Windows.
   await restart();
   await rm(db,{force:true});
   await rmdir(dir);
  }
 });
});
