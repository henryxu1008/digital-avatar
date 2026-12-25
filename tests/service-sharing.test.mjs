import test from 'node:test';
import assert from 'node:assert/strict';
import {createServiceSharing} from '../server/service-sharing.mjs';

const env={SERVICE_SHARING_DB:':memory:',SERVICE_SHARING_ENCRYPTION_KEY:'x'.repeat(32),PLATFORM_ORIGIN:'https://example.com',SKILL_SESSION_SECRET:'secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
const owner={sub:'T001',role:'教师端'},admin={sub:'A001',role:'管理端',permissions:['products:manage']};
const key='service:T001:abc',snapshot={name:'教学服务',intro:'课程答疑',providerName:'教师',category:'经济学',consultationEnabled:true};
const publish={action:'publish-reviewed',reviewerId:'A001',key,ownerId:'T001',productId:'abc',version:new Date(Date.now()-5000).toISOString(),snapshot};

test('approved services are public without a separate sharing review',()=>{
 const s=createServiceSharing(env);
 try{
  assert.throws(()=>s.execute(owner,publish));
  assert.throws(()=>s.execute(admin,{...publish,reviewerId:'A002'}));
  assert.throws(()=>s.execute(admin,{...publish,snapshot:{...snapshot,name:''}}));
  assert.throws(()=>s.execute(owner,{action:'submit',key}));
  assert.throws(()=>s.list(admin,true));
  const result=s.execute(admin,publish);
  assert.equal(result.status,'已公开');
  assert.equal(s.publicItem(key).name,snapshot.name);
  assert.equal(s.execute(admin,publish).revision,result.revision);
  s.visit(key,'visit-1');s.visit(key,'visit-1');s.visit(key,'owner-visit',owner);
  const input={requestId:'req-1',name:'访客',contactType:'电子邮箱',contact:'a@example.com',need:'咨询课程',consent:true};
  const lead=s.lead(key,input);assert.equal(s.lead(key,input).id,lead.id);
  const row=s.list(owner)[0];assert.equal(row.visits,1);assert.equal(row.leads.length,1);
  assert.equal(s.list({sub:'T002',role:'教师端'}).length,0);
  assert.throws(()=>s.execute({sub:'T002',role:'教师端'},{action:'revoke',key}));
  s.execute(admin,{action:'revoke',key});
  assert.equal(s.publicItem(key),undefined);
  assert.throws(()=>s.execute(admin,publish));
  assert.throws(()=>s.lead(key,{...input,requestId:'req-2'}));
 }finally{s.close()}
});
