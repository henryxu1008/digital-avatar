import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {auditWallet} from '../server/wallet-audit.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const issuer='https://school.test',time='2026-12-30T12:00:00.000Z',now=Date.parse(time);
const readonly=client=>command=>{
 assert.ok(['SCAN','SSCAN','MGET','LLEN','LRANGE'].includes(command[0]),'the shadow must never mutate Redis');
 return client(command);
};
const usage=(userId,id,kind,units,free=false)=>JSON.stringify({id:userId+':'+id,userId,kind,units,account:free?'平台':'个人',time});
const find=(report,id)=>report.accounts.find(a=>a.accountId===id);

test('P4A reads beyond 1,000, counts global probes once and never invoices platform use',async t=>{
 const db=await teachingTestWallet(t),redis=readonly(db);
 await db(['EVAL',String.raw`
  for i=1,1005 do
   local raw=cjson.encode({id='A:'..i,userId='A',kind='generation',account='个人',units=2,time=ARGV[1]})
   redis.call('LPUSH','skill:usage:A',raw)
   redis.call('LPUSH','skill:usage',raw)
  end
  return 1`,0,time]);
 const init=JSON.stringify({id:'initialize:A',kind:'initialize',accountId:'A',actor:'M',units:10000,time});
 await db(['LPUSH','account:ledger:A',init]);
 await db(['LPUSH','skill:usage',usage('A','probe','connection-test',50,true)]);
 const review=usage('A','review','review-ai-chat',500,true),market=usage('A','market','market-ai-chat',30);
 for(const key of ['skill:usage','skill:usage:A'])await db(['LPUSH',key,review,market]);
 const voice=usage('A','preview','preview',20);
 for(const key of ['voice:usage','voice:usage:A'])await db(['LPUSH',key,voice]);
 await db(['SET','wallet:units:A',7840]);
 const hold=JSON.stringify({id:'A:busy',units:100,expires:now+100});
 await db(['SET','skill:hold:A',hold]);
 const rows=[],report=await auditWallet(redis,{issuer,now,pageSize:230,onEntry:async row=>rows.push(row)});
 assert.deepEqual(report.issues,[]);
 assert.equal(report.ok,true);
 assert.equal(report.totals.entries,1010);
 assert.equal(report.totals.creditUnits,10000);
 assert.equal(report.totals.debitUnits,2060);
 assert.equal(report.totals.marketUnits,30);
 assert.equal(report.totals.freeUnits,550);
 assert.equal(report.totals.usageUnits,2610);
 assert.equal(report.totals.heldUnits,100);
 assert.equal(report.totals.differenceUnits,0);
 assert.equal(rows.length,1010);
 const oldest=rows.find(x=>x.id==='A:1');
 assert.equal(oldest.index,1006);
 assert.equal(oldest.ordinal,1);
 assert.equal(rows.find(x=>x.id==='A:market').ordinal,1007);
 assert.equal(rows.find(x=>x.id==='A:market').digest,sha(market));
 assert.equal(rows.find(x=>x.source==='probe').deltaUnits,0);
 assert.equal(rows.find(x=>x.source==='account').actor,'M');
 const expired=await auditWallet(redis,{issuer,now:now+100});
 assert.deepEqual(expired.issues.map(x=>x.code),['expired-hold']);
 assert.equal(expired.totals.expiredUnits,100);
 assert.equal(expired.totals.heldUnits,0);
 assert.equal(expired.totals.unexplainedUnits,0);
 assert.deepEqual(await db(['MGET','skill:hold:A','wallet:units:A']),[hold,'7840']);
});

