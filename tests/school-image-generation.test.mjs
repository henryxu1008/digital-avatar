import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {schoolImageFixture,imageRouting,preferredImageEditor,textAnswer} from './school-image-generation-fixture.mjs';
import {png} from './vision-images-fixture.mjs';
import {cleanupResourceFiles} from '../server/teaching/resource-uploads.ts';

test('formal private chat creates one paid image, recovers exact school receipt and right to its original',async t=>{
 const f=await schoolImageFixture(t);t.after(f.close);
 const {call,state,sub}=f,room=async(owner=sub)=>(await call(owner,'/conversations',200,{title:'校园生图',participants:[]})).conversationId;
 const {items:[model]}=await call(sub,'/conversations/image-models');
 assert.deepEqual(model,{modelId:72,revision:1,model:'qwen-image-3.0',imageRate:'1.25'});
 const id=await room(),path='/conversations/'+id+'/messages',key=randomUUID();
 const body={expectedRevision:1,text:'请生成一幅描述不同云层的教学插图',generate:{modelId:72,revision:1,selection:{},imageGeneration:true}};
 const before=await f.funds(sub);
 state.drop=true;
 const receipt=await call(sub,path,200,body,key);
 assert.deepEqual(await call('S001b',path,200,body,key),receipt);
 await call('S001b',path,409,{...body,text:'改动过的原题'},key);
 await f.awaitStatus(sub,receipt.taskId,['uncertain']);
 assert.equal(state.calls,1);assert.equal(await f.funds(sub),before-12500);
 assert.equal((await call(sub,'/conversations/'+id)).messages.length,1);
 await f.api.pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 minute' WHERE id=$1",[receipt.taskId]);
 f.teaching.recoverConversations();
 assert.equal((await f.awaitStatus('S001b',receipt.taskId)).status,'completed');
 assert.equal(state.calls,1);assert.equal(await f.funds(sub),before-12500);
 const history=await call('S001b','/conversations/'+id),image=history.messages[1].image;
 assert.equal(history.messages[0].image,undefined);assert.equal(image.file.sha256,createHash('sha256').update(png).digest('hex'));
 assert.ok(!JSON.stringify(history).includes(png.toString('base64')));
 const assetPath='/resources/'+image.resourceId+'/content?revision='+image.revision;
 assert.deepEqual(await call('S001b',assetPath),png);
 await call('S002',assetPath,404);await call('S002','/conversations/'+id,404);await call('T001','/conversation-tasks/'+receipt.taskId,404);
 const row=(await f.api.pool.query("SELECT request_digest,references_used FROM teaching.conversation_tasks WHERE id=$1",[receipt.taskId])).rows[0];
 assert.ok(row.request_digest);assert.equal(row.references_used.stagedImage,undefined);
 assert.deepEqual(row.references_used.generatedImage,{resourceId:image.resourceId,revision:image.revision});
 const cost=(await f.api.pool.query("SELECT outcome,receipt_confirmed,channel FROM teaching.studio_provider_calls WHERE channel='media'")).rows;
 assert.deepEqual(cost,[{outcome:'validated',receipt_confirmed:true,channel:'media'}]);
 await call(sub,'/resources/'+image.resourceId+'/archive',200,{expectedRevision:image.revision});
 const hidden=await call('S001b','/conversations/'+id);
 assert.equal(hidden.messages[1].redacted,true);assert.equal(hidden.messages[1].image,undefined);
 await call('S001b','/conversation-tasks/'+receipt.taskId,404);
 // Outcome unknown means no retry and no stored assistant image.
 const id2=await room(),unknownPath='/conversations/'+id2+'/messages';
 state.throwProvider=true;
 const pending=await call(sub,unknownPath,200,body);
 await f.awaitStatus(sub,pending.taskId,['uncertain']);const unknownCalls=state.calls;
 await f.api.pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 minute' WHERE id=$1",[pending.taskId]);
 f.teaching.recoverConversations();
 // Wait until the recovery worker really renewed the original lookup-only
 // task; merely observing its old 'uncertain' status would not exercise it.
 let renewed=false;
 for(let i=0;i<120;i++){
  const {rows}=await f.api.pool.query("SELECT status='uncertain' AND lease IS NULL AND lease_until>now() AS renewed FROM teaching.conversation_tasks WHERE id=$1",[pending.taskId]);
  if(rows[0]?.renewed){renewed=true;break}
  await new Promise(r=>setTimeout(r,100));
 }
 assert.ok(renewed);
 assert.equal(state.calls,unknownCalls);assert.equal((await call(sub,'/conversations/'+id2)).messages.length,1);assert.equal(await f.funds(sub),before-12500);
 state.throwProvider=false;
 // A plausible magic header does not prove an image: both whole-container
 // framing/decoder and the one-result/bounded-size contract must hold.
 const valid={b64_json:png.toString('base64')};
 const tooLarge=Buffer.alloc(5*1024*1024+1);png.copy(tooLarge,0,0,8);
 for(const invalid of [[{b64_json:Buffer.concat([png,Buffer.from([0])]).toString('base64')}],
   [valid,valid],[{b64_json:tooLarge.toString('base64')}],[{b64_json:valid.b64_json+'!'}]]){
  state.badData=invalid;
  const r=await room(),p='/conversations/'+r+'/messages',k=randomUUID(),prior=state.calls;
  const original=await call(sub,p,200,body,k);
  assert.equal((await f.awaitStatus(sub,original.taskId,['failed'])).points,0);
  assert.deepEqual(await call('S001b',p,200,body,k),original);
  assert.equal((await call(sub,'/conversations/'+r)).messages.length,1);
  assert.equal(await f.funds(sub),before-12500);assert.equal(state.calls,prior+1);
 }
 delete state.badData;
 // A declined final CAS must neither debit nor release a file, even when the
 // registered provider has already returned valid bytes.
 const id3=await room('T001'),funds=await f.funds('T001');
 state.beforeSettle=async raw=>{
  const [catalog]=await raw(['KEYS','platform-models:v1:*']);const index=JSON.parse(await raw(['GET',catalog]));
  index.routing.capabilityRoutes={'image-generation':[]};index.revision++;
  await raw(['SET',catalog,JSON.stringify(index)]);
 };
 const revoked=await call('T001','/conversations/'+id3+'/messages',200,body);
 assert.equal((await f.awaitStatus('T001',revoked.taskId,['failed','revoked'])).points,0);
 assert.equal(await f.funds('T001'),funds);assert.equal((await call('T001','/conversations/'+id3)).messages.length,1);
 assert.deepEqual((await call(sub,'/conversations/image-models')).items,[]);
 // No text-price or vision fallback and no permissions inherited from demo.
 await f.gatewayCall(sub,{action:'managed-bailian-media',operation:'start',id:randomUUID(),modelId:72,task:'image-generation',prompt:'test',units:1},409);
 const current=await f.gatewayCall('A001',{action:'platform-workspace-settings'});
 await f.gatewayCall('A001',{action:'platform-workspace-publish',routing:{...imageRouting,restrictUsers:true,allowedUserIds:['T001']},expectedRevision:current.revision,requestId:randomUUID()});
 assert.equal((await call('T001','/conversations/image-models')).items.length,1);assert.equal((await call(sub,'/conversations/image-models')).items.length,0);
 const teacherRevision=(await f.gatewayCall('A001',{action:'platform-workspace-settings'})).revision;
 await f.gatewayCall('A001',{action:'platform-workspace-publish',routing:{...imageRouting,restrictUsers:true,allowedUserIds:[sub]},expectedRevision:teacherRevision,requestId:randomUUID()});
 assert.equal((await call(sub,'/conversations/image-models')).items.length,1);assert.deepEqual((await call('T001','/conversations/image-models')).items,[]);
 const deniedId=await room('T001'),deniedBefore=state.calls;
 const denied=await call('T001','/conversations/'+deniedId+'/messages',200,body);
 await f.awaitStatus('T001',denied.taskId,['failed','revoked']);
 assert.equal(state.calls,deniedBefore);assert.equal(await f.funds('T001'),funds);
 // Settlement already exists, then the initiating browser session is
 // revoked before the original response can be recovered. No disclosure,
 // second debit or retention of that failed delivery's sealed file.
 const abortedId=await room(),beforeAbort=await f.funds(sub);
 state.drop=true;
 const aborted=await call(sub,'/conversations/'+abortedId+'/messages',200,body);
 await f.awaitStatus('S001b',aborted.taskId,['uncertain']);
 const {rows:[sealed]}=await f.api.pool.query("SELECT iss,session_ref,references_used->'stagedImage'->>'fileId' AS file FROM teaching.conversation_tasks WHERE id=$1",[aborted.taskId]);
 assert.ok(sealed.file);assert.equal(await f.funds(sub),beforeAbort-12500);
 const oldFile=image.file.fileId,whenPaid=state.calls;
 assert.equal((await f.api.pool.query("SELECT expires_at='infinity' AS pin FROM teaching.resource_files WHERE id=$1",[sealed.file])).rows[0].pin,true);
 await f.api.pool.query("DELETE FROM teaching.school_sessions WHERE iss=$1 AND session_digest=$2",[sealed.iss,sealed.session_ref]);
 await f.api.pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 minute' WHERE id=$1",[aborted.taskId]);
 f.teaching.recoverConversations();await f.awaitStatus('S001b',aborted.taskId,['revoked']);
 const {rows:[disposed]}=await f.api.pool.query("SELECT points,request_digest,references_used FROM teaching.conversation_tasks WHERE id=$1",[aborted.taskId]);
 assert.equal(Number(disposed.points),1.25);assert.ok(disposed.request_digest);assert.equal(disposed.references_used.stagedImage,undefined);
 assert.equal((await call('S001b','/conversations/'+abortedId)).messages.length,1);
 assert.equal(state.calls,whenPaid);assert.equal(await f.funds(sub),beforeAbort-12500);
 await cleanupResourceFiles(f.runtime,sealed.iss);await cleanupResourceFiles(f.runtime,sealed.iss);
 const {rows:files}=await f.api.pool.query("SELECT id,status,(SELECT count(*)::int FROM teaching.resource_file_parts p WHERE p.iss=f.iss AND p.file_id=f.id) AS parts FROM teaching.resource_files f WHERE id=ANY($1::uuid[])",[[sealed.file,oldFile]]);
 assert.deepEqual(files.find(x=>x.id===sealed.file),{id:sealed.file,status:'expired',parts:0});
 assert.equal(files.find(x=>x.id===oldFile)?.status,'ready');assert.ok(files.find(x=>x.id===oldFile)?.parts);
});

