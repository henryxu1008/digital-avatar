import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {creationPolicy,creationAllowed,saveCreationPolicy,creationPolicyIssue,creationModelRoute} from '../src/skill-creation-policy.ts';
import {creationMessages} from '../src/skill-creation.ts';
import {authorizeCreation,settleCreation} from '../src/skill-creation-billing.ts';
function setup(){
 const s=seedStore();s.models.push({id:999,provider:'测试',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'},pointRates:{inputRate:'2',outputRate:'4'}});
 s.modelRouting={scenes:{'通用对话':999},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false};return s;
}
test('administrators maintain creation policy and restrict access by role',()=>{
 const s=setup(),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 const p=creationPolicy(s);assert.ok(creationAllowed(s,'S001'));
 assert.equal(saveCreationPolicy(s,teacher,{...p,enabled:false}),s);
 assert.ok(creationPolicyIssue({...p,roles:[]}));
 assert.ok(creationPolicyIssue({...p,examples:Array(7).fill('示例')}));
 const next=saveCreationPolicy(s,admin,{...p,roles:['教师端'],instructions:'整理课程技能指令。',examples:['设计课程练习']});
 assert.equal(creationPolicy(next).revision,1);assert.ok(creationAllowed(next,'T001'));assert.equal(creationAllowed(next,'S001'),false);
 assert.equal(saveCreationPolicy(next,admin,p),next);
 const off=saveCreationPolicy(next,admin,{...creationPolicy(next),enabled:false});
 assert.equal(creationAllowed(off,'T001'),false);assert.ok(off.audits[0].action.includes('技能创建助手'));
});
test('generation uses current instructions and rejects stale authorizations',()=>{
 const s=setup(),admin=activeUser(s,'A001'),messages=creationMessages('生成练习',creationPolicy(s));
 const auth=authorizeCreation(s,'T001',messages);assert.ok(auth);
 const next=saveCreationPolicy(s,admin,{...creationPolicy(s),instructions:'输出教学技能草稿。'});
 assert.equal(authorizeCreation(next,'T001',messages),undefined);
 const current=creationMessages('生成练习',creationPolicy(next));assert.ok(authorizeCreation(next,'T001',current));
 assert.equal(settleCreation(next,auth,messages,{text:'{}',inputTokens:10,outputTokens:10,model:'test-model'}),next);
 const disabled=saveCreationPolicy(s,admin,{...creationPolicy(s),enabled:false});
 assert.equal(authorizeCreation(disabled,'T001',messages),undefined);
});

test('administrators can select a priced creation model while respecting user access',()=>{
 const s=setup(),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),policy=creationPolicy(s);
 assert.equal(saveCreationPolicy(s,admin,{...policy,modelId:12345}),s);
 const next=saveCreationPolicy(s,admin,{...policy,modelId:999});
 assert.equal(creationModelRoute(next,teacher).modelId,999);
 const restricted={...next,modelRouting:{...next.modelRouting,restrictUsers:true,allowedUserIds:['S001']}};
 assert.equal(creationModelRoute(restricted,teacher).modelId,undefined);
 const disabled={...next,models:next.models.map(m=>m.id===999?{...m,enabled:false}:m)};
 assert.ok(creationModelRoute(disabled,teacher).error);
});

