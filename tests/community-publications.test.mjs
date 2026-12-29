import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createProductionServer} from '../server/production.mjs';
import {serverSafety} from '../server/content-safety.mjs';

test('publications require consent and review, protect private data and enforce current safety rules',async()=>{
 const env={CONTENT_PUBLICATION_DB:':memory:',CONTENT_SAFETY_DB:':memory:',PLATFORM_ORIGIN:'https://example.org',
  SKILL_SESSION_SECRET:'integration-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
 const sign=(sub,role,permissions=[])=>{
  const h=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url');
  const p=Buffer.from(JSON.stringify({iss:'issuer',aud:'aud',sub,role,permissions,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
  return h+'.'+p+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(h+'.'+p).digest('base64url');
 };
 const student=sign('S001','学生端'),other=sign('S002','学生端'),admin=sign('A001','管理端',['content:review']);
 const server=createProductionServer({env});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/api/community-publications';
 const get=(path='',token='')=>fetch(url+path,{headers:token?{Authorization:'Bearer '+token}:{}});
 const post=(data,token,origin='https://example.org')=>fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
 const work={sourceId:'artifact-1',title:'课程案例',description:'案例简介',content:'课程正文',kind:'学习笔记快照'};
 const learning=url.replace('/community-publications','/community-learning');
 const learn=(data,token)=>fetch(learning,{method:'POST',headers:{Authorization:'Bearer '+token,Origin:'https://example.org','Content-Type':'application/json'},body:JSON.stringify(data)});
 try{
  assert.equal((await get('?view=workspace')).status,401);
  const snapshot=(await (await learn({action:'snapshot',...work},student)).json()).result;
  assert.equal((await post({action:'submit',id:'work-1',expectedRevision:0,consent:true,snapshotId:snapshot.id,work},other)).status,403);
  assert.equal((await post({action:'submit',id:'work-1',expectedRevision:0,consent:false,snapshotId:snapshot.id,work},student)).status,400);
  assert.equal((await post({action:'submit',id:'work-1',expectedRevision:0,consent:true,snapshotId:snapshot.id,work},student,'https://evil.example')).status,403);
  let response=await post({action:'submit',id:'work-1',expectedRevision:0,consent:true,snapshotId:snapshot.id,work},student);
  assert.equal(response.status,200);assert.equal((await response.json()).result.serverRevision,1);
  assert.deepEqual((await (await get()).json()).works,[]);
  assert.equal((await get('?view=review',other)).status,403);
  const review={action:'review',id:'work-1',expectedRevision:1,approved:true,reason:'内容完整'};
  assert.equal((await post(review,student)).status,403);
  assert.equal((await post(review,admin)).status,200);
  assert.equal((await post(review,admin)).status,409);
  const publicWork=(await (await get()).json()).works[0];
  assert.equal(publicWork.title,work.title);assert.equal(publicWork.sourceId,'');assert.deepEqual(publicWork.history,[]);
  assert.equal(publicWork.reviewerId,undefined);
  const comment={action:'comment',id:'work-1',commentId:'comment-1',text:'很有帮助'};
  assert.equal((await post(comment,other)).status,200);
  assert.equal((await post(comment,other)).status,200);
  assert.equal((await (await get('?comments=work-1')).json()).comments.length,1);
  assert.equal((await post({action:'delete-comment',id:'work-1',commentId:'comment-1'},student)).status,403);
  const safety=serverSafety(env),initial=safety.read();
  safety.save({sub:'A001'},{expectedVersion:initial.version,policies:initial.policies,rules:[{id:'r1',term:'课程正文',scope:'公开发布',level:'高',enabled:true,updatedAt:new Date().toISOString()}]});
  assert.deepEqual((await (await get()).json()).works,[]);
  assert.equal((await get('?comments=work-1')).status,404);
  const mine=(await (await get('?view=workspace',student)).json()).works[0];assert.equal(mine.publicationBlocked,true);
  assert.equal((await post({action:'withdraw',id:'work-1',expectedRevision:2},other)).status,403);
  assert.equal((await post({action:'withdraw',id:'work-1',expectedRevision:2},student)).status,200);
  // Simulate an older client whose snapshot included private card evidence.
  const prefix='STUDIO_ARTIFACT_V1\n';
  const card={heading:'课程导图',text:'知识概览',parent:null,source:'教材',label:'第二章'};
  const legacy={...work,sourceId:'map-1',kind:'思维导图',content:prefix+JSON.stringify({
   kind:'思维导图',cards:[{...card,evidence:'原文摘录'}],coverage:{files:['未展示资料']}
  })};
  const map=(await (await learn({action:'snapshot',...legacy},student)).json()).result;
  assert.equal((await post({action:'submit',id:'work-2',expectedRevision:0,consent:true,snapshotId:map.id,work:legacy},student)).status,200);
  assert.equal((await post({...review,id:'work-2'},admin)).status,200);
  for(const response of [await get(),await get('?view=workspace',other)]){
   const row=(await response.json()).works.find(w=>w.id==='work-2');
   assert.deepEqual(JSON.parse(row.content.slice(prefix.length)),{kind:'思维导图',cards:[card]});
  }
  const original=(await (await get('?view=workspace',student)).json()).works.find(w=>w.id==='work-2');
  assert.equal(original.content,legacy.content);
 }finally{await new Promise(r=>server.close(r))}
});
