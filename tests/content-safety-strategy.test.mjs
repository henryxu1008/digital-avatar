import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createContentSafetyService} from '../server/content-safety.mjs';
import {previewSafetyBatch,addSafetyBatch,saveSafetyRule,saveSafetyPolicies,safetyPolicies,safetyHistory,restoreSafetyVersion,contentBlocked} from '../src/content-safety.ts';
import {seedStore,activeUser} from '../src/identity.ts';
test('graded rules, scene policy, restore and permission checks',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 const rule={term:'ＡＢＣ',scope:'对话输入',level:'中',enabled:true};
 assert.equal(saveSafetyRule(s,student,rule),s);
 s=saveSafetyRule(s,admin,rule);assert.equal(contentBlocked(s,'abc','对话输入'),true);
 assert.equal(saveSafetyRule(s,admin,{...rule,term:'abc'}),s);
 const policies=structuredClone(safetyPolicies(s));policies['对话输入'].minLevel='高';
 s=saveSafetyPolicies(s,admin,policies,2);assert.equal(contentBlocked(s,'abc','对话输入'),false);
 assert.equal(safetyHistory(s)[0].version,3);
 s=restoreSafetyVersion(s,admin,2);assert.equal(contentBlocked(s,'abc','对话输入'),true);
 assert.equal(safetyHistory(s)[0].version,4);
});
test('server versions validate authorization, concurrency and enforcement',()=>{
 const env={CONTENT_SAFETY_DB:':memory:',PLATFORM_ORIGIN:'https://example.org',SKILL_SESSION_SECRET:'test-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
 const svc=createContentSafetyService(env);
 function token(role,permissions){const a=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),b=Buffer.from(JSON.stringify({iss:'issuer',aud:'aud',sub:'A001',role,permissions,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');return a+'.'+b+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(a+'.'+b).digest('base64url')}
 const req={method:'POST',headers:{origin:'https://example.org',authorization:'Bearer '+token('管理端',['safety:manage'])}};
 const actor=svc.authorize(req);assert.throws(()=>svc.authorize({...req,headers:{...req.headers,origin:'https://evil.example'}}));
 assert.throws(()=>svc.authorize({...req,headers:{authorization:'Bearer '+token('学生端',[])}}));
 const first=svc.read(),body={expectedVersion:first.version,policies:first.policies,rules:[{id:'r1',term:'ABC',scope:'对话输入',level:'高',enabled:true,updatedAt:new Date().toISOString()}]};
 const saved=svc.save(actor,body);assert.equal(saved.version,2);assert.equal(svc.versions()[0].ruleCount,1);assert.equal(svc.readVersion(2).rules[0].term,'ABC');assert.equal(svc.readVersion(1).rules.length,0);assert.throws(()=>svc.readVersion(9),e=>e.status===404);assert.equal(svc.blocked('abc','对话输入'),true);
 assert.equal(svc.blocked('abc','对话输出'),false);assert.throws(()=>svc.save(actor,body),e=>e.status===409);
 assert.equal(svc.history().length,2);svc.close();
});
test('batch preview normalizes duplicates, rejects invalid rows and saves one version',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 s=saveSafetyRule(s,admin,{term:'ＡＢＣ',scope:'对话输入',enabled:true});
 const p=previewSafetyBatch(s,'abc\n新词\n新词\n'+'长'.repeat(101),'对话输入');
 assert.deepEqual(p.accepted,['新词']);assert.equal(p.duplicates.length,2);assert.deepEqual(p.invalid,[4]);
 assert.equal(addSafetyBatch(s,admin,'长'.repeat(101),'对话输入','中'),s);
 assert.equal(addSafetyBatch(s,student,'新词','对话输入','中'),s);
 const next=addSafetyBatch(s,admin,'abc\n新词\n另一个词','对话输入','中');
 assert.equal(next.safetyRules.length,3);assert.equal(safetyHistory(next)[0].version,3);
 assert.equal(addSafetyBatch(next,admin,Array.from({length:501},(_,i)=>'词'+i).join('\n'),'对话输入','中'),next);
});

test('production safety API serves summaries and selected snapshots with permission checks',async()=>{
 const {createProductionServer}=await import('../server/production.mjs');
 const env={CONTENT_SAFETY_DB:':memory:',PLATFORM_ORIGIN:'https://example.org',SKILL_SESSION_SECRET:'integration-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
 const sign=()=>{const a=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),b=Buffer.from(JSON.stringify({iss:'issuer',aud:'aud',sub:'A001',role:'管理端',permissions:['safety:manage'],exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');return a+'.'+b+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(a+'.'+b).digest('base64url')};
 const server=createProductionServer({env});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/api/content-safety',headers={Authorization:'Bearer '+sign(),Origin:'https://example.org','Content-Type':'application/json'};
 try{
  assert.equal((await fetch(url)).status,401);
  const initial=await (await fetch(url,{headers})).json();assert.equal(initial.versions[0].version,1);
  const body={expectedVersion:1,policies:initial.current.policies,action:'新增敏感词规则',rules:[{id:'test',term:'测试词',scope:'对话输入',level:'高',enabled:true,updatedAt:new Date().toISOString()}]};
  const saved=await fetch(url,{method:'POST',headers,body:JSON.stringify(body)});assert.equal(saved.status,200);
  const data=await saved.json();assert.equal(data.versions[0].ruleCount,1);assert.equal(data.versions[0].rules,undefined);
  const old=await (await fetch(url+'?version=1',{headers})).json();assert.equal(old.snapshot.rules.length,0);
  assert.equal((await fetch(url,{method:'POST',headers,body:JSON.stringify(body)})).status,409);
  assert.equal((await fetch(url+'?version=999',{headers})).status,404);
 }finally{await new Promise(r=>server.close(r))}
});
