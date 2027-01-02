import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {schoolImageFixture,imageRouting} from './school-image-generation-fixture.mjs';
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
