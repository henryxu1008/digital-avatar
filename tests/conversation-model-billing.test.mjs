import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {conversationModels} from '../src/conversation-models.ts';
import {authorizeToken,settleToken} from '../src/token-accounting.ts';
import {serviceTurnEstimate} from '../src/market-conversations.ts';

function setup(){
 const s=seedStore();
 s.models.push({id:998,provider:'测试',name:'priced',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'},pointRates:{inputRate:'2',outputRate:'4'}},
  {id:999,provider:'测试',name:'unpriced',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'}});
 return s;
}
test('manual selection only offers enabled priced models and respects course privacy',()=>{
 const s=setup(),p={userId:'S001'};
 assert.ok(conversationModels(s,p).some(m=>m.id===998));
 assert.ok(!conversationModels(s,p).some(m=>m.id===999));
 s.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[1],allowedUserIds:[],restrictUsers:false,courseModels:{1:998}};
 assert.equal(conversationModels(s,p,{key:'course-service:test',products:[{policy:{courseId:1}}]}).length,0);
 s.modelRouting.restrictUsers=true;
 assert.equal(conversationModels(s,p).length,0);
});
test('explicit model pricing uses model rates and token usage settles once',()=>{
 const s=setup(),user=activeUser(s,'S001'),auth=authorizeToken(s,user,998,'服务人格测试','个人');
 assert.ok(auth);
 const result={text:'回答',inputTokens:1000,outputTokens:500,model:'priced'};
 const next=settleToken(s,user,auth,result);
 assert.equal(next.tokenUsage[0].points,4);
 assert.equal(next.personal.S001.points,Math.round((s.personal.S001.points-4)*10000)/10000);
 assert.equal(settleToken(next,user,auth,result),next);
 const changed=structuredClone(s);changed.models.find(m=>m.id===998).pointRates.outputRate='5';
 assert.equal(settleToken(changed,user,auth,result),changed);
 const entry={key:'service:platform:test',products:[{policy:{category:'测试',inputRate:'1',outputRate:'1',freeCourseIds:[],pricingMode:'product'}}]};
 assert.deepEqual(serviceTurnEstimate(s,entry,'S001','问题',undefined,'课堂答疑',undefined,998,undefined,false).rates,{inputRate:'1',outputRate:'1'});
 assert.deepEqual(serviceTurnEstimate(s,entry,'S001','问题',undefined,'课堂答疑',undefined,998,undefined,true).rates,{inputRate:'2',outputRate:'4'});
});
