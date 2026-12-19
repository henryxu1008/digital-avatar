import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {businessOverview,weekRange} from '../src/business-overview.ts';

test('business overview respects ownership, date boundaries and visit-only sources',()=>{
 const s=seedStore(),u=activeUser(s,'S001'),start=new Date('2026-12-14T00:00:00Z'),end=new Date('2026-12-21T00:00:00Z');
 s.pageVisits=[{id:'a',ownerId:u.id,avatarId:1,time:start.toISOString()},{id:'b',ownerId:u.id,avatarId:1,time:end.toISOString()},{id:'c',ownerId:'S002',avatarId:2,time:start.toISOString()}];
 const result=businessOverview(s,u,start,end);
 assert.equal(result.visits.length,1);assert.equal(result.sources.length,1);assert.equal(result.sources[0].visits,1);assert.equal(result.sources[0].leads,0);
 assert.equal(businessOverview(s,activeUser(s,'T001'),start,end).visits.length,0);
});
test('weekly range uses Monday and exclusive next Monday',()=>{
 const {start,end}=weekRange(0,new Date(2026,11,20,12));
 assert.equal(start.getDay(),1);assert.equal(start.getDate(),14);assert.equal(end.getDate(),21);
});
test('pending work remains visible when its consultation predates the selected period',()=>{
 const s=seedStore(),u=activeUser(s,'S001');
 s.leads=[{id:'old',requestId:'r',ownerId:u.id,avatarId:1,avatarName:'分身',name:'客户',contactType:'微信',contact:'test_a',need:'需求',source:'分身主页',createdAt:'2020-01-01T00:00:00Z',consentAt:'2020-01-01T00:00:00Z',status:'待跟进',followups:[]}];
 const stats=businessOverview(s,u,new Date('2026-12-01T00:00:00Z'));
 assert.equal(stats.leads.length,0);assert.deepEqual(stats.pendingLeads.map(l=>l.id),['old']);
});
test('service earnings count only the owner and selected period, including free usage',()=>{
 const s=seedStore(),u=activeUser(s,'T001'),start=new Date('2026-12-14T00:00:00Z'),end=new Date('2026-12-21T00:00:00Z');
 const row={id:'a',ownerId:u.id,time:start.toISOString(),points:1.2345};
 s.serviceUsage=[row,{...row,id:'b',points:0,freeReason:'授课班级免费'},{...row,id:'c',ownerId:'S001'},{...row,id:'d',time:end.toISOString()}];
 const stats=businessOverview(s,u,start,end);
 assert.equal(stats.usage.length,2);assert.equal(stats.revenue,1.2345);
 assert.equal(businessOverview(s,activeUser(s,'A002'),start,end).usage.length,0);
});
