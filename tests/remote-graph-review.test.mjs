import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {Pool} from 'pg';
import {catalogueSources} from '../shared/graph-review.ts';
import {courseGraphSchema,graphPath} from '../shared/knowledge-api.ts';
import {textId} from '../shared/text-id.ts';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {execute} from '../server/teaching/commands.ts';
import {migrate,teachingDatabaseReady} from '../server/teaching/db.ts';
import {getCourseGraph} from '../server/teaching/knowledge-graph.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {schoolGrants} from '../server/teaching/school-grants.mjs';
import {applySchoolFeed,configureSchoolSync} from '../server/teaching/school-directory.ts';
import {web} from './deployment-fixture.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {contend,installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';

function proposal(courseId,materialsDigest,expectedRevision=0,material='第一章.pdf',version=1){
 const catalogue=[['训练集','训练集用于拟合模型。'],['验证集','验证集用于评估模型。']]
  .map(([section,focus])=>({material,section,focus,digest:textId(focus)}));
 const [from,to]=catalogueSources(catalogue).values();
 const point=(id,source)=>({id,aliases:[],conditions:'适用条件',counterexample:'反例',sources:[source]});
 const review={courseId,revision:expectedRevision,points:[point('training',from),point('validation',to)],
  declined:[{from,to,kind:'same'}]};
 return {expectedRevision,entities:[
  {id:'training',name:'训练集',description:'拟合模型。'},
  {id:'validation',name:'验证集',description:'评估模型。',quiz:{point:'过拟合',questionIds:['p1']}}
 ],relations:[{id:'first',source:'training',target:'validation',relation:'先修'}],
 questionVersions:[{id:'p1',version}],studio:{action:'propose',materialsDigest,note:'内部提案',data:{catalogue,review}}};
}
const decide=(id,action='approve',expectedRevision=0,note='内部意见')=>({
 expectedRevision,entities:[],relations:[],questionVersions:[],studio:{action,id,note}
});
const actor='T001',colleague='T002',student='S001';

