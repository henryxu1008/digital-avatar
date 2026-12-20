import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {platformDraftModel,platformDraftSignature,recordPlatformDraft} from '../src/platform-skill-draft.ts';

test('platform draft requires skill management permission and records usage without personal debits',()=>{
 const s=seedStore();
 s.models.push({id:999,provider:'测试',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'}});
 s.modelRouting={scenes:{'通用对话':999},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false};
 const admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 assert.equal(platformDraftModel(s,admin).model.id,999);
 assert.ok(platformDraftModel(s,student).error);
 const result={text:'草稿',inputTokens:100,outputTokens:50,model:'test-model'};
 const signature=platformDraftSignature(s,admin);
 assert.equal(recordPlatformDraft(s,student,999,'生成技能',result,signature),s);
 assert.equal(recordPlatformDraft(s,admin,998,'生成技能',result,signature),s);
 assert.equal(recordPlatformDraft(s,admin,999,'生成技能',{...result,inputTokens:NaN},signature),s);
 const changed=structuredClone(s);changed.models.find(m=>m.id===999).name='changed';
 assert.equal(recordPlatformDraft(changed,admin,999,'生成技能',result,signature),changed);
 const next=recordPlatformDraft(s,admin,999,'生成技能',result,signature);
 assert.notEqual(next,s);
 assert.match(next.audits[0].action,/平台技能草稿生成/);
 assert.deepEqual(next.personal,s.personal);
});
