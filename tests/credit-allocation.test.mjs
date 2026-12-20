import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser,emptyPersonal} from '../src/identity.ts';
import {allocateCreditBatch,allocationIssue,allocationRecipients} from '../src/credit-allocation.ts';
import {openVisitorAccount} from '../src/market-conversations.ts';
import {spendablePoints} from '../src/wallet-allocation.ts';
import {allocateVisitorPoints} from '../src/visitor-credit-allocation.ts';

test('batch grants are authorized, atomic, recorded and idempotent',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const r={id:'batch-test',role:'学生端',recipientIds:[student.id],amount:12.3456};
 assert.ok(allocationIssue(s,teacher,r));
 assert.equal(allocateCreditBatch(s,teacher,r),s);
 for(const bad of [{...r,recipientIds:[student.id,'missing']},{...r,recipientIds:[student.id,student.id]},
  {...r,amount:0},{...r,amount:0.00001},{...r,role:'教师端'}]){
  assert.ok(allocationIssue(s,admin,bad));assert.equal(allocateCreditBatch(s,admin,bad),s);
 }
 const next=allocateCreditBatch(s,admin,r);
 assert.equal(next.personal[student.id].points,s.personal[student.id].points+12.3456);
 assert.equal(spendablePoints(next.personal[student.id].ledger),Math.round((spendablePoints(s.personal[student.id].ledger)+12.3456)*10000)/10000);
 assert.equal(next.creditAllocationBatches[0].total,12.3456);
 assert.equal(next.personal[student.id].ledger[0].walletKind,'赠送');
 assert.equal(allocateCreditBatch(next,admin,r),next);
 assert.ok(next.audits.length>s.audits.length);
});

test('teacher and visitor grants use their respective wallets',()=>{
 const s=openVisitorAccount(seedStore(),'V001'),admin=activeUser(s,'A001');
 assert.ok(allocationRecipients(s,'教师端').some(u=>u.id==='T001'));
 const t=allocateCreditBatch(s,admin,{id:'teacher-test',role:'教师端',recipientIds:['T001'],amount:10});
 const v=allocateCreditBatch(t,admin,{id:'visitor-test',role:'访客端',recipientIds:['V001'],amount:15});
 assert.equal(v.personal.T001.points,s.personal.T001.points+10);
 assert.equal(v.visitorAccounts[0].points,s.visitorAccounts[0].points+15);
 assert.equal(v.creditAllocationBatches.length,2);
 assert.equal(v.visitorAccounts[0].ledger[0].orderId,'allocation:batch:visitor-test:V001');
 const disabled={...s,visitorAccounts:s.visitorAccounts.map(v=>({...v,status:'停用'}))};
 assert.equal(allocationRecipients(disabled,'访客端').length,0);
 assert.equal(allocateCreditBatch(disabled,admin,{id:'disabled',role:'访客端',recipientIds:['V001'],amount:1}),disabled);
 assert.equal(allocateVisitorPoints(disabled,admin,'V001',1,'disabled'),disabled);
});

test('multiple recipients are credited together and disabled accounts are rejected',()=>{
 const s=seedStore(),original=activeUser(s,'S001'),admin=activeUser(s,'A001');
 const extra={...original,id:'S-EXTRA',name:'学生乙'},disabled={...original,id:'S-DISABLED',status:'停用'};
 const initial={...s,users:[...s.users,extra,disabled],personal:{...s.personal,'S-EXTRA':emptyPersonal(),'S-DISABLED':emptyPersonal()}};
 const request={id:'multi',role:'学生端',recipientIds:['S001','S-EXTRA'],amount:25};
 const next=allocateCreditBatch(initial,admin,request);
 assert.equal(next.personal.S001.points,initial.personal.S001.points+25);
 assert.equal(next.personal['S-EXTRA'].points,25);
 assert.equal(next.creditAllocationBatches[0].total,50);
 assert.equal(next.creditAllocationBatches[0].recipients.length,2);
 assert.equal(allocateCreditBatch(initial,admin,{...request,recipientIds:['S001','S-DISABLED']}),initial);
 assert.ok(!allocationRecipients(initial,'学生端').some(u=>u.id==='S-DISABLED'));
});

test('enabled legacy accounts without a wallet can receive their first grant',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 const personal={...s.personal};delete personal[student.id];
 const legacy={...s,personal};
 assert.equal(allocationRecipients(legacy,'学生端').find(u=>u.id===student.id).balance,0);
 const next=allocateCreditBatch(legacy,admin,{id:'first-grant',role:'学生端',recipientIds:[student.id],amount:7});
 assert.equal(next.personal[student.id].points,7);
 assert.equal(spendablePoints(next.personal[student.id].ledger),7);
});
