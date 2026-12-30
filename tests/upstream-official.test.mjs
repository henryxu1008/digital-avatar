import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {iss,setup,operator,buyer} from './market-operations-fixture.mjs';
import {marketRequest} from '../server/teaching/market.ts';
import {workerAccess} from '../server/teaching/market-calls.ts';
import {recoverPublications} from '../server/teaching/market-publication.ts';
import {serviceCategories} from '../shared/service-categories.ts';

test('official listing from the upstream editor deploys a pinned text persona and never rewards an administrator',async t=>{
 const {pool,web,peer}=await setup(t);
 await pool.query("UPDATE teaching.market_products SET state='withdrawn'");
 const admin={...operator,permissions:['products:manage']};
 const config={issuer:iss,oidc:false,paused:false,dispatch:true,open:false,commissionRate:15,commissionVersion:'1',
  models:async()=>[{model:'fixture',modelId:1,revision:2,inputRate:'2',outputRate:'3'}],
  copies:{deliver:async()=>{},verify:async()=>true}};
 const send=(a,b,db=web)=>marketRequest(db,a,{actorId:a.sub,...b},config);
 const agent={name:'官方测试',intro:'课程说明',prompt:'清晰回答',welcome:'欢迎',knowledge:'',knowledgeIds:[],skillIds:[],modelId:1,
  personality:{identity:'学习助手',values:'准确',style:'清晰',boundaries:'尊重隐私',version:'test'}};
 const draft={agent,category:serviceCategories[0],modelRevision:2,pricingMode:'model',inputRate:'',outputRate:''};
 const save={action:'official-save',operation:'draft',expectedRevision:0,requestId:randomUUID(),draft};
 const original=await send(admin,save);
 assert.deepEqual(original,await send(admin,save,peer));
 assert.equal((await send(admin,{action:'official-list'},peer)).items[0].draft.agent.name,agent.name);
 const publish={...save,id:original.id,expectedRevision:1,operation:'publish',requestId:randomUUID()};
 await assert.rejects(send(operator,publish),e=>e.status===403);
 const race=await Promise.allSettled([send(admin,publish),send(admin,{...publish,requestId:randomUUID()},peer)]);
 assert.equal(race.filter(v=>v.status==='fulfilled').length,1,JSON.stringify(race));
 assert.equal(race.find(v=>v.status==='rejected').reason.status,409);
 await recoverPublications(web,iss,config.copies);
 const key={id:original.id,version:2};
 const {item}=await send(buyer,{action:'detail',...key});
 assert.equal(item.ownerId,'platform');
 assert.ok(!JSON.stringify(item).includes(agent.prompt));
 const call=await send(buyer,{action:'invoke',...key,requestId:randomUUID(),text:'测试',expectedCallCount:0});
 const grant=await workerAccess(peer,call.taskId,config);
 assert.equal(grant.service.accrual.ownerId,'platform');
 assert.equal(grant.official.prompt,agent.prompt);
 // The directory must retain a second, older room even with more than 100
 // recent calls. Synthetic failed tasks exercise read paths without billing.
 const more=await send(buyer,{action:'invoke',...key,requestId:randomUUID(),text:'仅用于历史查找',expectedCallCount:1});
 await pool.query("UPDATE teaching.conversation_tasks SET status='failed' WHERE id=$1",[more.taskId]);
 const params=[iss,more.conversationId,buyer.sub,buyer.role,key.id,key.version];
 await pool.query(`WITH fixture AS (
   INSERT INTO teaching.conversation_tasks(id,iss,room_id,author_id,author_role,plan,message_seq,status)
   SELECT gen_random_uuid(),$1,$2,$3,$4,'{}',n,CASE WHEN n=4 THEN 'revoked' ELSE 'failed' END
   FROM generate_series(3,105) n RETURNING *
  ), turns AS (
   INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id)
   SELECT iss,room_id,message_seq,'user',author_id,CASE WHEN message_seq=4 THEN '已撤销问题' ELSE '历史问题-'||message_seq END,id FROM fixture
  ) INSERT INTO teaching.market_calls(iss,product_id,version,buyer_id,buyer_role,request_id,room_id,task_id,channel)
   SELECT iss,$5,$6,author_id,author_role,gen_random_uuid(),room_id,id,'site' FROM fixture`,params);
 await pool.query('UPDATE teaching.conversations SET revision=105 WHERE iss=$1 AND id=$2',params.slice(0,2));
 const snapshot=await send(buyer,{action:'state',workspace:true},peer);
 assert.equal(snapshot.calls.length,101);
 assert.ok(snapshot.calls.some(c=>c.taskId===call.taskId));
 assert.equal(snapshot.calls[0].total,103);
 assert.ok(!snapshot.calls.some(c=>c.taskId===more.taskId));
 const older={action:'room-history',...key,conversationId:more.conversationId,revision:105,start:0,size:3};
 assert.deepEqual((await send(buyer,older)).messages.map(m=>m.text),['仅用于历史查找','历史问题-3','历史问题-5']);
 assert.deepEqual((await send(buyer,{action:'room-search',term:'仅用于历史查找'},peer)).rooms,[more.conversationId]);
 assert.deepEqual((await send(buyer,{action:'room-search',term:'已撤销问题'})).rooms,[]);
 assert.deepEqual((await send(buyer,{action:'room-search',term:'不存在的关键词'})).rooms,[]);
 await send(admin,{action:'official-save',operation:'withdraw',id:key.id,expectedRevision:2,requestId:randomUUID()});
 await assert.rejects(send(buyer,{action:'detail',...key}),e=>e.status===404);
 await assert.rejects(workerAccess(peer,call.taskId,config));
 await assert.rejects(send(buyer,older),e=>e.status===404);
 assert.deepEqual((await send(buyer,{action:'room-search',term:'仅用于历史查找'})).rooms,[]);
 await assert.rejects(send(admin,{action:'official-save',operation:'remove',id:key.id,expectedRevision:3,requestId:randomUUID()}),e=>e.status===409);
});
