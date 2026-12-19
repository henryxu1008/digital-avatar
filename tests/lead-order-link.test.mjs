import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {availableLeadOrders,linkLeadOrder,unlinkLeadOrder,leadStats} from '../src/consultation.ts';

test('成交关联只接受本人未关联的已交付订单且保留跟进记录',()=>{
 const s=seedStore(),owner=activeUser(s,'S001'),other=activeUser(s,'S002'),now=new Date().toISOString();
 s.leads=[{id:'lead',requestId:'r',ownerId:owner.id,avatarId:1,avatarName:'分身',name:'客户',contactType:'微信',contact:'test_a',need:'需求',source:'分身主页',createdAt:now,consentAt:now,status:'待成交',followups:[]},{id:'lead2',requestId:'r2',ownerId:owner.id,avatarId:1,avatarName:'分身',name:'客户2',contactType:'微信',contact:'test_b',need:'需求',source:'分身主页',createdAt:now,consentAt:now,status:'待成交',followups:[]}];
 s.trainingTransactions=[{id:'sale',sellerId:owner.id,buyerId:other.id,productId:'p',productName:'服务',price:'1.0000',status:'已交付',createdAt:now},{id:'foreign',sellerId:other.id,buyerId:owner.id,productId:'p2',productName:'服务2',price:'1.0000',status:'已交付',createdAt:now}];
 assert.deepEqual(availableLeadOrders(s,owner).map(o=>o.id),['sale']);
 assert.equal(linkLeadOrder(s,other,'lead','sale'),s);assert.equal(linkLeadOrder(s,owner,'lead','foreign'),s);
 const next=linkLeadOrder(s,owner,'lead','sale');assert.equal(next.leads[0].status,'已成交');assert.equal(next.leads[0].followups.length,1);
 assert.equal(leadStats(next,owner).won,1);assert.equal(linkLeadOrder(next,owner,'lead2','sale'),next);
 assert.equal(unlinkLeadOrder(next,other,'lead','错误'),next);assert.equal(unlinkLeadOrder(next,owner,'lead',''),next);
 const corrected=unlinkLeadOrder(next,owner,'lead','关联错误');
 assert.equal(corrected.leads[0].status,'待成交');assert.equal(corrected.leads[0].followups.length,2);
 assert.deepEqual(corrected.trainingTransactions,next.trainingTransactions);
 assert.equal(linkLeadOrder(corrected,owner,'lead2','sale').leads[1].status,'已成交');
});
