import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createContentSafetyService} from '../server/content-safety.mjs';
import test from 'node:test';
import {makeSkillPackage,exportSkillPackage} from '../src/skill-package.ts';
import {teachingTestServer,experimentSnapshot} from './teaching-test-server.mjs';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {resourceListSchema,resourceSchema,mountsSchema} from '../shared/resource-api.ts';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';
import {contend} from './teaching-postgres.mjs';

const person='S001',peer='S002',manager='A001',teacher='T001';
const entry=(kind,title,patch={})=>({kind,title,text:'',indexed:false,published:false,links:[],expectedRevision:0,...patch});
const library=(scope,name)=>({scope,name,intro:'',enabled:true,visibility:scope==='personal'?'internal':'public',
 entries:[],entities:[],relations:[],expectedRevision:0});
const path=id=>'/resources/'+id;
const pin=({resourceId,revision})=>({resourceId,revision});
const content=({resourceId,revision})=>path(resourceId)+'/content?revision='+revision;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const search=(word,mode='hybrid',avatar='')=>'/resources/search?q='+encodeURIComponent(word)+'&mode='+mode+(avatar?'&avatarId='+avatar:'');
const avatar={name:'自习伙伴',intro:'',identity:'',values:'',style:'',boundaries:'',expectedRevision:0};

async function setup(t){
 const service=await teachingTestServer(t,{experiments:true,browser:false});
 const {request,pool,env}=service;
 function actor(sub){
  return {sub,role:sub===manager?'管理端':sub===teacher?'教师端':'学生端',iss:env.SKILL_SESSION_ISSUER,
   courseIds:[service.courseId,service.otherCourseId],permissions:sub===manager?['knowledge:manage']:[]};
 }
 async function call(sub,url,options={}){
  return request(sub,url,{...options,overrides:{...actor(sub),...options.overrides}});
 }
 async function expect(status,sub,url,options={}){
  const res=await call(sub,url,options);
  assert.equal(res.status,status,url+' '+(Buffer.isBuffer(res.data)?'bytes':JSON.stringify(res.data).slice(0,200)));
  assert.equal(res.cache,'no-store');
  return res.data;
 }
 async function file(sub,name,purpose,data){
  const bytes=Buffer.from(data),sha256=sha(bytes);
  const {fileId}=await beginResourceFile(pool,actor(sub),randomUUID(),{name,purpose,size:bytes.length,sha256});
  await putResourcePart(pool,actor(sub),fileId,0,sha256,bytes);
  await completeResourceFile(pool,actor(sub),fileId);
  return fileId;
 }
 const get=(sub,url)=>expect(200,sub,url);
 const save=(sub,body,key=randomUUID())=>expect(200,sub,'/resources',{body,key});
 return {...service,actor,call,expect,get,file,save};
}

