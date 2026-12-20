import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {creationMessages} from '../src/skill-creation.ts';
import {creationBillingQuote,authorizeCreation,settleCreation} from '../src/skill-creation-billing.ts';

function setup(){
 const s=seedStore();
 s.models.push({id:999,provider:'测试',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'},pointRates:{inputRate:'2',outputRate:'4'}});
 s.modelRouting={scenes:{'通用对话':999},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false};
 return s;
}
test('creation charges actual tokens once to shared balance and records platform usage',()=>{
 let s=setup();const messages=creationMessages('创建案例分析技能');
 const auth=authorizeCreation(s,'T001',messages);assert.ok(auth);
 const before=s.personal.T001.points,result={text:'{"name":"案例"}',inputTokens:1000,outputTokens:500,model:'test-model'};
 const next=settleCreation(s,auth,messages,result);
 assert.notEqual(next,s);assert.equal(next.personal.T001.points,Math.round((before-4)*10000)/10000);
 assert.equal(next.skillCreationUsage[0].points,4);
 assert.equal(next.personal.T001.ledger[0].amount,-4);
 assert.equal(settleCreation(next,auth,messages,result),next);
 assert.equal(next.personal.T001.ledger.some(l=>l.reason.includes('服务会话收益')),false);
});
test('creation rejects missing rates, insufficient shared balance, changed pricing and invalid usage',()=>{
 const s=setup(),messages=creationMessages('创建练习题'),auth=authorizeCreation(s,'S001',messages);assert.ok(auth);
 const result={text:'{}',inputTokens:100,outputTokens:100,model:'test-model'};
 const changed=structuredClone(s);changed.models.find(m=>m.id===999).pointRates.inputRate='3';
 assert.equal(settleCreation(changed,auth,messages,result),changed);
 assert.equal(settleCreation(s,auth,messages,{...result,inputTokens:NaN}),s);
 assert.equal(settleCreation(s,auth,messages,{...result,outputTokens:100000000}),s);
 const poor=structuredClone(s);poor.personal.S001.points=0;
 assert.ok(creationBillingQuote(poor,'S001',messages).error);assert.equal(authorizeCreation(poor,'S001',messages),undefined);
 const noRate=structuredClone(s);delete noRate.models.find(m=>m.id===999).pointRates;
 assert.equal(authorizeCreation(noRate,'S001',messages),undefined);
 assert.equal(authorizeCreation(s,'A001',messages),undefined);
});
