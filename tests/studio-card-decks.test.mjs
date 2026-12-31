import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {studioRequest,cardDeckOutput} from '../shared/studio-batch.mjs';
import {controlSchool} from '../server/teaching/school-controls.ts';
import {checkStudioRecord} from '../src/studio-record.ts';
import {cardDeckFixture,material,text,kinds} from './studio-card-deck-fixture.mjs';

test('original Studio card decks share real PostgreSQL queue, versioned originals, and one Redis settlement',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t);
 const {pool,make,op,send,wait,redis,wallet,calls,hooks}=f;
 const direct=studioRequest(make(),[]);
 assert.equal((await send(direct)).status,409);
 const wrong=make(kinds[0],{sources:[{...make().sources[0],text:'外部杜撰的原文'}]});
 assert.equal((await send(op(wrong))).status,409);
 assert.equal((await send(op(make(kinds[0],{sourceRefs:[{...make().sourceRefs[0],revision:2}]})))).status,404);
 assert.equal((await send(op(make(kinds[0],{sources:[{...make().sources[0],section:'伪造页码'}]})))).status,400);
 assert.equal(calls.length,0);
 const first=make(),gate={};
 let entered;const started=new Promise(r=>entered=r);
 hooks.infer=async()=>{entered();await new Promise(r=>gate.release=r)};
 const admitted=await send(op(first));
 assert.equal(admitted.status,200,JSON.stringify(admitted));
 await started;
 const alternate=make(kinds[0],{sources:[{...first.sources[0],text:text.slice(0,19)}]});
 assert.equal((await send(op(alternate))).status,409,'another device cannot change valid excerpts to re-buy pending work');
 assert.equal((await send(op(first))).status,200);
 gate.release();hooks.infer=null;
 const paid=await wait(first);
 assert.equal(paid.steps.length,1);assert.equal(paid.steps[0].points,0.2);
 assert.equal(calls.length,1);assert.equal(calls[0].sources[0].section,'片段1');
 const restore=await send(op(first,'restore'));
 assert.equal(restore.status,200);
 assert.deepEqual(restore.data.artifact.output,cardDeckOutput(first,paid.steps[0].text));
 assert.equal((await checkStudioRecord(restore.data,first.id,first.courseId)).artifact.output.cards.length,4);
 const wrongOutput=structuredClone(restore.data);
 wrongOutput.artifact.output.cards[0].text='修改的卡片';
 await assert.rejects(checkStudioRecord(wrongOutput,first.id,first.courseId));
 assert.equal((await send({...op(first,'restore'),ownerId:'S002'},'S002')).status,404);
 assert.equal((await send(op(first))).data.state,'completed');
 assert.equal(calls.length,1);
 // A new explicit operation after successful completion can use the same original.
 const second=make();
 hooks.dropSettlement=true;
 assert.equal((await send(op(second))).status,200);
 const paidAgain=await wait(second);
 assert.equal(paidAgain.steps.length,1);
 assert.equal(calls.length,2);
 const notes=make(kinds[1]);
 assert.equal((await send(op(notes))).status,200);
 await wait(notes);
 assert.equal(calls.length,3);
 assert.equal(Number(await redis(['GET',wallet])),1000000-6000);
 const ledger=await pool.query("SELECT c.kind,c.outcome,c.receipt_confirmed,s.state,s.units FROM teaching.studio_provider_calls c JOIN teaching.ai_settlements s USING(invocation_id) WHERE c.channel='studio' ORDER BY c.started_at");
 assert.equal(ledger.rowCount,3);
 assert.ok(ledger.rows.every(r=>r.outcome==='validated'&&r.receipt_confirmed&&r.state==='confirmed'&&Number(r.units)===2000));
 // A transport UNKNOWN cannot generate again on explicit resume or under a fresh ID.
 const uncertain=make(kinds[1],{deckMode:'课前预习'});
 hooks.infer=async()=>{throw Error('fixture provider received then response lost')};
 assert.equal((await send(op(uncertain))).status,200);
 const failed=await wait(uncertain,'failed');
 hooks.infer=null;
 assert.equal((await send(op(uncertain,'resume',{attempt:failed.attempt}))).status,200);
 await wait(uncertain,'failed');
 assert.equal((await send(op(make(kinds[1],{deckMode:'课前预习',sources:[{...uncertain.sources[0],text:text.slice(10)}]})))).status,409);
 assert.equal(calls.length,4);assert.equal(Number(await redis(['GET',wallet])),994000);
 // The latest catalog authorization matters after reserving the wallet.
 const revoked=make(kinds[0],{deckMode:'考前冲刺'});
 hooks.afterHold=async()=>{hooks.afterHold=null;await redis(['SET',f.catalogKey,JSON.stringify({...f.catalog,routing:{...f.catalog.routing,restrictUsers:true,allowedUserIds:['S002']}})])};
 assert.equal((await send(op(revoked))).status,200);
 await wait(revoked,'failed');assert.equal(calls.length,4);
 await redis(['SET',f.catalogKey,JSON.stringify(f.catalog)]);
 // Revoking the scene at the last transport preflight after the durable
 // reservation must not send, and the journal can prove it never did.
 const last=make(kinds[0],{deckMode:'作业辅导'});
 let routeReads=0;
 hooks.beforeRouteRead=async()=>{
  if(++routeReads===2){
   hooks.beforeRouteRead=null;
   await redis(['SET',f.catalogKey,JSON.stringify({...f.catalog,routing:{...f.catalog.routing,sensitiveCourseIds:[last.courseId]}})]);
  }
 };
 assert.equal((await send(op(last))).status,200);
 const denied=await wait(last,'failed');
 assert.equal(calls.length,4);
 const notSent=await pool.query("SELECT outcome,issues,cost_nano_usd FROM teaching.studio_provider_calls WHERE issues @> ARRAY['not-dispatched']");
 assert.equal(notSent.rowCount,1);assert.equal(notSent.rows[0].outcome,'rejected');assert.equal(Number(notSent.rows[0].cost_nano_usd),0);
 await redis(['SET',f.catalogKey,JSON.stringify(f.catalog)]);
 assert.equal((await send(op(last,'resume',{attempt:denied.attempt}))).status,200);
 await wait(last);assert.equal(calls.length,5);assert.equal(Number(await redis(['GET',wallet])),992000);
 // A hold does not need to replace the original edition or its bank revision.
 await controlSchool(pool,f.env.SKILL_SESSION_ISSUER,{scope:'account',accountId:'S001',action:'suspend',ticket:'CARD-HOLD'});
 assert.equal((await send(op(first,'restore'))).status,404);
 assert.equal((await send({action:'course-ai-studio-batch',ownerId:'S001',courseId:first.courseId,op:'list'})).data.rows?.length,0);
 await controlSchool(pool,f.env.SKILL_SESSION_ISSUER,{scope:'account',accountId:'S001',action:'resume',ticket:'CARD-RESUME',expectedTicket:'CARD-HOLD'});
 // Even a material with the same name and same file changes version.
 await f.revise(1);
 assert.equal((await send(op(first,'restore'))).status,404);
 const listed=await send({action:'course-ai-studio-batch',ownerId:'S001',courseId:first.courseId,op:'list'});
 assert.equal(listed.status,200);assert.equal(listed.data.rows.length,0);
 assert.equal((await send(op(make()))).status,404);
 assert.equal(calls.length,5);
});
