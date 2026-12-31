import assert from 'node:assert/strict';
import test from 'node:test';
import {env,request} from './managed-skill-fixture.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {auditWallet} from '../server/wallet-audit.mjs';
import {marketAccrual,marketEvidence,validateMarketPolicy} from '../server/market-accrual.mjs';

const policy={ownerId:'T1',commissionRate:20,commissionVersion:'commission-1',pricingMode:'markup',multiplier:'1.5'};
const service={id:'personal-S1',version:'v1',modelId:17,pricingMode:'product',inputRate:'3',outputRate:'6',accrual:policy};
const config={inputRate:'2',outputRate:'4',apiKey:'must-stay-private'};

test('market accrual only uses complete policy versions and verified rates, with no self payment',()=>{
 const row={kind:'market-ai-chat',account:'个人',userId:'S1',inputTokens:1000,outputTokens:500,units:60000,
  inputRate:'3',outputRate:'6',...marketEvidence(service,config)};
 assert.equal(JSON.stringify(row).includes('must-stay-private'),false);
 assert.equal(marketAccrual(row).authorUnits,16000);
 assert.equal(marketAccrual({...row,userId:'T1'}).authorUnits,0);
 assert.equal(marketAccrual({...row,units:61000}).status,'unverified');
 assert.equal(marketAccrual({...row,outputRate:'8'}).status,'unverified');
 assert.equal(marketAccrual({...row,market:{...row.market,version:undefined}}).status,'unverified');
 for(const change of [{commissionRate:101},{commissionRate:undefined},{commissionVersion:''},{multiplier:'0.5'},{ownerId:'platform'},{ownerId:undefined}]){
  const invalid={...service,accrual:{...policy,...change}};
  assert.equal(validateMarketPolicy(invalid),false);
  assert.equal(marketAccrual({...row,...marketEvidence(invalid,config)}).status,'unverified');
 }
 const product={...service,accrual:{...policy,pricingMode:'product',multiplier:undefined}};
 const split=marketAccrual({...row,...marketEvidence(product,config)});
 assert.equal(split.authorUnits,48000);
 assert.equal(split.commissionUnits,12000);
});

test('published directory fixes the beneficiary and version, redis audit separates accrual from credits',async t=>{
 const redis=await teachingTestWallet(t);
 let calls=0;
 const gateway=createSkillGateway({env,redis,fetcher:async()=>{
  calls++;
  return Response.json({choices:[{message:{content:'回答'}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 t.after(()=>gateway.close());
 const manager=body=>gateway(request('管理端','A1',body,['models:manage','products:manage']));
 const student=body=>gateway(request('学生端','S1',body));
 assert.equal((await manager({action:'provider-save',owner:'A1',provider:'OpenAI',apiKey:'fixture-only'})).status,200);
 assert.equal((await manager({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',name:'gpt-test',inputRate:'2',outputRate:'4'}]})).status,200);
 const publish=services=>({action:'platform-service-sync',services});
 assert.equal((await student(publish([service]))).status,403);
 assert.equal((await manager(publish([{...service,accrual:{...policy,commissionRate:122}}]))).status,400);
 const platform={...service,id:'official-1',accrual:{ownerId:'platform',pricingMode:'product',commissionRate:20,commissionVersion:'v2'}};
 const legacy={...service,id:'old-1',accrual:undefined};
 assert.equal((await manager(publish([service,platform,legacy]))).status,200);
 await redis(['SET','wallet:units:S1',500000]);
 for(const item of [service,platform,legacy]){
  const body={action:'market-ai-chat',modelId:17,revision:1,id:'market-audit-turn-'+item.id,serviceId:item.id,
   serviceVersion:'v1',accountId:'S1',context:'测试',messages:[{role:'user',content:'你好'}],
   ownerId:'forged',accrual:{...policy,ownerId:'forged',commissionRate:0}};
  assert.equal((await student(body)).body.points,6);
  assert.equal((await student(body)).body.points,6);
 }
 assert.equal(calls,3);
 const entries=[];
 const report=await auditWallet(redis,{issuer:env.SKILL_SESSION_ISSUER,openingUnits:{S1:500000},onEntry:row=>entries.push(row)});
 assert.deepEqual(report.issues,[]);
 assert.equal(report.totals.marketUnits,180000);
 assert.deepEqual(report.performance.accrued,{entries:2,chargedUnits:120000,authorUnits:16000,platformUnits:104000,commissionUnits:16000});
 assert.deepEqual(report.performance.unverified,{entries:1,chargedUnits:60000});
 assert.deepEqual(report.performance.byOwner.map(r=>r.ownerId).sort(),['T1','platform']);
 assert.equal(entries.find(x=>x.performance.ownerId==='T1').performance.commissionVersion,'commission-1');
 assert.deepEqual(await redis(['MGET','wallet:units:S1','wallet:units:T1','wallet:units:forged']),['320000',null,null]);
});