test('teacher review stays on the same locked graph revision across clients, restart and roster updates',async t=>{
 const {request,pool,courseId,otherCourseId,restart}=await teachingTestServer(t,{browser:false,experiments:true});
 const base=graphPath(courseId),history=base+'/versions/1';
 const roster=experimentSnapshot(),course=roster.courses[0];
 async function update(){
  roster.revision++;
  await replaceRoster(pool,roster);
 }
 async function send(user,body,status=200,path=base,key=randomUUID()){
  const response=await request(user,path,{body,key});
  assert.equal(response.status,status,user+' '+path+' '+JSON.stringify(response.data).slice(0,280));
  assert.equal(response.cache,'no-store');
  return response.data;
 }
 const get=async(user=actor,path=base)=>courseGraphSchema.parse(await send(user,undefined,200,path));
 const initialDigest=(await get()).materialsDigest;
 const draft=proposal(courseId,initialDigest);
 const submit=async(user=actor,body=draft)=>{
  const receipt=await send(user,body);
  assert.deepEqual(receipt.targets,[{courseId,revision:body.expectedRevision}]);
  return (await get(user)).pending.id;
 };
 const race=(user,body,keys)=>contend(pool,'LOCK TABLE teaching.events IN SHARE MODE',
  keys.map(key=>()=>request(user,base,{body,key})));

 await t.test('the live roster, source identity, quiz version and graph references govern submission',async()=>{
  assert.match(initialDigest,/^[a-f0-9]{64}$/);
  assert.equal((await get(colleague)).materialsDigest,initialDigest);
  assert.equal((await get(student)).materialsDigest,undefined);
  const elsewhere=await get(actor,graphPath(otherCourseId));
  assert.notEqual(elsewhere.materialsDigest,initialDigest);
  await send(actor,proposal(courseId),409);
  await send(actor,proposal(courseId,elsewhere.materialsDigest),409);
  await send(student,draft,404);
  await send('A001',draft,403);
  await send('S003',undefined,404);
  await send(actor,proposal(otherCourseId,initialDigest),400);
  await send(actor,proposal(courseId,initialDigest,0,'其他教材.pdf'),400);
  await send(actor,proposal(courseId,initialDigest,0,'第一章.pdf',2),409);
  const bad=proposal(courseId,initialDigest);
  bad.studio.data.review.points[0].sources[0].assetId='local-only';
  await send(actor,bad,400);
  await send(actor,{...draft,questionVersions:[]},400);
  await send(actor,{...draft,entities:[],relations:[],questionVersions:[]},400);
  assert.equal((await get()).pending,undefined);
 });

 await t.test('one pending proposal, another teacher required, private notes and author withdrawal',async()=>{
  const results=await race(actor,draft,[randomUUID(),randomUUID()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const {pending,model}=await get();
  assert.equal(model.revision,0);
  assert.equal(pending.mine,true);
  assert.equal(pending.author,'教师甲');
  assert.equal(pending.note,'内部提案');
  assert.deepEqual(pending.data,draft.studio.data);
  assert.deepEqual(pending.model,{revision:0,entities:draft.entities,relations:draft.relations});
  assert.deepEqual((await get(colleague)).pending,{...pending,mine:false});
  const before=await get(student);
  assert.equal(before.model.revision,0);
  assert.doesNotMatch(JSON.stringify(before),/pending|studio|decisions|内部|训练集/);
  const {id}=pending;
  await send(actor,decide(id),403);
  await send(actor,decide(id,'reject'),403);
  await send(colleague,decide(id,'withdraw'),403);
  await send(actor,decide(id,'withdraw'),409,graphPath(otherCourseId));
  await send(colleague,decide(id,'reject',0,' '),400);
  await send(colleague,{...decide(id),entities:draft.entities},400);
  await send(colleague,{...decide(id),questionVersions:draft.questionVersions},400);
  await send(colleague,decide(id,'reject',0,'内部退回理由'));
  await send(colleague,decide(id),409);
  const rejected=await get();
  assert.equal(rejected.pending,undefined);
  assert.equal(rejected.decisions[0].note,'内部退回理由');
  assert.equal(rejected.decisions[0].reviewer,'教师乙');
  assert.deepEqual(await get(student),before);
  const next=await submit();
  assert.notEqual(next,id);
  await send(actor,decide(next,'withdraw'));
  assert.equal((await get()).decisions[0].action,'withdraw');
 });

 await t.test('an approval atomically publishes the submitted version and retries reuse its receipt',async()=>{
  const key=randomUUID();
  const results=await race(actor,draft,[key,key]);
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  assert.deepEqual(results[0].data,results[1].data);
  assert.deepEqual(results[0].data.targets,[{courseId,revision:0}]);
  await send(student,undefined,404,'/receipts/'+key);
  const {id}=(await get()).pending;
  const accept=decide(id);
  const attempts=await race(colleague,accept,[randomUUID(),randomUUID()]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const receipt=attempts.find(r=>r.status===200).data;
  assert.deepEqual(receipt.targets,[{courseId,revision:1}]);
  assert.doesNotMatch(JSON.stringify(receipt),/内部|训练集|review|studio/);
  await restart();
  assert.deepEqual(await send(colleague,accept,200,base,receipt.requestId),receipt);
  assert.deepEqual(await send(actor,draft,200,base,key),results[0].data);
  const {rows}=await pool.query('SELECT count(*)::int AS n FROM teaching.events WHERE request_id=ANY($1::text[])',[[key,receipt.requestId]]);
  assert.equal(rows[0].n,2);
  const teacher=await get();
  assert.equal(teacher.model.revision,1);
  assert.equal(teacher.pending,undefined);
  assert.equal(teacher.decisions[0].id,id);
  assert.equal(teacher.decisions[0].action,'approve');
  assert.equal(teacher.studio.review.revision,1);
  assert.deepEqual(teacher.studio.review.declined,draft.studio.data.review.declined);
  assert.equal(teacher.exclusions,undefined);
  const old=await get(actor,history);
  assert.deepEqual(old.studio,teacher.studio);
  assert.equal(old.decisions,undefined);
  assert.equal(old.pending,undefined);
  assert.equal(old.materialsDigest,undefined);
  await send(student,undefined,404,history);
  const live=await get(student);
  assert.equal(live.materialsDigest,undefined);
  assert.deepEqual(live.studio.review.declined,[]);
  assert.deepEqual(live.exclusions,[[1,2,'same']]);
  assert.deepEqual(live.studio.review.points,teacher.studio.review.points);
  assert.doesNotMatch(JSON.stringify(live),/pending|decisions|内部|教师甲|教师乙|T001|T002/);
  for(const table of ['graph_publications','graph_proposals','graph_decisions'])
   await assert.rejects(pool.query('DELETE FROM teaching.'+table),{code:'55000'});
 });

 await t.test('ordinary edits retain annotations and invalidate pending drafts, protected changes require review',async()=>{
  const {studio,...edit}=proposal(courseId,initialDigest,1);
  const id=await submit(actor,{...edit,studio});
  const [training,validation]=edit.entities;
  for(const overrides of [
   {entities:[{...training,name:'另一个名字'},validation]},
   {entities:[training,{...validation,description:'已修改'}]},
   {entities:[validation],relations:[]},{relations:[]}
  ])await send(colleague,{...edit,...overrides},409);
  assert.equal((await get()).pending.id,id);
  const ordinary={...edit,entities:[training,{...validation,quiz:undefined},{id:'extra',name:'附录',description:'扩展练习'}],questionVersions:[]};
  await send(colleague,ordinary);
  const current=await get();
  assert.equal(current.pending,undefined);
  assert.equal(current.studio.review.revision,2);
  assert.deepEqual(current.studio.review.points,studio.data.review.points);
  await send(colleague,decide(id,'approve',1),409);
  await send(colleague,decide(id,'approve',2),409);
  await send(actor,{expectedRevision:2,revision:1},200,base+'/restore');
  const restored=await get();
  assert.equal(restored.studio.review.revision,3);
  assert.deepEqual(restored.studio.review.points,studio.data.review.points);
  assert.deepEqual(restored.model.entities,draft.entities);
  assert.equal((await get(actor,history)).studio.review.revision,1);
 });

 await t.test('authorization, question or same-title resource changes invalidate stale proposals without blocking a replacement',async()=>{
  course.materials.push('新教材.pdf');
  await update();
  const digest=(await get()).materialsDigest;
  assert.notEqual(digest,initialDigest);
  await send(actor,proposal(courseId,initialDigest,3),409);
  await send(actor,proposal(courseId,digest,3,'新教材.pdf'),409);
  const current=proposal(courseId,digest,3);
  const id=await submit(actor,current);
  course.teacherIds=[colleague];
  await update();
  await send(actor,undefined,404);
  assert.equal((await get(colleague)).pending,undefined);
  await send(colleague,decide(id,'approve',3),409);
  course.teacherIds=[actor,colleague];
  await update();
  assert.equal((await get(colleague)).pending?.id,undefined,'restoring the teacher must not restore the proposal');
  await send(colleague,decide(id,'approve',3),409);
  course.teacherIds=[colleague];
  await update();
  const replacement=await submit(colleague,current);
  course.teacherIds=[actor,colleague];
  await update();
  await send(colleague,decide(id,'approve',3),409);
  assert.equal((await get()).pending.id,replacement);
  await send(colleague,decide(replacement,'withdraw',3));
  const disabled=await submit(actor,current);
  const account=roster.accounts.find(a=>a.id===actor);
  account.enabled=false;
  await update();
  await send(colleague,decide(disabled,'approve',3),409);
  assert.equal((await get(colleague)).pending,undefined);
  const interim=await submit(colleague,current);
  await send(colleague,decide(interim,'withdraw',3));
  account.enabled=true;
  await update();
  const stale=await submit(actor,current);
  const practice=course.questions.find(q=>q.practice);
  practice.version++;
  practice.question+='（新版）';
  await update();
  await send(colleague,decide(stale,'approve',3),409);
  assert.equal((await get()).pending,undefined);
  assert.equal((await get()).materialsDigest,digest);
  course.materials.reverse();
  await update();
  assert.equal((await get()).materialsDigest,digest);
  course.materials.reverse();
  const editing=proposal(courseId,digest,3,'第一章.pdf',2);
  const key=randomUUID();
  const receipt=await send(actor,editing,200,base,key);
  const updated=(await get()).pending.id;
  course.resources[0].version++;
  course.resources[0].content='全新的同名教材。';
  await update();
  const fresh=await get();
  assert.equal(fresh.model.revision,editing.expectedRevision);
  assert.notEqual(fresh.materialsDigest,digest);
  // Replaying a committed request must not recreate the old proposal.
  assert.deepEqual(await send(actor,editing,200,base,key),receipt);
  const staleKey=randomUUID();
  await send(actor,editing,409,base,staleKey);
  await send(actor,undefined,404,'/receipts/'+staleKey);
  await send(colleague,decide(updated,'approve',3),409);
  for(const graph of [await get(),await get(actor,history),await get(student)]){
   assert.equal(graph.studio,undefined);
   assert.equal(graph.exclusions,undefined);
   assert.equal(graph.pending,undefined);
  }
 });

 await t.test('partial revocation removes the entire book from current and historical projections',async()=>{
  const digest=(await get()).materialsDigest;
  const draft=proposal(courseId,digest,3,'第一章.pdf',2);
  const data=draft.studio.data;
  const other=proposal(courseId,digest,3,'新教材.pdf',2).studio.data;
  data.catalogue.unshift(...other.catalogue);
  data.review.points[0].sources.push(...other.review.points[0].sources);
  data.review.declined.push(...other.review.declined);
  const id=await submit(actor,draft);
  await send(colleague,decide(id,'approve',3));
  assert.deepEqual((await get(student)).exclusions,[[3,4,'same'],[1,2,'same']]);
  const published=await get();
  const editing=proposal(courseId,published.materialsDigest,4,'第一章.pdf',2);
  editing.studio.data=published.studio;
  course.materials.pop();
  await update();
  await send(actor,editing,409);
  const refreshed=await get();
  assert.notEqual(refreshed.materialsDigest,published.materialsDigest);
  await send(actor,{...editing,studio:{...editing.studio,materialsDigest:refreshed.materialsDigest}},400);
  const projected=await get(student);
  assert.deepEqual(projected.exclusions,[[1,2,'same']]);
  assert.equal(projected.studio.review.points[0].sources.length,1);
  for(const graph of [projected,await get(),await get(actor,base+'/versions/4')]){
   assert.doesNotMatch(JSON.stringify(graph),/新教材/);
   assert.equal(graph.studio.catalogue.length,2);
  }
  course.materials.push('新教材.pdf');
  await update();
  assert.notEqual((await get()).materialsDigest,published.materialsDigest);
  await send(actor,editing,409);
  for(const graph of [await get(student),await get(),await get(actor,base+'/versions/4')]){
   assert.equal(graph.studio.catalogue.length,2);
   assert.equal(graph.studio.review.points[0].sources.length,1);
  }
 });

 await t.test('recent decisions are limited to ten and closed courses remain readable',async()=>{
  const current=proposal(courseId,(await get()).materialsDigest,4,'第一章.pdf',2);
  for(let i=0;i<10;i++){
   const id=await submit(actor,current);
   await send(actor,decide(id,'withdraw',4,'撤回'+i));
  }
  const id=await submit(actor,current);
  course.phase='已结束';
  await update();
  const ended=await get(colleague);
  assert.equal(ended.canEdit,false);
  assert.equal(ended.materialsDigest,undefined);
  assert.equal(ended.pending,undefined);
  assert.equal(ended.decisions.length,10);
  assert.equal(ended.decisions[0].note,'撤回9');
  assert.equal(ended.decisions[9].note,'撤回0');
  assert.equal((await get(actor,history)).model.revision,1);
  await send(colleague,decide(id,'approve',4),409);
 });
});

test('a disabled and re-enabled resource needs fresh approval even at the same version',async t=>{
 const {pool}=await teachingDatabase(t);
 const roster=teachingSnapshot(),{iss}=roster;
 await migrate(pool);
 const {courseId}=await seedTeaching(pool);
 const user={iss,role:'教师端',sub:actor,courseIds:[courseId]};
 const get=revision=>getCourseGraph(pool,user,courseId,revision);
 const send=(sub,body,kind='graph')=>execute(pool,{...user,sub},randomUUID(),{courseId,kind,body});
 const original=(await get()).materialsDigest;
 const approve=async revision=>{
  await send(actor,proposal(courseId,(await get()).materialsDigest,revision));
  await send(colleague,decide((await get()).pending.id,'approve',revision));
 };
 await approve(0);
 const book=roster.courses[0].resources.find(r=>r.title==='第一章.pdf');
 for(const enabled of [false,true]){
  book.enabled=enabled;
  roster.revision++;
  await replaceRoster(pool,roster);
  assert.equal((await get()).studio?.catalogue.length,undefined,'cannot resurrect a withdrawn book');
 }
 assert.notEqual((await get()).materialsDigest,original);
 await send(actor,{expectedRevision:1,revision:1},'restoreGraph');
 assert.equal((await get()).studio,undefined);
 await approve(2);
 assert.equal((await get()).studio.catalogue.length,2);
 assert.equal((await get(1)).studio,undefined);
});

test('directory deltas revoke only the affected proposal and cannot read it or change material grants',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const snapshot=teachingSnapshot(),{iss,accounts,classes}=snapshot;
 await migrate(pool);
 await initializePilotDatabase({...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:iss,
  PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 const {courseId}=await seedTeaching(pool);
 const url=new URL(connectionString);
 url.username='school_feed_user';
 url.password=randomUUID();
 await pool.query("CREATE ROLE school_feed_user LOGIN PASSWORD '"+url.password+"'");
 await pool.query(schoolGrants('directory',url.username).sql);
 const sync=new Pool({connectionString:url.href,max:1});
 try{
  const {rows:[grants]}=await sync.query(`SELECT
   has_table_privilege('teaching.graph_proposals','SELECT') AS proposals,
   has_column_privilege('teaching.graph_revocations','kind','INSERT') AS materials`);
  assert.deepEqual(grants,{proposals:false,materials:false});
  await configureSchoolSync(pool,iss,{ticket:'GRAPH-1',maxAgeSeconds:600});
  const courses=snapshot.courses.map(({materials,questions,resources,faqs,...section})=>section);
  const submit=change=>applySchoolFeed(sync,iss,{iss,issuedAt:new Date().toISOString(),...change});
  await submit({kind:'snapshot',revision:2,accounts,classes,courses});
  const user={iss,role:'教师端',sub:actor,courseIds:[courseId]};
  const get=()=>getCourseGraph(pool,user,courseId);
  const send=(sub,body)=>execute(pool,{...user,sub},randomUUID(),{kind:'graph',courseId,body});
  const draft=proposal(courseId,(await get()).materialsDigest);
  await send(actor,draft);
  const id=(await get()).pending.id;
  const change=(revision,index,teacherIds)=>submit({kind:'delta',revision,baseRevision:revision-1,
   accounts:[],classes:[],courses:[{...courses[index],teacherIds}],remove:{accounts:[],classes:[],courses:[]}});
  await change(3,1,[]);
  assert.equal((await get()).pending.id,id);
  await change(4,0,[colleague]);
  await change(5,0,[actor,colleague]);
  assert.equal((await get()).pending,undefined);
  await assert.rejects(send(colleague,decide(id)),{status:409});
  await send(actor,draft);
  await send(colleague,decide((await get()).pending.id));
  assert.equal((await get()).model.revision,1);
 }finally{await sync.end()}
});

test('032 retains an approved 031 book and pending proposal until the next actual withdrawal',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,30);
 const roster=teachingSnapshot(),{iss}=roster;
 const {courseId}=await seedTeaching(pool);
 const user={iss,role:'教师端',sub:actor,courseIds:[courseId]};
 const get=()=>getCourseGraph(pool,user,courseId);
 const {studio,...plain}=proposal(courseId);
 await execute(pool,user,randomUUID(),{courseId,kind:'graph',body:plain});
 const {model}=await get();
 await installTeachingRelease(t,pool,31);
 await assert.rejects(get(),{status:503});
 const data=proposal(courseId,undefined,1).studio.data;
 const resources=JSON.stringify([{id:'r1',title:'第一章.pdf',version:1}]);
 await pool.query('INSERT INTO teaching.graph_publications(course_id,revision,data,resources) VALUES($1,1,$2,$3)',
  [courseId,data,resources]);
 const id=randomUUID();
 await pool.query(`WITH p AS (
  INSERT INTO teaching.graph_proposals(id,course_id,iss,author_id,author,base_revision,model,question_versions,data,resources,note)
  VALUES ($1,$2,$3,$4,'教师甲',1,$5,$6,$7,$8,'旧版提案') RETURNING course_id,id)
  INSERT INTO teaching.graph_pending(course_id,proposal_id) SELECT course_id,id FROM p`,
 [id,courseId,iss,actor,model,JSON.stringify(plain.questionVersions),data,resources]);
 for(const version of [32,33]){
  await installTeachingRelease(t,pool,version);
  await assert.rejects(get(),{status:503});
 }
 await migrate(pool);
 const upgraded=await get();
 assert.equal(upgraded.pending.id,id);
 assert.deepEqual(upgraded.studio,data);
 await replaceRoster(pool,teachingSnapshot(2));
 assert.equal((await get()).pending.id,id);
 for(const enabled of [false,true]){
  roster.courses[0].resources[0].enabled=enabled;
  roster.revision=enabled?4:3;
  await replaceRoster(pool,roster);
 }
 const after=await get();
 assert.equal(after.studio,undefined);
 assert.equal(after.pending,undefined);
 assert.notEqual(after.materialsDigest,upgraded.materialsDigest);
});

test('020 and 030 accept legacy graphs and upgrade without changing unannotated history',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,20);
 const {courseId}=await seedTeaching(pool);
 const user={iss:'https://school.test',role:'教师端',sub:actor,courseIds:[courseId]};
 const send=(sub,body,kind='graph')=>execute(pool,{...user,sub},randomUUID(),{courseId,kind,body});
 const {studio,...ordinary}=proposal(courseId);
 await assert.rejects(send(actor,{...ordinary,studio}),{status:503});
 await send(actor,ordinary);
 const original=await getCourseGraph(pool,user,courseId);
 assert.equal(original.model.revision,1);
 assert.equal(original.studio,undefined);
 assert.equal(original.materialsDigest,undefined);
 await installTeachingRelease(t,pool,30);
 assert.equal(await teachingDatabaseReady(pool,user.iss,false),false);
 assert.deepEqual(await getCourseGraph(pool,user,courseId),original);
 await assert.rejects(send(actor,proposal(courseId,undefined,1)),{status:503});
 await Promise.all([migrate(pool),migrate(pool)]);
 await migrate(pool);
 assert.equal(await teachingDatabaseReady(pool,user.iss,false),true);
 const {materialsDigest,...upgraded}=await getCourseGraph(pool,user,courseId);
 assert.match(materialsDigest,/^[a-f0-9]{64}$/);
 assert.deepEqual(upgraded,original);
 await send(actor,proposal(courseId,materialsDigest,1));
 const {pending}=await getCourseGraph(pool,user,courseId);
 await send(colleague,decide(pending.id,'approve',1));
 await send(actor,{expectedRevision:2,revision:1},'restoreGraph');
 const restored=await getCourseGraph(pool,user,courseId);
 assert.equal(restored.model.revision,3);
 assert.equal(restored.studio,undefined);
 assert.equal((await getCourseGraph(pool,user,courseId,2)).studio.review.revision,2);
});

