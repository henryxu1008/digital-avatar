import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {teachingDatabase} from './teaching-postgres.mjs';
import {loadRedis} from './p6-load-redis.mjs';
import {env as base} from './managed-skill-fixture.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {meteringPool} from '../server/conversation-runtime.mjs';
import {walletRuntime} from '../server/wallet-transactions.mjs';
import {initializeScript} from '../server/wallet-scripts.mjs';
import {personalInput} from '../shared/personal-studio-format.mjs';
import {createProductionServer} from '../server/production.mjs';
import {teachingTestClient} from './teaching-test-client.mjs';
import {schoolFlashcardWeb} from './school-flashcard-web-fixture.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';

for(const [sub,role] of [['S001','学生端'],['T001','教师端']]) test(role+' formal private Studio validates output before charging, settles on the general route and never buys the completed receipt twice', {timeout:180000},async t=>{
 const {pool,connectionString}=await teachingDatabase(t),{redis}=await loadRedis(t);
 const env={...base,PLATFORM_ORIGIN:base.SKILL_ALLOWED_ORIGIN,TEACHING_DATABASE_URL:connectionString},iss=env.SKILL_SESSION_ISSUER,actor={iss,sub,role,courseIds:[]};
 await migrate(pool);const courseMap=await replaceRoster(pool,{...teachingSnapshot(),iss}),courseIds=[...courseMap.values()];
 const managedIssuer=createHash('sha256').update(iss).digest('hex'),slot='platform-models:v1:'+managedIssuer;
 await redis(['SET',slot,JSON.stringify({ids:[9,11],revision:7,routing:{restrictUsers:false,allowedUserIds:[],sensitiveCourseIds:[],automaticRouting:false,scenes:{'通用对话':9,'课堂答疑':11}}})]);
 await redis(['SET','course-ai:config:9',JSON.stringify({managedIssuer,kind:'local-compatible',model:'fixture',endpoint:'http://127.0.0.1:9999/v1',revision:1,enabled:true,inputRate:'1',outputRate:'2'})]);
 await redis(['SET','course-ai:config:11',await redis(['GET','course-ai:config:9'])]);
 const meter=meteringPool(env),journal=walletRuntime(env,redis),opening=5000000,balance='wallet:units:'+sub,usage='skill:usage:'+sub;
 let valid=false,unknown=false,calls=0;
 const spec={kind:'知识卡片与学习笔记',count:1,content:'正比例与反比例的变化规律。'};
 const gateway=createSkillGateway({env,redis:journal.client,teachingPool:()=>pool,accountingPool:()=>meter,fetcher:async(url,init)=>{
   calls++;assert.equal(new URL(url).hostname,'127.0.0.1');
   const envelope=JSON.parse(init.body);assert.ok(envelope.messages.some(m=>m.role==='system'&&m.content.includes('个人学习场景')));
   // A supplier error can use the same words as a trusted local validation
   // failure; its dispatch outcome is still unknown until a real receipt.
   if(unknown)return Response.json({error:{message:'个人学习成果未通过结构或个人原文校验，不扣平台积分。'}},{status:502});
   const cards=Array.from({length:4},(_,i)=>({heading:'知识点'+i,text:'比较规律'+i,source:'D1',evidence:valid?'正比例与反比例':'并非该人的主题'}));
   return Response.json({choices:[{message:{content:JSON.stringify({cards})},finish_reason:'stop'}],usage:{prompt_tokens:1000,completion_tokens:500,total_tokens:1500}});
 }});
 try{
  assert.deepEqual((await gateway.conversation.models(actor)).map(m=>m.modelId),[9,11]);
  assert.deepEqual((await gateway.conversation.models(actor,'通用对话')).map(m=>m.modelId),[9]);
  await journal.client(['EVAL',initializeScript,6,balance,'skill:hold:'+sub,usage,'voice:usage:'+sub,'payment:ledger:'+sub,'account:ledger:'+sub,opening,JSON.stringify({id:'initialize:'+sub,actor:'A001',accountId:sub,units:opening,kind:'initialize',time:new Date().toISOString()})]);
  const run=id=>gateway.conversation.invoke(actor,{id,modelId:9,revision:1,input:JSON.stringify(personalInput(spec)),personalStudio:spec},{signal:new AbortController().signal,begin:async()=>{},delta:async()=>{},verify:async()=>{},commit:fn=>fn()});
  const bad=randomUUID();await assert.rejects(run(bad),/个人学习成果未通过/);assert.equal(await redis(['GET',balance]),String(opening));assert.equal(await gateway.conversation.lookup(actor,bad),undefined);
  valid=true;const id=randomUUID(),reply=await run(id),artifact=JSON.parse(JSON.parse(reply.text).answer);
  assert.equal(artifact.kind,spec.kind);assert.equal(artifact.cards.length,4);assert.equal(reply.points,2);
  assert.deepEqual(await gateway.conversation.lookup(actor,id),reply);assert.deepEqual(await run(id),reply);assert.equal(calls,2);
  assert.equal(await redis(['GET',balance]),String(opening-20000));assert.equal(await redis(['LLEN',usage]),1);
  const entry=JSON.parse((await redis(['LRANGE',usage,0,0]))[0]);assert.equal(entry.routingEvidence.scene,'通用对话');assert.equal(entry.courseId,undefined);

  // Formal HTTP routes and autonomous worker, same real local PostgreSQL,
  // same metered wallet and Redis receipt journal as the gateway above.
  const server=createProductionServer({env,gateway});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
   const port=server.address().port,origin=env.PLATFORM_ORIGIN;
   const request=teachingTestClient({origin,env}).requestFor(port,origin,iss);
   const path='/personal-studio',body={spec,modelId:9,revision:1};
   const call=async(route,status,opts={})=>{
    const r=await request(sub,route,{overrides:{courseIds:[]},...opts});
    assert.equal(r.status,status,route+': '+JSON.stringify(r.data));return r.data;
   };
   const wait=async(taskId,status)=>{
    for(let i=0;i<200;i++){
     const row=await call(path+'/'+taskId,200);
     if(!['queued','running'].includes(row.status)){assert.equal(row.status,status);return row}
     await delay(100);
    }
    assert.fail('Task did not finish: '+taskId);
   };
   const bill=async()=>({balance:await redis(['GET',balance]),usage:await redis(['LLEN',usage]),
    settlements:(await pool.query('SELECT count(*)::int n FROM teaching.ai_settlements WHERE iss=$1',[iss])).rows[0].n});
   const ledger=async(taskId)=>{
    const batch=createHash('sha256').update(JSON.stringify([iss,sub,'course',taskId])).digest('hex');
    return (await pool.query('SELECT outcome,receipt_confirmed FROM teaching.studio_provider_calls WHERE iss=$1 AND batch_key=$2 ORDER BY ordinal',[iss,batch])).rows;
   };
   const job=async(taskId)=>(await pool.query('SELECT status,request_digest,dispatched_at,points,delivery_pending,lease_until FROM teaching.conversation_tasks WHERE id=$1',[taskId])).rows[0];

   valid=false;const before=await bill(),key=randomUUID(),original=await call(path,200,{body,key});
   const failed=await wait(original.taskId,'failed');
   assert.equal(failed.points,0);assert.equal(failed.output,undefined);
   const row=await job(original.taskId);assert.ok(row.dispatched_at&&row.request_digest);assert.equal(row.delivery_pending,false);
   assert.deepEqual(await bill(),before);assert.deepEqual(await ledger(original.taskId),[{outcome:'rejected',receipt_confirmed:false}]);
   assert.equal(await gateway.conversation.lookup(actor,original.taskId),undefined);
   assert.deepEqual((await pool.query('SELECT kind,body FROM teaching.conversation_events WHERE task_id=$1 ORDER BY seq',[original.taskId])).rows.map(r=>r.kind),['dispatch','failed']);
   assert.match((await pool.query("SELECT body FROM teaching.conversation_events WHERE task_id=$1 AND kind='failed'",[original.taskId])).rows[0].body,/不扣平台积分/);
   assert.equal((await pool.query("SELECT count(*)::int n FROM teaching.conversation_messages WHERE task_id=$1 AND role='assistant'",[original.taskId])).rows[0].n,0);
   assert.deepEqual(await call(path,200,{body,key}),original);assert.deepEqual(await call('/conversations/receipts/'+key,200),original);
   assert.equal(calls,3);

   valid=true;const retried=await call(path,200,{body,key:randomUUID()});
   assert.notEqual(retried.taskId,original.taskId);
   const complete=await wait(retried.taskId,'completed');assert.equal(complete.points,2);assert.equal(complete.output.kind,spec.kind);
   const after=await bill();assert.deepEqual(after,{balance:String(Number(before.balance)-20000),usage:before.usage+1,settlements:before.settlements+1});
   assert.deepEqual(await ledger(retried.taskId),[{outcome:'validated',receipt_confirmed:true}]);
   await call(path+'/'+original.taskId+'/remove',200,{body:{}});await call(path+'/'+original.taskId,404);
   assert.deepEqual(await call(path,200,{body,key}),original);assert.equal(calls,4);

   unknown=true;const unresolvedBody={...body,spec:{...spec,content:'直线与曲线的比较。'}},unresolvedKey=randomUUID();
   const pending=await call(path,200,{body:unresolvedBody,key:unresolvedKey});
   const uncertain=await wait(pending.taskId,'uncertain');assert.equal(uncertain.points,null);assert.equal(uncertain.output,undefined);
   assert.ok((await job(pending.taskId)).dispatched_at);
   await call(path,409,{body:unresolvedBody});await call(path+'/'+pending.taskId+'/remove',409,{body:{}});
   assert.deepEqual(await call(path,200,{body:unresolvedBody,key:unresolvedKey}),pending);
   await pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 second' WHERE id=$1",[pending.taskId]);
   // Receipt-only recovery (never transport) even after the original
   // dispatch lease expires.
   const {runNextConversation}=await import('../server/teaching/conversation-tasks.ts');
   await runNextConversation(pool,{issuer:iss,gateway:gateway.conversation,enabled:true,allowed:async()=>true});
   // Either the explicit drain or the HTTP service's concurrent drain won.
   // Enforce a fresh recovery lease, not merely the old uncertain status.
   let recovered;
   for(let i=0;i<50;i++){recovered=await job(pending.taskId);if(recovered.lease_until?.getTime()>Date.now())break;await delay(100)}
   assert.ok(recovered.lease_until?.getTime()>Date.now());assert.equal(recovered.status,'uncertain');assert.deepEqual(await bill(),after);assert.equal(calls,5);
   if(role==='教师端'){
    unknown=false;valid=true;
    const restricted=await schoolFlashcardWeb(t,{pool,env,redis,courseId:courseIds[0],otherCourseId:courseIds[1]}),sharingRequest=restricted.request;
    const shareCall=async(who,route,status,opts={})=>{const r=await sharingRequest(who,route,opts);assert.equal(r.status,status,route+' '+JSON.stringify(r.data));return r.data};
    const newBody={...body,spec:{kind:'记忆闪卡',content:'正比例与反比例 · 教师私有输入不向学生发布',count:4}};
    // The ordinary personal endpoint rejects attempts to smuggle any mounted
    // content or a different conversation as a Studio source.
    await shareCall('T001',path,400,{body:{...newBody,selection:{avatar:'not-authorized'}}});
    await shareCall('T001',path,400,{body:{...newBody,spec:{...newBody.spec,roomId:randomUUID()}}});
    const created=await call(path,200,{body:newBody}),completed=await wait(created.taskId,'completed'),url='/teacher-flashcards/'+created.taskId;
    assert.equal(completed.output.kind,'记忆闪卡');
    const state=await shareCall('T001',url,200);
    assert.deepEqual(state.targets.map(c=>c.courseId),courseIds);
    await shareCall('T002',url,404);await shareCall('S001',url,403);
    assert.equal(state.draft.title,'教师记忆闪卡','first publishable draft must not default to the private prompt');
    const draft={title:state.draft.title,cards:completed.output.cards.map((c,i)=>({heading:c.heading,text:i===0?'作者确认可公开讲解的答案':c.text}))};
    const source={kind:'personal'},saved=await shareCall('T001',url+'/draft',200,{body:{source,draft,expectedRevision:0}});
    const selected=state.targets[0],pub={action:'publish',source,expectedVersion:0,draftRevision:saved.revision,targets:[{courseId:selected.courseId,rosterVersion:selected.rosterVersion}]};
    await shareCall('T001',url+'/publication',409,{body:{...pub,targets:[{courseId:999999,rosterVersion:1}]}});
    const key=randomUUID(),written=await shareCall('T001',url+'/publication',200,{body:pub,key});
    assert.deepEqual(await shareCall('T001',url+'/publication',200,{body:pub,key}),written);
    const studentList='/shared-flashcards',entry=studentList+'/'+created.taskId+'?version=1';
    const a=await shareCall('S001',entry,200),b=await shareCall('S002',entry,200);
    assert.deepEqual(a,b);assert.equal(a.title,draft.title);assert.equal(a.cards[0].text,draft.cards[0].text);assert.deepEqual(Object.keys(a.cards[0]).sort(),['heading','label','source','text']);
    assert.ok(!JSON.stringify(a).includes('教师私有输入')&&!JSON.stringify(a).includes('正比例与反比例'));
    assert.equal((await shareCall('S003',studentList,200)).items.length,0);
    await shareCall('S003',entry,404);
    const publishedTitle='教师确认可分享的闪卡',edited=await shareCall('T001',url+'/draft',200,{body:{source,draft:{...draft,title:publishedTitle},expectedRevision:1}});
    assert.equal((await shareCall('S001',entry,200)).title,'教师记忆闪卡','private edited title is not released automatically');
    await shareCall('T001',url+'/publication',200,{body:{...pub,expectedVersion:1,draftRevision:edited.revision}});
    const revisedEntry=studentList+'/'+created.taskId+'?version=2';
    assert.equal((await shareCall('S001',revisedEntry,200)).title,publishedTitle);
    await shareCall('S001',entry,404);
    const original=await pool.query('SELECT references_used FROM teaching.conversation_tasks WHERE id=$1',[created.taskId]);
    // Simulated legacy/corrupt mounted-source receipt must fail closed even
    // when it carries a completed task id and a matching wallet receipt.
    await pool.query("UPDATE teaching.conversation_tasks SET references_used=$2 WHERE id=$1",[created.taskId,JSON.stringify({citations:[{privateResource:'private-id'}]})]);
    await shareCall('S001',revisedEntry,404);await shareCall('T001',url,404);
    await pool.query("UPDATE teaching.conversation_tasks SET references_used=$2 WHERE id=$1",[created.taskId,JSON.stringify(original.rows[0].references_used)]);
    await shareCall('T001',url+'/publication',200,{body:{action:'withdraw',expectedVersion:2}});
    await shareCall('S001',revisedEntry,404);
    const exposed=await shareCall('S001',studentList,200);assert.equal(exposed.items.length,0);
    assert.equal(calls,6,'publishing and reading never dispatch models');
    // A real older task on page 2, twenty newer classroom shares, and a
    // matching title in an unauthorized classroom. All source calls use
    // the same controlled loopback supplier and exact settlement path.
    await shareCall('T001',url+'/publication',200,{body:{...pub,expectedVersion:3,draftRevision:2}});
    // Spread the fixture across the two actual teachers rather than
    // bypassing the ordinary per-account 20 requests/minute limit.
    const secondTeacher='T002';
    await journal.client(['EVAL',initializeScript,6,'wallet:units:'+secondTeacher,'skill:hold:'+secondTeacher,'skill:usage:'+secondTeacher,'voice:usage:'+secondTeacher,'payment:ledger:'+secondTeacher,'account:ledger:'+secondTeacher,opening,JSON.stringify({id:'initialize:'+secondTeacher,actor:'A001',accountId:secondTeacher,units:opening,kind:'initialize',time:new Date().toISOString()})]);
    async function privateJob(who,body){
     const queued=await request(who,path,{body,overrides:{courseIds:[]}});assert.equal(queued.status,200);
     for(let j=0;j<200;j++){const res=await request(who,path+'/'+queued.data.taskId,{overrides:{courseIds:[]}});
      assert.equal(res.status,200);if(!['queued','running'].includes(res.data.status)){assert.equal(res.data.status,'completed',JSON.stringify(res.data));return {next:queued.data,done:res.data}}
      await delay(100);
     }assert.fail('private search fixture task did not finish');
    }
    for(let i=0;i<21;i++){
     const who=i>=10&&i<20?secondTeacher:'T001',body={...newBody,spec:{...newBody.spec,content:'正比例与反比例 · 分页验收 '+i}};
     const {next,done}=await privateJob(who,body),nextURL='/teacher-flashcards/'+next.taskId;
     const room=state.targets[i===20?1:0],newDraft={title:i===20?publishedTitle+'（二班专属）':'较新的课堂闪卡 '+i,cards:done.output.cards.map(({heading,text})=>({heading,text}))};
     const edited=await shareCall(who,nextURL+'/draft',200,{body:{source,draft:newDraft,expectedRevision:0}});
     await shareCall(who,nextURL+'/publication',200,{body:{action:'publish',source,expectedVersion:0,draftRevision:edited.revision,targets:[{courseId:room.courseId,rosterVersion:room.rosterVersion}]}});
    }
    const firstPage=await shareCall('S001',studentList+'?page=1',200);
    assert.equal(firstPage.total,21);assert.equal(firstPage.hasMore,true);assert.equal(firstPage.items.length,20);assert.ok(!firstPage.items.some(row=>row.id===created.taskId));
    const secondPage=await shareCall('S001',studentList+'?page=2',200);
    assert.equal(secondPage.total,21);assert.equal(secondPage.items.length,1);assert.equal(secondPage.items[0].id,created.taskId);
    const matchPath=studentList+'?q='+encodeURIComponent(publishedTitle),matched=await shareCall('S001',matchPath,200),otherMatch=await shareCall('S003',matchPath,200);
    assert.equal(matched.total,1);assert.equal(matched.items[0].id,created.taskId);
    assert.equal(otherMatch.total,1);assert.notEqual(otherMatch.items[0].id,created.taskId);assert.equal(otherMatch.items[0].title,publishedTitle+'（二班专属）');
    await shareCall('S001',studentList+'/'+otherMatch.items[0].id+'?version='+otherMatch.items[0].version,404);
    assert.equal(calls,27,'every task is built once, publishing and page search never call the supplier');
    await restricted.close();

   }
  }finally{await new Promise(resolve=>server.close(resolve));await server.teachingClosed}
 }finally{await gateway.close();await journal.close();await meter.end()}
});