test('authoritative image route ordering, withdrawal before debit, and subsequent ordinary chat',async t=>{
 const f=await schoolImageFixture(t,{withText:true,ordered:true});t.after(f.close);
 const {call,state,sub}=f;
 const create=async(owner=sub)=>(await call(owner,'/conversations',200,{title:'正式对话',participants:[]})).conversationId;
 const getModel=async(owner=sub)=>(await call(owner,'/conversations/image-models')).items[0];
 const model=await getModel();
 assert.deepEqual((await call(sub,'/conversations/image-models')).items.map(x=>[x.modelId,x.imageRate]),[[73,'2.50'],[72,'1.25']]);
 assert.deepEqual((await call('T001','/conversations/image-models')).items.map(x=>[x.modelId,x.imageRate]),[[72,'1.25']]);
 const input={expectedRevision:1,text:'教学插图',generate:{modelId:model.modelId,revision:model.revision,selection:{},imageGeneration:true}};
 const orderedId=await create(),orderedPath='/conversations/'+orderedId+'/messages';
 const key=randomUUID(),wallet=await f.funds(sub);
 const result=await call(sub,orderedPath,200,input,key);
 assert.equal((await f.awaitStatus(sub,result.taskId,['completed'])).points,2.5);
 assert.equal(state.payloads[0].model,'qwen-image-3.0-pro');assert.equal(await f.funds(sub),wallet-25000);
 const historical=await call(sub,'/conversations/'+orderedId);
 assert.ok(historical.messages[1].image);
 await call(sub,'/conversations/'+orderedId+'/preferences',200,{expectedRevision:historical.room.preferenceRevision,archived:true});
 assert.deepEqual(await call('S001b',orderedPath,200,input,key),result);
 assert.deepEqual((await call('S001b','/conversations/'+orderedId)).messages,historical.messages);
 await call(sub,orderedPath,409,{...input,expectedRevision:historical.room.revision});
 assert.equal(state.calls,1);
 // Teacher sees only the explicitly authorized fallback. A forged request
 // for the first student-only candidate must not dispatch or debit.
 const teacherId=await create('T001'),teacherFunds=await f.funds('T001');
 const denied=await call('T001','/conversations/'+teacherId+'/messages',200,input);
 assert.equal((await f.awaitStatus('T001',denied.taskId,['revoked','failed'])).status,'failed');
 assert.equal(await f.funds('T001'),teacherFunds);assert.equal(state.calls,1);

 const publish=async routing=>{
  const current=await f.gatewayCall('A001',{action:'platform-workspace-settings'});
  await f.gatewayCall('A001',{action:'platform-workspace-publish',routing,expectedRevision:current.revision,requestId:randomUUID()});
 };
 const route={...imageRouting,capabilityRoutes:{'image-generation':[73,72]}};
 const ordered=await getModel();
 assert.equal(ordered.revision,model.revision);
 // Assert later ordinary inference actually gets a provider response; not
 // merely that a POST or a queued message is accepted after image failure.
 async function nextText(id){
  const current=await call(sub,'/conversations/'+id);
  const {items}=await call(sub,'/conversations/models');
  const ordinary=items.find(x=>x.modelId===17);assert.ok(ordinary);
  const calls=state.textCalls??0;
  const next=await call(sub,'/conversations/'+id+'/messages',200,{expectedRevision:current.room.revision,text:'接着解释原因',
   generate:{modelId:ordinary.modelId,revision:ordinary.revision,selection:{}}});
  assert.equal((await f.awaitStatus(sub,next.taskId,['completed','failed','revoked','uncertain'])).status,'completed');
  assert.equal(state.textCalls,calls+1);
  assert.equal((await call(sub,'/conversations/'+id)).messages.at(-1).text,textAnswer);
 }
 // Explicit local pre-debit invalid results should be terminal; body-read
 // transport errors must not be collapsed into the same classification.
 const noImage=[()=>new Response('not json'),()=>Response.json(null),
  ()=>new Response('x'.repeat(7*1024*1024+1)),
  ()=>new Response(null,{status:204}),
  ()=>Response.json({data:[{b64_json:Buffer.from('RIFF-not-PNG-JPEG').toString('base64')}]}),
  ()=>Response.json({data:[{url:'https://outside.invalid/output'}]})];
 for(const invalid of noImage){
  const id=await create(),funds=await f.funds(sub);
  state.imageResponse=invalid;
  const rejected=await call(sub,'/conversations/'+id+'/messages',200,input);
  assert.equal((await f.awaitStatus(sub,rejected.taskId,['failed'])).points,0);
  assert.equal(await f.funds(sub),funds);
  assert.equal((await call(sub,'/conversations/'+id)).messages.length,1);
 }
 state.imageResponse=()=>Response.json({data:[{url:'https://fixture.oss-cn-beijing.aliyuncs.com/output'}]});
 state.download=()=>new Response(Buffer.from('unsupported image'));
 const downloadedId=await create(),downloadFunds=await f.funds(sub);
 const downloaded=await call(sub,'/conversations/'+downloadedId+'/messages',200,input);
 assert.equal((await f.awaitStatus(sub,downloaded.taskId,['failed'])).points,0);
 assert.equal(await f.funds(sub),downloadFunds);
 delete state.imageResponse;delete state.download;
 // A real resolver outage after the supplier responds is still UNKNOWN,
 // even though no local debit was attempted; never invent a revoked grant.
 const outageRoom=await create(),outageFunds=await f.funds(sub);
 state.during=async()=>{
  delete state.during;
  state.beforeImageCatalogRead=async()=>{throw Object.assign(Error('Redis unavailable'),{status:503})};
 };
 const outage=await call(sub,'/conversations/'+outageRoom+'/messages',200,input);
 await f.awaitStatus(sub,outage.taskId,['uncertain']);
 assert.equal(await f.funds(sub),outageFunds);
 const missed=await f.api.pool.query('SELECT request_digest,references_used FROM teaching.conversation_tasks WHERE id=$1',[outage.taskId]);
 assert.ok(missed.rows[0].request_digest);assert.equal(missed.rows[0].references_used.stagedImage,undefined);
 await call(sub,'/conversations/'+outageRoom+'/messages',409,{...input,expectedRevision:2,text:'不能跳过未核实原号'});

 // Provider really returns its valid image, but the administrator changes
 // the authoritative route before that result reaches local settlement.
 for(const mutate of [
  ()=>publish({...route,capabilityRoutes:{'image-generation':[]}}),
  ()=>f.gatewayCall('A001',{action:'provider-save',owner:'A001',provider:preferredImageEditor.provider,apiKey:'rotated-image-key',workspace:'fixtureimage'})
 ]){
  const id=await create(),path='/conversations/'+id+'/messages',funds=await f.funds(sub),calls=state.calls;
  state.during=async()=>{delete state.during;await mutate()};
  const k=randomUUID(),receipt=await call(sub,path,200,input,k);
  assert.equal((await f.awaitStatus(sub,receipt.taskId,['failed'])).points,0);
  assert.deepEqual(await call('S001b',path,200,input,k),receipt);
  assert.equal(await f.funds(sub),funds);assert.equal(state.calls,calls+1);
  const room=await call('S001b','/conversations/'+id);
  assert.equal(room.messages.length,1);assert.equal(room.messages[0].image,undefined);
  const saved=(await f.api.pool.query('SELECT iss,request_digest,references_used FROM teaching.conversation_tasks WHERE id=$1',[receipt.taskId])).rows[0];
  assert.ok(saved.request_digest);assert.equal(saved.references_used.stagedImage,undefined);
  const slots=(await f.api.pool.query("SELECT outcome,receipt_confirmed FROM teaching.studio_provider_calls WHERE channel='media' AND batch_key=$1",[createHash('sha256').update(JSON.stringify([saved.iss,sub,'media',receipt.taskId])).digest('hex')])).rows;
  assert.deepEqual(slots,[{outcome:'rejected',receipt_confirmed:false}]);
  await nextText(id);
  // Routing restoration is harmless when its provider binding was rotated;
  // the latter no longer has an eligible published image entry.
  await publish(route);
 }
 assert.deepEqual((await call(sub,'/conversations/image-models')).items,[]);
});