test('the school web role can review and rebind a replaced book without permission to rewrite history',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const snapshot=teachingSnapshot(),{iss}=snapshot;
 await migrate(pool);
 await initializePilotDatabase({...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:iss,
  PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 const {courseId}=await seedTeaching(pool);
 const url=new URL(connectionString);
 url.username='school_web';
 url.password=randomUUID();
 await pool.query("CREATE ROLE school_web LOGIN PASSWORD '"+url.password+"'");
 await pool.query(schoolGrants('web',url.username).sql);
 const db=new Pool({connectionString:url.href,max:1});
 try{
  // A school may install 031 and still run with its pre-upgrade Web grants.
  // Graph reads and proposals must work even with Studio generation disabled.
  const ready=()=>teachingDatabaseReady(db,iss,false);
  assert.equal(await ready(),true);
  for(const [permission,table] of [
   ['SELECT','graph_proposals'],['INSERT','graph_decisions'],['INSERT','graph_publications'],
   ['DELETE','graph_pending'],['UPDATE(proposal_id)','graph_pending'],['SELECT','graph_revocations']
  ]){
   await pool.query('REVOKE '+permission+' ON teaching.'+table+' FROM school_web');
   assert.equal(await ready(),false,permission+' on '+table);
   await pool.query('GRANT '+permission+' ON teaching.'+table+' TO school_web');
  }
  assert.equal(await ready(),true);
  const user={iss,role:'教师端',sub:actor,courseIds:[courseId]};
  const get=()=>getCourseGraph(db,user,courseId);
  const send=(sub,body)=>execute(db,{...user,sub},randomUUID(),{kind:'graph',courseId,body});
  const opening=await get();
  assert.equal(opening.model.revision,0);
  const editing=proposal(courseId,opening.materialsDigest);
  await send(actor,editing);
  const original=(await get()).pending;
  const resources=snapshot.courses[0].resources;
  resources.push({...resources[0],id:'another',content:'同名教材，编号不同。'});
  snapshot.revision++;
  await assert.rejects(replaceRoster(pool,snapshot),{status:400});
  assert.equal((await get()).pending.id,original.id);
  // A disabled historical copy may have the very same title and version.
  resources[0].enabled=false;
  await replaceRoster(pool,snapshot);
  await assert.rejects(send(colleague,decide(original.id)),{status:409});
  const refreshed=await get();
  assert.equal(refreshed.pending,undefined);
  assert.notEqual(refreshed.materialsDigest,opening.materialsDigest);
  await assert.rejects(send(actor,editing),{status:409});
  await send(actor,proposal(courseId,refreshed.materialsDigest));
  const replacement=(await get()).pending;
  await send(colleague,decide(replacement.id));
  const live=await get();
  assert.equal(live.studio.review.revision,1);
  assert.equal(live.decisions[0].id,replacement.id);
  for(const table of ['graph_proposals','graph_decisions','graph_publications']){
   await assert.rejects(db.query('DELETE FROM teaching.'+table),{code:'42501'});
   await assert.rejects(db.query('UPDATE teaching.'+table+' SET course_id=course_id'),{code:'42501'});
  }
  await assert.rejects(db.query('UPDATE teaching.graph_pending SET course_id=course_id'),{code:'42501'});
 }finally{await db.end()}
});
