import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createProductionServer} from '../server/production.mjs';
test('peer task endpoints are disabled while learning snapshots continue',async()=>{
 const env={CONTENT_PUBLICATION_DB:':memory:',CONTENT_SAFETY_DB:':memory:',PLATFORM_ORIGIN:'https://example.org',SKILL_SESSION_SECRET:'secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
 const sign=(sub,role,permissions=[])=>{const a=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),b=Buffer.from(JSON.stringify({iss:'issuer',aud:'aud',sub,role,permissions,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');return a+'.'+b+'.'+createHmac('sha256','secret').update(a+'.'+b).digest('base64url')};
 const owner=sign('S001','学生端');
 const server=createProductionServer({env});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port+'/api/';
 const call=(path,token,data,actor)=>fetch(base+path,{method:data?'POST':'GET',headers:{Origin:'https://example.org',Authorization:'Bearer '+token,...(actor?{'X-Community-Actor':actor}:{}),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const action=(data,t,a)=>call('community-learning',t,data,a);
 const view=(v,t)=>call('community-learning?view='+v,t);
 const result=async r=>(await r.json()).result;
 try{
  for(const body of [{action:'roster'},{action:'share'},{action:'assign'},{action:'cancel'},{action:'feedback'}])assert.equal((await action(body,owner)).status,410);
  for(const viewName of ['roster','mine','class','peer'])assert.equal((await view(viewName,owner)).status,410);
  const snap=await result(await action({action:'snapshot',sourceId:'artifact-1',kind:'学习笔记快照',content:'学习内容',courseId:1},owner));
  assert.ok(snap.id);
 }finally{await new Promise(r=>server.close(r))}
});

test('trusted source registration is required in strict mode and revocation hides downstream shares',async()=>{
 const key='a'.repeat(40);
 const env={CONTENT_PUBLICATION_DB:':memory:',CONTENT_SAFETY_DB:':memory:',CONTENT_REQUIRE_VERIFIED_SOURCES:'true',LEARNING_SOURCE_REGISTRY_KEY:key,PLATFORM_ORIGIN:'https://example.org',SKILL_SESSION_SECRET:'secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
 const sign=(sub,role,permissions=[])=>{const a=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),b=Buffer.from(JSON.stringify({iss:'issuer',aud:'aud',sub,role,permissions,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');return a+'.'+b+'.'+createHmac('sha256','secret').update(a+'.'+b).digest('base64url')};
 const admin=sign('A001','管理端',['courses:manage','content:review']),student=sign('S001','学生端'),teacher=sign('T001','教师端');
 const server=createProductionServer({env});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port+'/api/';
 const post=(path,t,data,origin=true)=>fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json',...(origin?{Origin:'https://example.org'}:{})},body:JSON.stringify(data)});
 const get=(path,t)=>fetch(base+path,{headers:t?{Authorization:'Bearer '+t}:{}});
 const result=async r=>(await r.json()).result;
 const source={sourceId:'artifact-1',kind:'学习笔记快照',content:'课程内容',courseId:1};
 const registry={...source,ownerId:'S001',enabled:true,expectedRevision:0};
 try{
  assert.equal((await post('community-learning',student,{action:'snapshot',...source})).status,403);
  assert.equal((await post('learning-source-registry',key,registry)).status,403);
  assert.equal((await post('learning-source-registry',student,registry,false)).status,401);
  const registered=await result(await post('learning-source-registry',key,registry,false));
  assert.equal(registered.revision,1);
  const snap=await result(await post('community-learning',student,{action:'snapshot',...source}));
  assert.ok(snap.id);
  const work={...source,title:'作品',description:'简介'};
  await post('community-publications',student,{action:'submit',id:'w1',expectedRevision:0,consent:true,snapshotId:snap.id,work});
  assert.equal((await post('community-publications',admin,{action:'review',id:'w1',expectedRevision:1,approved:true,reason:'通过'})).status,200);
  assert.equal((await (await get('community-publications')).json()).works.length,1);
  assert.equal((await post('learning-source-registry',key,{...registry,enabled:false,expectedRevision:1},false)).status,200);
  assert.equal((await (await get('community-publications')).json()).works.length,0);
  assert.equal((await get('community-learning?view=class',teacher)).status,410);
  assert.equal((await post('community-learning',student,{action:'snapshot',...source})).status,403);
 }finally{await new Promise(r=>server.close(r))}
});