test('personal resource graph survives restart, enforces consent, serializes competing devices and retires pins',async t=>{
 const {restart,pool,call,get,expect,file,save}=await setup(t);
 const {avatarId}=await expect(200,person,'/avatars',{body:avatar});
 const mount='/avatars/'+avatarId+'/resources';
 const {libraryId}=await expect(200,person,'/library-graphs',{body:library('personal','统计')});
 const source='第一章 样本\nThe central limit theorem governs sample means.\n禁止共享本机草稿。';
 const fileId=await file(person,'教材.txt','knowledge',source);
 const body=entry('knowledge','教材',{fileId,library:{libraryId,revision:1},indexed:true});
 const key=randomUUID();
 const [doc,again]=await Promise.all([save(person,body,key),save(person,body,key)]);
 assert.deepEqual(doc,again);
 await restart();
 assert.deepEqual(await get(person,'/resources/receipts/'+key),doc);
 assert.deepEqual(await save(person,body,key),doc);
 assert.equal((await get(person,'/resources')).total,1);
 await expect(409,person,'/resources',{body:{...body,title:'其他'},key});
 const item=resourceSchema.parse(await get(person,path(doc.resourceId)));
 assert.equal(item.indexed,true);
 assert.equal(item.file.sha256,sha(source));
 assert.equal(item.fragmentCount,3);
 const fragments=await get(person,path(doc.resourceId)+'/fragments?revision=1&page=2&pageSize=1');
 assert.match(fragments.items[0].text,/central/);
 assert.deepEqual(Object.keys(fragments.items[0]).sort(),['location','text']);
 assert.deepEqual(await expect(200,person,content(doc),{binary:true}),Buffer.from(source));
 for(const other of [peer,teacher,manager]){
  for(const url of [path(doc.resourceId),content(doc),path(doc.resourceId)+'/fragments','/resources/receipts/'+key])
   await expect(404,other,url);
  assert.equal((await get(other,search('central'))).items.length,0);
 }
 await expect(404,peer,'/resources',{body});
 await expect(403,manager,'/resources',{overrides:{permissions:['experiments:manage','experiments:finalize']}});
 await expect(401,'visitor:test','/resources',{overrides:{role:'访客端'}});
 const note=entry('note','笔记',{text:'optinprivate 课堂心得'});
 const privateNote=await save(person,note);
 assert.equal((await get(person,search('optinprivate'))).items.length,0);
 const edit={...note,resourceId:privateNote.resourceId,expectedRevision:1,indexed:true};
 const attempts=[randomUUID(),randomUUID()];
 const race=await contend(pool,'LOCK TABLE teaching.asset_versions IN SHARE MODE',attempts.map((key,i)=>
  ()=>call(person,'/resources',{key,body:{...edit,text:edit.text+' '+i}})));
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 const win=race.findIndex(r=>r.status===200);
 await expect(404,person,'/resources/receipts/'+attempts[1-win]);
 const v2=race[win].data;
 assert.deepEqual(await save(person,{...edit,text:edit.text+' '+win},attempts[win]),v2);
 assert.equal((await get(person,search('optinprivate','text'))).items[0].revision,2);
 const pkg=makeSkillPackage('statistics','统计工具','描述统计。',[{path:'lib/example.txt',content:'abc',encoding:'utf8'}]);
 const zip=exportSkillPackage(pkg);
 const skill=await save(person,entry('skill','统计技能',{fileId:await file(person,'statistics.zip','skill',zip)}));
 assert.deepEqual(await expect(200,person,content(skill),{binary:true}),Buffer.from(zip));
 await expect(400,person,'/resources',{body:entry('skill','无效的技能包',{fileId:await file(person,'SKILL.md','skill','缺少元数据')})});
 await expect(400,person,'/resources',{body:entry('skill','错用教材',{fileId})});
 const voice=await save(person,entry('voice','私人音色',{text:'本人的语音别名'}));
 const grant={expectedRevision:0,avatarRevision:1,links:[doc,skill,v2,voice].map(pin)};
 const saves=[grant,{...grant,links:[...grant.links].reverse()}].map(body=>({key:randomUUID(),body}));
 const simultaneous=await contend(pool,'LOCK TABLE teaching.avatar_mounts IN SHARE MODE',
  saves.map(change=>()=>call(person,mount,change)));
 assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409]);
 const accepted=simultaneous.findIndex(r=>r.status===200);
 assert.equal(simultaneous[accepted].data.revision,1);
 assert.deepEqual((await get(person,mount)).links,saves[accepted].body.links);
 assert.deepEqual(await expect(200,person,mount,saves[accepted]),simultaneous[accepted].data);
 await expect(404,person,'/resources/receipts/'+saves[1-accepted].key);
 await expect(404,peer,mount);
 await expect(409,person,mount,{body:grant});
 assert.equal(mountsSchema.parse(await get(person,mount)).unavailable,0);
 for(const mode of ['text','vector','hybrid']){
  const {items}=await get(person,search('central limit',mode,avatarId));
  assert.ok(items.some(hit=>hit.resourceId===doc.resourceId&&hit.location&&hit.text.includes('central')));
 }
 await save(person,{...edit,indexed:false,expectedRevision:2});
 assert.equal((await get(person,search('optinprivate','text',avatarId))).items.length,0);
 assert.equal((await get(person,path(privateNote.resourceId)+'/fragments')).total,0);
 assert.equal((await get(person,mount)).unavailable,1);
 const archived=await expect(200,person,path(doc.resourceId)+'/archive',{body:{expectedRevision:1}});
 assert.equal(archived.revision,2);
 await expect(404,person,content(doc));
 assert.equal((await get(person,search('central','text'))).items.length,0);
 const restored=await expect(200,person,path(doc.resourceId)+'/restore',{body:{expectedRevision:2}});
 assert.equal(restored.revision,3);
 assert.equal((await get(person,path(doc.resourceId))).indexed,false);
 assert.equal((await get(person,mount)).unavailable,2);
 await expect(404,person,content(doc));
 assert.deepEqual(await expect(200,person,content(restored),{binary:true}),Buffer.from(source));
 await expect(409,person,mount,{body:{...grant,expectedRevision:1}});
 await expect(200,person,'/avatars/'+avatarId+'/archive',{body:{expectedRevision:1}});
 await expect(404,person,mount);
 await expect(200,person,'/avatars/'+avatarId+'/restore',{body:{expectedRevision:2}});
 assert.deepEqual((await get(person,mount)).links,[]);
 assert.equal(resourceListSchema.parse(await get(person,'/resources')).total,4);
});

