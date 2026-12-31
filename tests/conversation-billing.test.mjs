import assert from 'node:assert/strict';
import test from 'node:test';
import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {GenericContainer,Wait} from 'testcontainers';
import {env,request} from './managed-skill-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrate} from '../server/teaching/db.ts';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {writeRoom,readRoom} from '../server/teaching/conversations.ts';
import {readTask,runNextConversation} from '../server/teaching/conversation-tasks.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {reconcileSettlements} from '../server/teaching/ai-settlements.ts';
import {setLimit} from '../server/teaching/ai-limits.ts';

test('process death around model acceptance, wallet debit and final save never replays an unknown dispatch',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const iss=env.SKILL_SESSION_ISSUER;
 await replaceRoster(pool,{...teachingSnapshot(),iss});
 const container=await new GenericContainer('redis:7-alpine').withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 async function redis(cmd){
  const {exitCode,output}=await container.exec(['redis-cli','--json',...cmd.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 }
 const seen=[];
 let onInference;
 const instance=createSkillGateway({env,redis,fetcher:()=>assert.fail('No live models')});
 t.after(()=>instance.close());
 const manager=body=>instance(request('管理端','A001',body,['models:manage']));
 assert.equal((await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'fixture-only'})).status,200);
 assert.equal((await manager({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',
  name:'gpt-5.4-mini-2026-03-17',inputRate:'2',outputRate:'4'}]})).status,200);
 const run=async checkpoint=>{
  const child=fork(new URL('./conversation-worker-child.mjs',import.meta.url),[],{execArgv:['--experimental-strip-types'],timeout:60000});
  const failed=Promise.withResolvers();
  child.on('message',async({seq,command})=>{
   try{
    let value;
    if(command[0]==='fixture-model'){
     seen.push(JSON.parse(command[1]));
     await onInference?.();
     value=true;
    }
    else value=await redis(command);
    child.send({seq,value});
   }catch(error){child.kill();failed.reject(error)}
  });
  const ended=once(child,'exit');
  child.send({connectionString,checkpoint});
  const [code]=await Promise.race([ended,failed.promise]);
  assert.equal(code,checkpoint?86:0,checkpoint);
 };
 const config={gateway:instance.conversation,issuer:iss,enabled:false,allowed:async()=>true};
 for(const [checkpoint,sub] of [['before','S001'],['debited','S002'],['before-save','S003'],['accepted','T001']]){
  await t.test(checkpoint,async()=>{
   const actor={iss,sub,role:sub.startsWith('S')?'学生端':'教师端',courseIds:[]};
   const {conversationId:id}=await writeRoom(pool,actor,randomUUID(),{kind:'create',body:{title:checkpoint,participants:[]}});
   const wallet='wallet:units:'+sub;
   await redis(['SET',wallet,'300000']);
   const note=await executeResource(pool,actor,randomUUID(),{kind:'resource',
    body:{kind:'note',text:'松鼠记录 '+sub,title:'个人记录',indexed:true,published:false,expectedRevision:0,links:[]}});
   const selection={memory:true,resources:[{resourceId:note.resourceId,revision:note.revision}]};
   const command={kind:'send',id,body:{expectedRevision:1,text:'松鼠记录',generate:{modelId:17,revision:1,selection}}};
   const key=randomUUID();
   const receipt=await writeRoom(pool,actor,key,command,undefined,true);
   const taskId=receipt.taskId;
   const attempts=seen.length;
   await run(checkpoint);
   const job=async()=>(await pool.query('SELECT * FROM teaching.conversation_tasks WHERE id=$1',[taskId])).rows[0];
   const expire=()=>pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 second' WHERE id=$1",[taskId]);
   assert.equal((await job()).status,'running');
   await expire();
   if(checkpoint==='before'){
    assert.equal(await runNextConversation(pool,config),false);
    await run();
   }else{
    // Simulate expiry of the short-lived gateway receipt. A committed
    // outbox delivery remains sufficient after disabling new dispatch.
    const keys=await redis(['KEYS','campus-conversations:*:receipt:'+sub+':'+taskId]);
    for(const k of keys)await redis(['DEL',k]);
    const drains=await Promise.all([runNextConversation(pool,config),runNextConversation(pool,config)]);
    assert.deepEqual(drains.sort(),[false,true]);
   }
   assert.equal(seen.length,attempts+1);
   assert.equal(seen.at(-1).stream,true);
   assert.match(seen.at(-1).messages.at(-1).content,/松鼠记录/);
   assert.ok(JSON.parse(seen.at(-1).messages.at(-1).content).agentContext.includes('松鼠记录 '+sub));
   assert.deepEqual(await writeRoom(pool,actor,key,command),receipt);
   const task=await readTask(pool,actor,taskId,0);
   const {messages}=await readRoom(pool,actor,id);
   if(checkpoint==='accepted'){
    assert.equal(task.status,'uncertain');
    assert.equal(messages.length,1);
    assert.equal(await redis(['LLEN','skill:usage:'+sub]),0);
    await expire();
    await runNextConversation(pool,{...config,enabled:true});
    assert.equal((await job()).status,'uncertain');
    assert.equal(seen.length,attempts+1);
    return;
   }
   assert.equal(task.status,'completed');
   assert.equal(messages.length,2);
   assert.equal(messages[1].text,'模型响应开始，第二段已接收。');
   assert.equal(task.events.filter(x=>x.kind==='delta').map(e=>e.text).join(''),messages[1].text);
   assert.match(messages[1].citations[0],/个人记录/);
   assert.equal(await redis(['GET',wallet]),'260000');
   assert.equal(await redis(['LLEN','skill:usage:'+sub]),1);
   assert.equal(task.points,4);
   await executeResource(pool,actor,randomUUID(),{kind:'resourceArchive',resourceId:note.resourceId,body:{expectedRevision:1}});
   assert.ok((await readRoom(pool,actor,id)).messages.every(m=>m.redacted&&!m.text&&!m.citations.length));
   await assert.rejects(readTask(pool,actor,taskId,0),{status:404});
  });
 }
 await pool.query("UPDATE teaching.ai_settlements SET updated_at=now()-interval '1 hour' WHERE state='pending'");
 await reconcileSettlements(pool,iss,redis);
 const states=(await pool.query('SELECT state FROM teaching.ai_settlements')).rows;
 assert.deepEqual(states.map(s=>s.state),['confirmed','confirmed','confirmed']);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.studio_provider_calls')).rows[0].n,4);
 const actor={iss,sub:'T002',role:'教师端',courseIds:[]};
 await redis(['SET','wallet:units:T002','300000']);
 const revoke=await executeResource(pool,actor,randomUUID(),{kind:'resource',
  body:{kind:'note',text:'撤回的内容',title:'撤回',indexed:true,published:false,expectedRevision:0,links:[]}});
 const {conversationId:room}=await writeRoom(pool,actor,randomUUID(),{kind:'create',body:{title:'在途撤权',participants:[]}});
 const current=await writeRoom(pool,actor,randomUUID(),{kind:'send',id:room,body:{text:'撤回',expectedRevision:1,
  generate:{modelId:17,revision:1,selection:{memory:true,resources:[{resourceId:revoke.resourceId,revision:1}]}}}},undefined,true);
 onInference=()=>executeResource(pool,actor,randomUUID(),{kind:'resourceArchive',resourceId:revoke.resourceId,
  body:{expectedRevision:1}});
 await run();
 onInference=undefined;
 assert.equal(seen.length,5);
 assert.equal((await pool.query('SELECT status FROM teaching.conversation_tasks WHERE id=$1',[current.taskId])).rows[0].status,'revoked');
 await assert.rejects(readTask(pool,actor,current.taskId,0),{status:404});
 assert.deepEqual((await readRoom(pool,actor,room)).messages.map(m=>m.text),['']);
 assert.equal(await redis(['GET','wallet:units:T002']),'300000');
 assert.equal(await redis(['LLEN','skill:usage:T002']),0);
 await setLimit(pool,iss,{scope:'school',subject:'*',dailyCalls:0});
 const {conversationId:id}=await writeRoom(pool,actor,randomUUID(),{kind:'create',body:{title:'预算关闭',participants:[]}});
 const {taskId}=await writeRoom(pool,actor,randomUUID(),{kind:'send',id,body:{
  text:'预算已用完',expectedRevision:1,generate:{modelId:17,revision:1,selection:{}}}},undefined,true);
 await run();
 assert.equal((await readTask(pool,actor,taskId,0)).status,'failed');
 assert.equal(seen.length,5);
 assert.equal(await redis(['GET','wallet:units:T002']),'300000');
 assert.equal((await pool.query('SELECT dispatched_at FROM teaching.conversation_tasks WHERE id=$1',[taskId])).rows[0].dispatched_at,null);
});
