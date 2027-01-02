import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {schoolVisionFixture,png,answer} from './school-vision-fixture.mjs';
import {jpeg,webp,badCrcPng,badPixelsPng,animatedPng,animatedWebp} from './vision-images-fixture.mjs';
test('formal campus private chat: true image wire, paid receipt, cross-device recovery, ACL and text fallback rejection', {timeout:180000},async t=>{
 const f=await schoolVisionFixture(t,{allProviders:true}),{call,state}=f;
 try{
  const items=(await call('S001','/conversations/models?input=image')).items;
  assert.deepEqual(items.map(m=>m.modelId),[17,19,20]);assert.deepEqual((await call('T001','/conversations/models?input=image')).items,items);
  const pin=await f.asset('S001'),owner='S001';
  const create=async(id=owner)=>(await call(id,'/conversations',200,{title:'图片理解',participants:[]})).conversationId;
  const room=await create(),key=randomUUID();
  const generate={modelId:17,revision:1,selection:{},vision:true};
  const command={expectedRevision:1,text:'请观察原始图片',attachments:[pin],generate};
  const path='/conversations/'+room+'/messages';
  await call(owner,path,400,{...command,generate:{modelId:17,revision:1,selection:{}}});
  await call('S002',path,404,command);
  const other=await create('S002');
  await call('S002','/conversations/'+other+'/messages',404,command);
  await call('S002','/resources/'+pin.resourceId+'/content?revision='+pin.revision,404);
  await call(owner,path,403,{...command,generate:{...generate,selection:{knowledgeOnly:true,avatar:{avatarId:randomUUID(),avatarRevision:1,mountRevision:1}}}});
  assert.equal(state.calls,0);
  const funds=await f.funds(owner);
  // Deliberately lose the worker's result after the real persisted wallet receipt.
  state.drop=true;
  const receipt=await call(owner,path,200,command,key);
  assert.deepEqual(await call('S001b',path,200,command,key),receipt);
  await call(owner,path,409,{...command,text:'另一个请求'},key);
  const uncertain=await f.awaitStatus(owner,receipt.taskId,['uncertain']);assert.equal(uncertain.status,'uncertain');
  const paid=await f.funds(owner);assert.equal(funds-paid,40000);assert.equal(state.calls,1);
  await f.api.pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 minute' WHERE id=$1",[receipt.taskId]);
  f.teaching.recoverConversations();
  const stateB=await f.awaitStatus('S001b',receipt.taskId);
  assert.equal(stateB.status,'completed');assert.equal(stateB.points,4);
  assert.ok(!stateB.events.some(e=>e.kind==='delta'));assert.equal(state.calls,1);assert.equal(await f.funds(owner),paid);
  const history=await call('S001b','/conversations/'+room);
  assert.equal(history.messages[1].text,answer);assert.equal(history.messages[0].image.resourceId,pin.resourceId);
  assert.equal(history.messages[0].image.file.sha256,createHash('sha256').update(png).digest('hex'));
  assert.deepEqual(await call('S001b','/resources/'+pin.resourceId+'/content?revision='+pin.revision),png);
  // Do not turn image-dependent text into an unrevocable derived note.
  await call(owner,'/resources',409,{kind:'note',title:'复制图片回复',text:answer,indexed:false,published:false,links:[],
   expectedRevision:0,privateMeta:{kind:'note'},noteReply:{roomId:room,seq:history.messages[1].seq}});
  await call('S002','/conversation-tasks/'+receipt.taskId,404);
  const task=(await f.api.pool.query('SELECT plan,references_used,request_digest FROM teaching.conversation_tasks WHERE id=$1',[receipt.taskId])).rows[0];
  assert.equal(task.plan.vision,true);assert.equal(task.references_used.visionInput.sha256,history.messages[0].image.file.sha256);
  assert.ok(!JSON.stringify(task).includes(png.toString('base64')));assert.ok(task.request_digest);
  // Following ordinary text never resends the picture or the earlier answer.
  const plain=await call(owner,path,200,{expectedRevision:history.room.revision,text:'新的普通问题',generate:{modelId:18,revision:1,selection:{}}});
  assert.equal((await f.awaitStatus(owner,plain.taskId)).status,'completed');assert.equal(state.calls,2);
  assert.deepEqual(state.payloads.at(-1).history,[]);
  await call(owner,'/resources/'+pin.resourceId+'/archive',200,{expectedRevision:pin.revision});
  const revoked=await call('S001b','/conversations/'+room);
  assert.ok(revoked.messages.slice(0,2).every(m=>m.redacted&&!m.image&&!m.taskId&&!m.text.includes(answer)));
  await call(owner,'/conversation-tasks/'+receipt.taskId,404);
  // A valid image pinned to a text-only model is never sent as fake OCR/text.
  const fresh=await f.asset(owner);const badRoom=await create();
  const invalid=await call(owner,'/conversations/'+badRoom+'/messages',200,{...command,attachments:[fresh],generate:{...generate,modelId:18}});
  assert.equal((await f.awaitStatus(owner,invalid.taskId)).status,'failed');
  assert.equal(state.calls,2);
  // Formal teacher's ordinary private conversation is not a borrowed student role.
  const teacherPin=await f.asset('T001'),teacherRoom=await create('T001');
  const teacher=await call('T001','/conversations/'+teacherRoom+'/messages',200,{...command,attachments:[teacherPin]});
  assert.equal((await f.awaitStatus('T001',teacher.taskId)).status,'completed');assert.equal(state.calls,3);
  assert.equal((await f.api.pool.query('SELECT author_role FROM teaching.conversation_tasks WHERE id=$1',[teacher.taskId])).rows[0].author_role,'教师端');
  await call(owner,'/conversations/'+teacherRoom,404);
  // Withdraw the original while a provider is answering. A completed provider
  // fixture may be accounted for internally; no wallet debit or result may be
  // released to the now-revoked task.
  const livePin=await f.asset(owner),liveRoom=await create();
  const before=await f.funds(owner);
  let release,arrived;
  const waiting=new Promise(r=>{arrived=r}),gate=new Promise(r=>{release=r});
  state.during=()=>{arrived();return gate};
  try{
   const pending=await call(owner,'/conversations/'+liveRoom+'/messages',200,{...command,attachments:[livePin]});
   await Promise.race([waiting,delay(10000).then(()=>assert.fail('image did not dispatch'))]);
   await call(owner,'/resources/'+livePin.resourceId+'/archive',200,{expectedRevision:livePin.revision});release();
   for(let i=0;i<100;i++){const {rows:[r]}=await f.api.pool.query('SELECT status FROM teaching.conversation_tasks WHERE id=$1',[pending.taskId]);if(r.status==='revoked'||r.status==='failed')break;if(i===99)assert.fail('withdrawal not resolved');await delay(100)}
   await call(owner,'/conversation-tasks/'+pending.taskId,404);
   assert.ok((await call(owner,'/conversations/'+liveRoom)).messages.every(m=>m.redacted&&!m.image));
   assert.equal(await f.funds(owner),before);assert.equal(state.calls,4);
  }finally{release();state.during=undefined}
  // Verify the other registered protocol adapters with real gateway requests,
  // actual provider-shaped usage receipts and the same formal wallet rules.
  for(const [modelId,name,mime,bytes] of [[19,'original.jpg','image/jpeg',jpeg],[20,'original.webp','image/webp',webp]]){
   state.expected=bytes;state.expectedMime=mime;
   const image=await f.asset(owner,name,bytes),chat=await create(),balance=await f.funds(owner);
   const r=await call(owner,'/conversations/'+chat+'/messages',200,{...command,attachments:[image],generate:{...generate,modelId}});
   const completed=await f.awaitStatus(owner,r.taskId);assert.equal(completed.status,'completed',JSON.stringify(completed));
   assert.equal(completed.points,4);assert.equal(balance-await f.funds(owner),40000);
   assert.equal((await call(owner,'/conversations/'+chat)).messages[1].text,answer);
  }
  assert.equal(state.calls,6);state.expected=png;state.expectedMime='image/png';
  const beforeInvalid=await f.funds(owner);
  for(const [file,bytes] of [['crc.png',badCrcPng],['pixels.png',badPixelsPng],['animated.png',animatedPng],['animated.webp',animatedWebp]]){
   const invalidPin=await f.asset(owner,file,bytes),invalidRoom=await create();
   const r=await call(owner,'/conversations/'+invalidRoom+'/messages',200,{...command,attachments:[invalidPin]});
   assert.equal((await f.awaitStatus(owner,r.taskId)).status,'failed');
   const {rows:[job]}=await f.api.pool.query('SELECT dispatched_at,request_digest FROM teaching.conversation_tasks WHERE id=$1',[r.taskId]);
   assert.deepEqual(job,{dispatched_at:null,request_digest:null});
  }
  assert.equal(state.calls,6);assert.equal(await f.funds(owner),beforeInvalid);
  // Revoke the model route precisely after the last validated MGET but before
  // the real Lua debit. The native CAS must decline with no outbox or charge.
  const routePin=await f.asset(owner),routeRoom=await create();
  const catalogKey='platform-models:v1:'+createHash('sha256').update(f.api.env.SKILL_SESSION_ISSUER).digest('hex');
  const catalog=await f.redis(['GET',catalogKey]),ledgerBefore=await f.redis(['LLEN','skill:usage:'+owner]);
  let fenced=false;state.beforeSettle=async raw=>{
   const next=JSON.parse(catalog);next.revision=(next.revision??0)+1;
   next.routing={scenes:{},localEndpoints:{},sensitiveCourseIds:[],restrictUsers:true,allowedUserIds:['T001']};
   await raw(['SET',catalogKey,JSON.stringify(next)]);fenced=true;
  };
  const routeTurn=await call(owner,'/conversations/'+routeRoom+'/messages',200,{...command,attachments:[routePin]});
  const pendingRoute=await f.awaitStatus(owner,routeTurn.taskId,['uncertain']);
  assert.equal(pendingRoute.status,'uncertain');assert.equal(fenced,true);
  assert.equal(await f.funds(owner),beforeInvalid);assert.equal(await f.redis(['LLEN','skill:usage:'+owner]),ledgerBefore);
  assert.equal(state.calls,7);assert.equal((await call(owner,'/conversations/'+routeRoom)).messages.length,1);
  await f.redis(['SET',catalogKey,catalog]);
  await f.api.pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 minute' WHERE id=$1",[routeTurn.taskId]);
  f.teaching.recoverConversations();await delay(250);
  assert.equal(state.calls,7);assert.equal(await f.funds(owner),beforeInvalid);
  // This same non-owner Web role must still save an eligible ordinary text
  // reply as a private note: immutable source messages do not need write ACL.
  const textRoom=await create();
  const textTurn=await call(owner,'/conversations/'+textRoom+'/messages',200,{expectedRevision:1,text:'普通问题',
   generate:{modelId:18,revision:1,selection:{}}});
  assert.equal((await f.awaitStatus(owner,textTurn.taskId)).status,'completed');
  const textHistory=await call(owner,'/conversations/'+textRoom);
  const noteReply={roomId:textRoom,seq:textHistory.messages[1].seq};
  const saved=await call(owner,'/resources',200,{kind:'note',title:'私人笔记',text:answer,indexed:false,published:false,links:[],
   expectedRevision:0,privateMeta:{kind:'note'},noteReply});
  const savedNote=await call('S001b','/resources/'+saved.resourceId+'?revision='+saved.revision);
  assert.deepEqual(savedNote.privateMeta.conversation,noteReply);
  await call('S002','/resources/'+saved.resourceId,404);
  assert.equal(state.calls,8);
 }finally{await f.close()}
});