test('publication requires active official source and exact dependency versions, including after re-publication',async t=>{
 const {get,expect,file,save,pool}=await setup(t);
 const graph=library('official','校级知识');
 const {libraryId}=await expect(200,manager,'/library-graphs',{body:graph});
 const fileId=await file(manager,'course.txt','knowledge','Leibniz 公式与导数');
 const input=entry('knowledge','公开原件',{indexed:true,fileId,published:true,library:{libraryId,revision:1}});
 const doc=await save(manager,input);
 const official=await save(manager,entry('officialAvatar','校级分身',{text:'辅导',published:true,
  library:input.library,links:[pin(doc)]}));
 assert.equal((await get(person,path(official.resourceId))).links[0].revision,1);
 await expect(404,person,'/resource-files/'+fileId+'/content');
 assert.match((await expect(200,person,content(doc),{binary:true})).toString(),/Leibniz/);
 const {avatarId}=await expect(200,person,'/avatars',{body:avatar});
 const mount='/avatars/'+avatarId+'/resources';
 await expect(200,person,mount,{body:{expectedRevision:0,avatarRevision:1,links:[pin(doc)]}});
 assert.equal((await get(person,search('Leibniz','text',avatarId))).items.length,1);
 const edit='/library-graphs/'+libraryId;
 await expect(200,manager,edit,{body:{...graph,expectedRevision:1,enabled:false,visibility:'internal'}});
 for(const url of [content(doc),path(doc.resourceId),path(doc.resourceId)+'/fragments',path(official.resourceId)])await expect(404,person,url);
 assert.equal((await get(person,search('Leibniz'))).items.length,0);
 assert.equal((await get(person,mount)).unavailable,1);
 await expect(200,manager,edit,{body:{...graph,expectedRevision:2}});
 await expect(404,person,content(doc));
 await expect(409,manager,'/resources',{body:{...input,resourceId:doc.resourceId,expectedRevision:1}});
 const next=await save(manager,{...input,library:{libraryId,revision:3},resourceId:doc.resourceId,expectedRevision:1});
 assert.equal(next.revision,2);
 await expect(404,person,content(doc));
 await expect(404,person,path(official.resourceId));
 assert.equal((await get(person,search('Leibniz','text',avatarId))).items.length,0);
 assert.equal((await get(person,search('Leibniz','text'))).items.length,1);
 const roster=experimentSnapshot(2);
 roster.accounts.find(a=>a.id===person).enabled=false;
 await replaceRoster(pool,roster);
 for(const url of [content(next),'/resources',mount,search('Leibniz')])await expect(404,person,url);
});

