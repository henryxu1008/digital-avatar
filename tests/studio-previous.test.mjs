import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createPostgresBackend,withBackend} from 'bullmq';
import {textId} from '../shared/text-id.ts';
import {publishedId} from '../shared/published-id.ts';
import {buildPatch} from '../shared/studio-patch.mjs';
import {documentOutput,documentPlanIssue,studioDigestInput,studioPlanInput,studioRequest} from '../shared/studio-batch.mjs';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {execute} from '../server/teaching/commands.ts';
import {getCourseGraph} from '../server/teaching/knowledge-graph.ts';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrateStudio,studioBatches} from '../server/teaching/studio-batch.ts';
import {isPublicationPlan} from '../server/teaching/studio-previous.ts';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

// The actual PostgreSQL worker settles only these deterministic, local replies.
function reply(plan){
 const outline=['实验设计','实验方法','训练数据','验证数据'].map((heading,i)=>{
  const s=plan.sources[i===3?1:0];
  return {id:'K'+(i+1),parent:[null,'K1','K2','K2'][i],source:s.id,heading,text:s.text,evidence:s.text};
 });
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const slides=[{type:'objective',topic:'K1',heading:'目标',bullets:[outline[0].text]},
  ...nodes.map(({topic,heading,text})=>({type:'concept',topic,heading,bullets:[text]})),
  {type:'summary',topic:'K1',heading:'总结',bullets:[outline[0].text]}];
 return JSON.stringify(plan.kind==='思维导图'?{outline,nodes}:{outline,slides});
}

