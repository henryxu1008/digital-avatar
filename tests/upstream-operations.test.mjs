import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {buyer,other,seller,operator,services,product,setup,task,iss} from './market-operations-fixture.mjs';
import {marketOperations} from '../server/teaching/market-operations.ts';

test('original tickets, consultation and dashboard use one operations journal and recheck cross-device actions',async t=>{
 const {web,peer,pool}=await setup(t);
 const send=(a,b,p=web)=>marketOperations(p,a,b,services);
 const list=async(a,p)=>(await send(a,{action:'ops-list'},p)).items;
 const create={action:'ops-open',kind:'ticket',form:{subject:'设备故障',type:'预约报修'},body:'无法打开',requestId:randomUUID()};
 const r=await send(buyer,create);
 assert.deepEqual(await send(buyer,create,peer),r);
 assert.equal((await list(other)).length,0);
 assert.equal((await list(operator))[0].form.subject,'设备故障');
 const update=(decision,expectedRevision)=>({action:'ops-update',id:r.targetId,note:'已核实',expectedRevision,decision,requestId:randomUUID()});
 const competing=await Promise.allSettled([send(operator,update('follow',1)),send(operator,update('follow',1),peer)]);
 assert.equal(competing.filter(v=>v.status==='fulfilled').length,1);
 assert.equal(competing.find(v=>v.status==='rejected').reason.status,409);
 await send(operator,{...update('follow',2),resolved:true});
 assert.equal((await list(buyer,peer))[0].form.resolved,true);
 await send(buyer,update('reply',3));
 assert.equal((await list(operator))[0].form.resolved,false);
 await send(operator,{...update('follow',4),resolved:true});
 await send(buyer,update('close',5));
 assert.equal((await list(buyer))[0].status,'closed');
 const appeal=await send(buyer,{...create,kind:'appeal',form:{subject:'请核对',type:'申诉'},requestId:randomUUID()});
 await send(operator,{...update('close',1),id:appeal.targetId});
 assert.equal((await list(buyer)).find(x=>x.id===appeal.targetId).lastNote,'已核实');
 const visit={action:'ops-visit',...product,visitId:randomUUID(),source:'分享链接'};
 await send(buyer,visit);await send(buyer,visit,peer);
 const inquiry={action:'ops-open',kind:'lead',...product,body:'课程咨询',requestId:randomUUID(),
  inquiry:{consent:true,source:'智能服务卡片',contactType:'电子邮箱',name:'学员',contact:'test@example.org'}};
 await assert.rejects(send(buyer,{...inquiry,inquiry:{...inquiry.inquiry,consent:false}}),e=>e.status===400);
 const lead=await send(buyer,inquiry);
 await send(buyer,inquiry,peer);
 assert.equal((await list(seller))[0].inquiry.contact,'test@example.org');
 assert.equal((await list(other)).length,0);
 await send(seller,{...update('follow',1),id:lead.targetId});
 await send(seller,{...update('close',2),id:lead.targetId,completed:true});
 assert.equal((await list(seller))[0].inquiry.completed,true);
 await task(pool,'completed');await task(pool,'completed');await task(pool,'failed');
 const query={action:'ops-business',page:1};
 const report=await send(seller,query);
 assert.deepEqual(report.totals,{users:1,leads:1,calls:2,revenue:0,visits:1,shared:1});
 assert.equal((await send(buyer,query)).rows.length,0);
 for(const [detail,n] of [['使用人数',1],['对话',2],['咨询',1],['访问',1],['收益',0]]){
  const page=await send(seller,{...query,detail,productId:product.productId},peer);
  assert.equal(page.total,n);assert.equal(page.rows.length,n);
  if(detail==='咨询')assert.equal(page.rows[0].status,'已完成');
  assert.ok(!JSON.stringify(page).includes(buyer.sub));
 }
 await pool.query("UPDATE teaching.market_products SET state='withdrawn' WHERE iss=$1",[iss]);
 assert.equal((await list(seller)).length,0);
 await assert.rejects(send(buyer,{...inquiry,requestId:randomUUID()}),e=>e.status===404);
 assert.equal((await send(seller,query)).totals.calls,2);
});

test('rejected product appeals pin the original review, only once across devices',async t=>{
 const {web,peer,pool}=await setup(t);
 const send=(a,b,p=web)=>marketOperations(p,a,b,services);
 const body={action:'ops-open',kind:'appeal',form:{subject:'审核申诉',type:'申诉',review:product},body:'请核对',requestId:randomUUID()};
 await assert.rejects(send(seller,body),e=>e.status===404);
 await pool.query("INSERT INTO teaching.market_decisions(iss,product_id,version,revision,actor_id,action,reason) VALUES($1,$2,1,2,$3,'reject','课程不可用')",[iss,product.productId,operator.sub]);
 await assert.rejects(send(other,body),e=>e.status===404);
 const parallel=await Promise.allSettled([send(seller,body),send(seller,{...body,requestId:randomUUID()},peer)]);
 assert.equal(parallel.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(parallel.find(r=>r.status==='rejected').reason.status,409);
 const [entry]=(await send(operator,{action:'ops-list'})).items;
 assert.equal(entry.form.decision.reason,'课程不可用');
 assert.equal(entry.form.review.version,1);
 const {rows:[{request_id:lookup}]}=await pool.query("SELECT request_id FROM teaching.market_events WHERE target_id=$1",[entry.id]);
 assert.equal((await send(seller,{action:'ops-receipt',lookup},peer)).receipt.targetId,entry.id);
 assert.equal((await send(other,{action:'ops-receipt',lookup})).receipt,null);
 assert.equal((await send(seller,{action:'ops-origins',productId:product.productId})).reviews[0].version,1);
 assert.deepEqual((await send(other,{action:'ops-origins',productId:product.productId})).reviews,[]);
});