test('official ZIP approval covers package files and expires when publication rules change',async t=>{
 const {env,file,expect,get,save,restart,actor}=await setup(t);
 const dir=await mkdtemp(join(tmpdir(),'school-skill-'));
 const db=join(dir,'rules.sqlite');
 env.CONTENT_SAFETY_DB=db;
 const safety=createContentSafetyService({CONTENT_SAFETY_DB:db});
 function changeRule(term){
  const {version,policies}=safety.read();
  safety.save(actor(manager),{expectedVersion:version,policies,rules:[
   {id:'publication',term,scope:'公开发布',level:'高',enabled:true,updatedAt:new Date().toISOString()}]});
 }
 try{
  changeRule('初始限发词条');
  await restart();
  const {libraryId}=await expect(200,manager,'/library-graphs',{body:library('official','技能发布')});
  const term='脚本新限发词条';
  const pkg=makeSkillPackage('example','统计工具','描述统计。',[
   {path:'lib/example.txt',content:term,encoding:'utf8'}]);
  const zip=exportSkillPackage(pkg);
  const input=entry('skill','统计技能',{fileId:await file(manager,'example.zip','skill',zip),
   published:true,library:{libraryId,revision:1}});
  const saved=await save(manager,input);
  const {avatarId}=await expect(200,person,'/avatars',{body:avatar});
  const mount='/avatars/'+avatarId+'/resources';
  await expect(200,person,mount,{body:{expectedRevision:0,avatarRevision:1,links:[pin(saved)]}});
  await restart();
  assert.deepEqual(await expect(200,person,content(saved),{binary:true}),Buffer.from(zip));
  changeRule(term);
  await expect(404,person,content(saved));
  assert.equal((await get(person,mount)).unavailable,1);
  assert.equal((await get(manager,path(saved.resourceId))).available,false);
  const edit={...input,resourceId:saved.resourceId,expectedRevision:1};
  await expect(403,manager,'/resources',{body:edit});
  changeRule('其他限发词条');
  await expect(404,person,content(saved));
  const next=await save(manager,edit);
  assert.deepEqual(await expect(200,person,content(next),{binary:true}),Buffer.from(zip));
  assert.equal((await get(person,mount)).unavailable,1);
 }finally{
  safety.close();
  delete env.CONTENT_SAFETY_DB;
  await restart();
  await rm(db,{force:true});
  await rmdir(dir);
 }
});

test('workspace files stay private across devices and require a live assignment for their run link',async t=>{
 const {file,expect,get,save,restart,pool,courseId}=await setup(t);
 const templateId=randomUUID(),assignmentId=randomUUID();
 const url=experimentBase(courseId);
 const version=await expect(200,manager,url+experimentPaths.expTemplate,{
  overrides:{permissions:['experiments:manage','experiments:finalize']},
  body:{templateId,expectedRevision:0,enabled:true,title:'资源快照实验',references:'统计资料',
   guide:'对照资料。',acceptance:'一份报告',rewardPoints:0,teacherRewardPoints:0},
 });
 assert.ok(version);
 await expect(200,teacher,url+experimentPaths.expAssign,{body:{
  assignmentId,templateId,templateVersion:1,studentIds:[person],rosterVersion:1,dueAt:new Date(Date.now()+86400000).toISOString(),
 }});
 const {rows:[run]}=await pool.query('SELECT id FROM teaching.experiment_runs WHERE assignment_id=$1',[assignmentId]);
 const bytes=Buffer.from('item,count\nsource,17');
 const asset=entry('workspace','实验数据',{runId:run.id,fileId:await file(person,'results.csv','workspace',bytes)});
 await expect(404,peer,'/resources',{body:{...asset,fileId:await file(peer,'results.csv','workspace',bytes)}});
 const saved=await save(person,asset);
 await restart();
 assert.equal((await get(person,path(saved.resourceId))).runId,run.id);
 assert.deepEqual(await expect(200,person,content(saved),{binary:true}),bytes);
 await expect(404,teacher,content(saved));
 await expect(404,peer,content(saved));
 const roster=experimentSnapshot(2);
 roster.classes[0].studentIds=roster.classes[0].studentIds.filter(id=>id!==person);
 roster.classes[1].studentIds.push(person);
 await replaceRoster(pool,roster);
 await expect(404,person,content(saved));
 assert.equal((await get(person,'/resources?kind=workspace')).total,0);
});
