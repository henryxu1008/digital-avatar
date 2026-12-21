import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {settlementRows,settlementPeriod} from '../src/settlement-records.ts';

test('结算记录按账号隔离并识别历史缺失和分账差异',()=>{
 const s=seedStore(),time='2026-12-21T02:00:00Z';
 const base={sessionId:'session',productId:'p',productName:'服务',version:'v1',inputRate:'1',outputRate:'2',inputTokens:100,outputTokens:50,points:3,time,estimated:false};
 s.serviceUsage=[
  {...base,id:'1',buyerId:'S001',ownerId:'T001',authorShare:2,platformRetained:1},
  {...base,id:'2',buyerId:'S002',ownerId:'T001',authorShare:1,platformRetained:1},
  {...base,id:'3',buyerId:'S002',ownerId:'T002'}
 ];
 s.tokenUsage=[{id:'t',userId:'S001',account:'个人',modelName:'模型',scene:'对话',inputTokens:1,outputTokens:1,inputRate:'1',outputRate:'1',points:1,time},
  {id:'p',userId:'S001',account:'平台',modelName:'模型',scene:'测试',inputTokens:1,outputTokens:1,inputRate:'1',outputRate:'1',points:1,time}];
 const student=settlementRows(s,'S001',false),teacher=settlementRows(s,'T001',false),admin=settlementRows(s,'A001',true);
 assert.deepEqual(student.map(r=>r.id),['service:1','token:t']);
 assert.equal(teacher.length,2);assert.equal(teacher[1].issue,'分账合计与扣费不一致');
 assert.equal(admin.length,5);assert.equal(admin.find(r=>r.id==='service:3').issue,'历史记录缺少分账明细');
 assert.deepEqual(settlementRows(s,'S001',true),[]);
});
test('本月按北京时间边界计算',()=>{
 const now=new Date('2026-12-21T00:00:00Z');
 assert.equal(settlementPeriod('2026-11-30T16:00:00Z','本月',now),true);
 assert.equal(settlementPeriod('2026-11-30T15:59:59Z','本月',now),false);
 assert.equal(settlementPeriod('invalid','全部时间',now),false);
});
