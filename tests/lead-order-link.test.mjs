import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {followLead,leadStats} from '../src/consultation.ts';

test('成交由本人记录跟进结果，无需关联固定价格订单',()=>{
 const s=seedStore(),owner=activeUser(s,'S001'),other=activeUser(s,'S002'),now=new Date().toISOString();
 s.leads=[{id:'lead',requestId:'r',ownerId:owner.id,avatarId:1,avatarName:'分身',name:'客户',contactType:'微信',contact:'test_a',need:'需求',source:'分身主页',createdAt:now,consentAt:now,status:'待成交',followups:[]}];
 assert.equal(followLead(s,other,'lead','已成交','确认'),s);
 assert.equal(followLead(s,owner,'lead','已成交',''),s);
 const next=followLead(s,owner,'lead','已成交','已确认合作');
 assert.equal(next.leads[0].status,'已成交');assert.equal(leadStats(next,owner).won,1);
 const corrected=followLead(next,owner,'lead','待成交','记录有误');
 assert.equal(corrected.leads[0].status,'待成交');assert.equal(corrected.leads[0].followups.length,2);
 assert.deepEqual(corrected.trainingTransactions,s.trainingTransactions);
});