test('P4A reconciles school batches, experiment rewards, per-person redemptions and payment reversals',async t=>{
 const db=await teachingTestWallet(t),redis=readonly(db);
 const code='code:'+sha('DEPOSIT');
 await db(['SET','account:'+code,JSON.stringify({units:3,limit:2})]);
 await db(['SADD','account:'+code+':users','S1','S2']);
 const row=(accountId,id,kind,units,extra={})=>db(['LPUSH','account:ledger:'+accountId,
  JSON.stringify({accountId,id,kind,units,time,...extra})]);
 const scope={actor:'T',courseId:8,rosterVersion:3,note:'course'};
 for(const id of ['S1','S2']){
  await row(id,'batch','transfer-in',50,scope);
  await row(id,code,'redeem',3);
 }
 await row('T','batch','transfer-out',-100,scope);
 await db(['SET','account:grant:T:batch',sha(JSON.stringify(['T','transfer',['S1','S2'],50,'course',issuer,8,3]))]);
 await row('T','exp-reward:run','transfer-out',-10,{courseId:8});
 await row('S1','exp-reward:run','transfer-in',10,{courseId:8});
 await db(['SET','teaching:reward:'+sha(issuer)+':exp-reward:run',JSON.stringify([8,'S1','T',10])]);
 const owner='visitor:V1',payment={orderId:'P',owner,amount:2.0003,channel:'wechat',time};
 const credit=JSON.stringify(payment),refund=JSON.stringify({...payment,id:'refund:P',kind:'refund',amount:-2.0003});
 await db(['LPUSH','payment:ledger:'+owner,credit,refund]);
 await db(['MSET','payment:credited:P',credit,'payment:reversed:P',refund,'wallet:units:'+owner,0,
  'wallet:units:T',0,'wallet:units:S1',63,'wallet:units:S2',53]);
 const options={issuer,now,courseClasses:{8:'class-A'},openingUnits:{T:110}};
 const report=await auditWallet(redis,options);
 assert.deepEqual(report.issues,[]);
 assert.equal(report.totals.entries,9);
 assert.equal(report.groups.classes[0].classId,'class-A');
 assert.equal(report.groups.courses[0].creditUnits,110);
 assert.equal(report.groups.classes[0].debitUnits,110);
 assert.equal(find(report,owner).creditUnits,20003);
 assert.equal(find(report,owner).debitUnits,20003);
 assert.equal(find(report,'T').expectedUnits,0);
 await db(['SREM','account:'+code+':users','S2']);
 await db(['SADD','account:'+code+':users','S3']);
 await db(['DEL','payment:reversed:P']);
 await db(['MSET','account:grant:T:batch','wrong','wallet:units:S1',61]);
 const bad=await auditWallet(redis,options);
 assert.equal(bad.ok,false);
 for(const id of ['T','S1','S2',owner,'S3'])assert.equal(find(bad,id).ok,false);
 assert.equal(find(bad,'S1').unexplainedUnits,2);
 assert.ok(bad.issues.some(x=>x.code==='missing-proof'&&x.accountId===owner));
 assert.ok(bad.issues.some(x=>x.code==='orphan-proof'&&x.accountId==='S3'));
 assert.ok(bad.issues.some(x=>x.code==='proof-mismatch'&&x.accountId==='T'));
});

test('P4A blocks duplicate automation, duplicate billing, unknown owners, mismatched copies and moving snapshots',async t=>{
 const db=await teachingTestWallet(t),redis=readonly(db);
 const id='auto:'+sha('automatic');
 for(const actor of ['M1','M2']){
  await db(['LPUSH','account:ledger:S',JSON.stringify({id,actor,accountId:'S',units:10,kind:'grant',time})]);
  await db(['SET','account:grant:'+actor+':'+id,sha(JSON.stringify([actor,'grant',['S'],10,'']))]);
 }
 await db(['SET','wallet:units:S',14]);
 const paid=usage('S','chat','general-chat',3);
 await db(['LPUSH','skill:usage:S',paid,paid,usage('S','unknown','future-kind',1),usage('T','id','course-qa',1),'oops']);
 await db(['LPUSH','skill:usage',paid]);
 await db(['SET','payment:credited:P',JSON.stringify({owner:'visitor:V',orderId:'P'})]);
 let first=true;
 const report=await auditWallet(redis,{issuer,now,onEntry:async()=>{
  if(first){first=false;await db(['SET','wallet:units:late',20])}
 }});
 assert.equal(report.ok,false);
 assert.equal(find(report,'S').differenceUnits,0);
 assert.equal(find(report,'S').ok,false);
 assert.equal(find(report,'visitor:V').ok,false);
 assert.deepEqual(report.issues.map(x=>x.code).sort(),
  ['duplicate','duplicate','invalid-row','invalid-usage','orphan-proof','snapshot-changed','unknown-kind','usage-copy']);
 await assert.rejects(()=>auditWallet(async()=>{throw Error('unavailable')},{issuer,now}),/unavailable/);
});