test('previous records and partial regeneration are scoped to the owner, exact adjacent editions and authorized chapter positions',async t=>{
 let queue;
 t.after(async()=>{await queue?.close()});
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await migrateStudio(pool);
 const {courseId,otherCourseId}=await seedTeaching(pool);
 const roster=teachingSnapshot(2),{iss}=roster;
 const user=sub=>({iss,sub,role:sub.startsWith('T')?'教师端':'学生端',courseIds:[courseId]});
 const caller=user('S001'),peer=user('S002');
 const read=actor=>getCourseGraph(pool,actor,courseId);
 async function publish(last){
  const teacher=user('T001'),other=user('T002'),graph=await read(teacher);
  const sections=Array.from({length:12},(_,i)=>({label:'预习'+(i+1),text:'前三册未抽取的教学内容。'+i}));
  sections.push({label:'训练数据',text:'训练数据用于学习模型的参数。'},{label:'验证数据',text:last});
  const {data}=prepareCatalogue(graph,[{material:'第一章.pdf',sections}]);
  const post=(actor,studio)=>execute(pool,actor,randomUUID(),{kind:'graph',courseId,body:{
   expectedRevision:graph.model.revision,entities:[],relations:[],questionVersions:[],studio
  }});
  await post(teacher,{action:'propose',materialsDigest:graph.materialsDigest,data,note:'仅教师可见的意见'});
  await post(other,{action:'approve',id:(await read(other)).pending.id,note:'复核通过'});
  return read(caller);
 }
 let dispatches=0;
 const settled=new Map();
 const receipt=(plan,request)=>({text:reply(plan),digest:textId(studioDigestInput(request)),model:'fixture',
  inputRate:'0',outputRate:'0',inputTokens:1,outputTokens:1,points:0});
 queue=await studioBatches(pool,connectionString,iss,async(actor,request,verify,lookup,{plan}={})=>{
  if(lookup)return settled.has(request.id)?{state:'complete',result:settled.get(request.id)}:{state:'unknown'};
  await verify();
  dispatches++;
  if(actor.sub===peer.sub&&plan.document.patch)throw Error('Local fixture failure');
  return receipt(plan,request);
 });
 const scope=actor=>({action:'course-ai-studio-batch',courseId,ownerId:actor.sub});
 const previous=(actor=caller,fields={})=>queue.handle(actor,{...scope(actor),op:'previous',part:2,revision:2,kind:'思维导图',...fields});
 const body=(actor,plan)=>({...scope(actor),id:plan.id,digest:textId(studioPlanInput(plan))});
 const submit=(actor,plan)=>queue.handle(actor,{...body(actor,plan),op:'submit',plan});
 async function terminal(actor,plan,view,expected){
  for(let i=0;i<300&&!['completed','failed'].includes(view.state);i++){
   await delay(50);
   view=await queue.handle(actor,{...body(actor,plan),op:'read'});
  }
  assert.equal(view.state,expected,view.error);
  return view;
 }
 async function generate(actor,plan,expected='completed'){
  assert.equal(documentPlanIssue(plan),null);
  assert.ok(documentOutput(plan,reply(plan)));
  return terminal(actor,plan,await submit(actor,plan),expected);
 }
 const planFor=(actor,source,kind='思维导图')=>publicationPlan({userId:actor.sub,school:iss,role:actor.role},
  source,publishedSample(source,2),kind,{modelId:3,revision:5},undefined,'比较训练集与验证集');
 const first=await publish('验证集帮助选择模型。');
 const old=planFor(caller,first);
 assert.ok(isPublicationPlan(old));
 assert.equal(isPublicationPlan({...old,id:randomUUID()}),false);
 assert.equal(isPublicationPlan({...old,id:'legacy-id'}),false);
 await assert.rejects(submit(caller,{...old,id:'legacy-id'}),{status:400});
 await generate(caller,old);
 const oldDeck=planFor(caller,first,'课件PPT');
 await generate(caller,oldDeck);
 await assert.rejects(previous(),{status:404});
 const peerMap=planFor(peer,first);
 await generate(peer,peerMap);
 const second=await publish('验证集用于调节超参数。');
 assert.equal((await previous(peer)).record.id,peerMap.id);
 // A stale full plan is never a new purchase. Existing receipts stay readable.
 assert.equal((await submit(caller,oldDeck)).state,'completed');
 const staleDeck=planFor(peer,first,'课件PPT');
 await assert.rejects(submit(peer,staleDeck),{status:409});
 await assert.rejects(previous(peer,{ownerId:caller.sub}),{status:403});
 await assert.rejects(previous(user('T001')),{status:404});
 await assert.rejects(previous(caller,{courseId:otherCourseId}),{status:403});
 await assert.rejects(previous(caller,{part:0}),{status:404});
 await assert.rejects(previous(caller,{part:85}),{status:400});
 await assert.rejects(previous(caller,{revision:1}),{status:404});
 await assert.rejects(previous(caller,{kind:'自测题'}),{status:400});
 await assert.rejects(previous(caller,{id:old.id}),{status:400});
 // More than 20 private documents must not hide the adjacent publication.
 for(let i=0;i<21;i++)await generate(caller,{...old,id:randomUUID()});
 // A publication must match the owner, version and authorized excerpts.
 const spoof=planFor(caller,second);
 const window=spoof.document.coverage.course;
 window.digest=textId('different index');
 spoof.id=publishedId(iss,caller.sub,caller.role,courseId,2,window.digest,2,old.kind);
 spoof.sources[1].text+='私有的非教材片段。';
 await assert.rejects(submit(caller,spoof),{status:409});
 await assert.rejects(submit(peer,planFor(caller,second)),{status:409});
 const {record,chapters}=await previous();
 assert.deepEqual(record.plan,old);
 assert.deepEqual(chapters,first.studio.catalogue.slice(12));
 assert.doesNotMatch(JSON.stringify(await previous()),/未抽取的教学内容|私有的非教材片段|仅教师可见|author|origins/);
 const patched=async(actor,kind='思维导图',source=second)=>{
  const {revision}=source.model;
  const {record,chapters}=await previous(actor,{kind,revision});
  const plan=planFor(actor,source,kind);
  plan.document.patch=buildPatch(record,chapters,source.studio.catalogue,plan,revision);
  assert.ok(plan.document.patch);
  return plan;
 };
 const next=await patched(caller);
 const count=dispatches;
 for(const edit of [
  p=>p.id=randomUUID(),p=>p.goal='改写生成目标',p=>p.document.patch.previous=randomUUID(),
  p=>p.document.patch.digest=textId('wrong'),p=>p.document.patch.root='篡改大纲',
  p=>p.document.patch.slots[0].keep.heading='替换保留的标题',p=>p.sources[1].text+='新的错误片段。'
 ]){
  const invalid=structuredClone(next);
  edit(invalid);
  assert.equal(documentPlanIssue(invalid),null);
  await assert.rejects(submit(caller,invalid),{status:409});
 }
 assert.equal(dispatches,count);
 await generate(caller,next);
 const deck=await patched(caller,'课件PPT');
 await generate(caller,deck);
 const retry=await patched(peer);
 const failed=await generate(peer,retry,'failed');
 const before=dispatches;
 const third=await publish('验证集不能替代独立的测试集。');
 await assert.rejects(previous(),{status:404});
 await assert.rejects(queue.handle(peer,{...body(peer,retry),op:'resume',attempt:failed.attempt}),{status:409});
 assert.equal((await submit(caller,next)).state,'completed');
 assert.equal((await previous(caller,{revision:3})).record.id,next.id);
 assert.equal(dispatches,before);
 // Hold a patch and full plan for each case through another publication.
 // Maps have not dispatched. Decks simulate a crash after settlement.
 const stale=await patched(caller,'思维导图',third),paid=await patched(caller,'课件PPT',third);
 const {Queue}=withBackend(createPostgresBackend);
 const control=new Queue('studio-v1-'+textId(iss).slice(0,24),{connection:{connectionString}});
 const full=planFor(peer,third),fullPaid=planFor(peer,third,'课件PPT');
 let waiting,dispatched,fullWaiting,fullDispatched,fourth;
 try{
  await control.pause();
  waiting=await submit(caller,stale);
  dispatched=await submit(caller,paid);
  fullWaiting=await submit(peer,full);
  fullDispatched=await submit(peer,fullPaid);
  for(const plan of [paid,fullPaid]){
   const request=studioRequest(plan,[]);
   settled.set(request.id,receipt(plan,request));
   await pool.query("UPDATE teaching.studio_batches SET data=data||jsonb_build_object('pendingSince',$1::bigint) WHERE task_id=$2",
    [Date.now(),plan.id]);
  }
  fourth=await publish('验证集有助于比较不同模型。');
  await control.resume();
 }finally{await control.close()}
 const stopped=await terminal(caller,stale,waiting,'failed');
 assert.ok(!stopped.events.some(e=>e.type==='dispatched'));
 const recovered=await terminal(caller,paid,dispatched,'completed');
 assert.ok(recovered.events.some(e=>e.type==='recovered'));
 const fullStopped=await terminal(peer,full,fullWaiting,'failed');
 assert.ok(!fullStopped.events.some(e=>e.type==='dispatched'));
 await assert.rejects(queue.handle(peer,{...body(peer,full),op:'resume',attempt:fullStopped.attempt}),{status:409});
 const fullRecovered=await terminal(peer,fullPaid,fullDispatched,'completed');
 assert.ok(fullRecovered.events.some(e=>e.type==='recovered'));
 assert.equal(dispatches,before);
 assert.equal((await previous(caller,{revision:4,kind:'课件PPT'})).record.id,paid.id);
 const reopen=plan=>queue.handle(caller,{...scope(caller),op:'restore',id:plan.id});
 const list=()=>queue.handle(caller,{...scope(caller),op:'list'});
 assert.equal((await reopen(oldDeck)).state,'completed');
 assert.ok((await list()).rows.some(r=>r.id===paid.id));
 roster.courses[0].resources[0].version++;
 roster.courses[0].resources[0].content='同名资源替换';
 await replaceRoster(pool,roster);
 await assert.rejects(previous(caller,{revision:4,kind:'课件PPT'}),{status:404});
 await assert.rejects(submit(peer,planFor(peer,fourth)),{status:409});
 assert.equal(dispatches,before);
 await assert.rejects(reopen(paid),{status:404});
 await assert.rejects(queue.handle(caller,{...body(caller,paid),op:'read'}),{status:404});
 await assert.rejects(submit(caller,oldDeck),{status:404});
 const remaining=await list();
 assert.equal(remaining.rows.length,20);
 assert.ok(remaining.rows.every(row=>row.id[14]==='4'));
 assert.equal(dispatches,before);
 const replacement=await publish('重审后可以生成新的成果。');
 const current=planFor(caller,replacement);
 await generate(caller,current);
 assert.equal((await reopen(current)).state,'completed');
 assert.equal((await list()).rows[0].id,current.id);
 await assert.rejects(reopen(paid),{status:404});
});
