import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {schoolTestModel} from '../src/avatar-test-recovery.ts';
import {avatarTestQuote,avatarTestReceipt,settleAvatarTest} from '../src/avatar-test-billing.ts';

test('school self-test does not silently switch a pinned model to the last remaining slot',()=>{
 const a={modelId:1,revision:1},b={modelId:2,revision:7};
 assert.equal(schoolTestModel([a,b]),undefined);
 assert.equal(schoolTestModel([b]),b);
 assert.equal(schoolTestModel([b],1),undefined);
 assert.equal(schoolTestModel([a,b],2),b);
 assert.equal(schoolTestModel([],1),undefined);
});

test('avatar preview reuses the server charge after balance refresh and rejects a changed receipt',()=>{
 const s=seedStore(),user=activeUser(s,'S001'),wallet=s.personal[user.id];
 const avatar=wallet.avatars[0].id,text='你好';
 s.models=[{id:901,provider:'local',name:'test-model',enabled:true,connection:{kind:'ollama',endpoint:'http://localhost:11434'},
  inputs:['text'],outputs:['text'],tasks:['chat'],pointRates:{inputRate:'1',outputRate:'2'}}];
 s.modelRouting={...emptyRouting(),automaticRouting:true};
 const q=avatarTestQuote(s,user,avatar,text);
 assert.ok(q.model);
 const auth={id:'test-001',signature:q.signature};
 const result={text:'已收到',inputTokens:10,outputTokens:20,model:q.model.name,points:0.05,inputRate:'1',outputRate:'2'};
 const demo=settleAvatarTest(s,user,avatar,auth,result,text);
 assert.notEqual(demo,s);
 assert.equal(settleAvatarTest(demo,user,avatar,auth,result,text),demo);
 wallet.points=0;
 const before=structuredClone(wallet);
 assert.equal(avatarTestReceipt(s,user,avatar,auth,result,text),0.05);
 for(const change of [{points:0.04},{points:undefined},{model:'other'},{inputRate:'2'}])
  assert.equal(avatarTestReceipt(s,user,avatar,auth,{...result,...change},text),undefined);
 assert.deepEqual(wallet,before);
});
