import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {createGateway} from '../server/open-platform-gateway.mjs';
test('HTTP gateway enforces scopes, rate limits, signed events, sync idempotency and proxy boundaries',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'platform-gateway-')),admin='test-admin-'+('a'.repeat(32)),dataFile=join(dir,'state.json'),sourceFile=join(dir,'source.json'),agentsFile=join(dir,'agents.json');
 writeFileSync(sourceFile,JSON.stringify({courses:[{id:1,name:'课程',classId:'C1',private:'hidden'}]}));
 writeFileSync(agentsFile,JSON.stringify([{id:'agent1',url:'http://127.0.0.1:9999/v1/chat/completions',model:'test'}]));
 let upstream;
 const server=createGateway({adminToken:admin,dataFile,sourceFile,agentsFile,origins:['http://localhost:5173'],allowLocalAgents:true,fetchImpl:async(url,options)=>{upstream={url:String(url),options};return Response.json({object:'chat.completion',choices:[{message:{role:'assistant',content:'完成'}}]})}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 async function call(path,{method='GET',token=admin,data,headers={}}={}){
  const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:data===undefined?undefined:typeof data==='string'?data:JSON.stringify(data)});
  return {code:response.status,body:await response.json(),trace:response.headers.get('x-trace-id')};
 }
 try{
  assert.equal((await call('/health',{token:'',headers:{Origin:'https://untrusted.example'}})).code,403);
  assert.equal((await call('/openapi.json',{token:''})).body.openapi,'3.0.3');
  assert.equal((await call('/admin/state',{token:'bad'})).code,401);
  const created=await call('/admin/tokens',{method:'POST',data:{name:'client',scopes:['courses:read'],limit:1,hours:1}});
  assert.equal(created.code,201);const token=created.body.value;
  assert.ok(!readFileSync(dataFile,'utf8').includes(token));
  assert.equal((await call('/api/v1/classes',{token})).code,403);
  const response=await call('/api/v1/courses',{token});assert.equal(response.code,200);assert.equal(response.body[0].private,undefined);assert.ok(response.trace);
  assert.equal((await call('/api/v1/courses',{token})).code,429);
  await call('/admin/tokens/'+created.body.token.id+'/revoke',{method:'POST',data:{}});
  assert.equal((await call('/api/v1/courses',{token})).code,401);
  const channel=await call('/admin/channels',{method:'POST',data:{name:'hook',kind:'Webhook'}}),c=channel.body.channel,secret=channel.body.secret;
  const payload='{"type":"test"}',timestamp=Date.now(),eventId='evt-1',key=createHash('sha256').update(secret).digest('hex');
  const signature=createHmac('sha256',key).update(timestamp+'.'+eventId+'.'+payload).digest('hex');
  const headers={'X-Event-ID':eventId,'X-Timestamp':String(timestamp),'X-Signature':signature};
  let event=await call('/api/v1/inbound/'+c.id,{method:'POST',token:'',data:payload,headers});assert.equal(event.code,200);
  event=await call('/api/v1/inbound/'+c.id,{method:'POST',token:'',data:payload,headers});assert.equal(event.body.duplicate,true);
  assert.equal((await call('/api/v1/inbound/'+c.id,{method:'POST',token:'',data:'{"type":"tampered"}',headers})).code,401);
  const failedBody=JSON.stringify({simulateFailure:true}),failedId='evt-failure';
  const signed=createHmac('sha256',key).update(timestamp+'.'+failedId+'.'+failedBody).digest('hex');
  const failed=await call('/api/v1/inbound/'+c.id,{method:'POST',token:'',data:failedBody,
   headers:{...headers,'X-Event-ID':failedId,'X-Signature':signed}});
  assert.equal(failed.code,503);
  const receipt=failed.body.receipt;
  assert.equal((await call('/admin/events/'+receipt.id+'/retry',{method:'POST',data:{}})).code,200);
  const entries=(await call('/admin/state')).body.logs.filter(l=>l.trace===receipt.trace);
  assert.deepEqual(entries.map(l=>l.code),[200,503]);
  assert.ok(entries.every(l=>l.id));
  assert.notEqual(entries[0].id,entries[1].id);
  const batch={batchId:'batch1',contract:'v1',mapping:{'用户编号':'id','角色':'role'},records:[{id:'S1',role:'学生端'}]},sync='/admin/campus/'+encodeURIComponent('统一认证')+'/sync';
  assert.equal((await call(sync,{method:'POST',data:batch})).code,200);
  assert.equal((await call(sync,{method:'POST',data:batch})).body.duplicate,true);
  assert.equal((await call(sync,{method:'POST',data:{...batch,records:[]}})).code,409);
  const agentToken=(await call('/admin/tokens',{method:'POST',data:{name:'agent',scopes:['agents:invoke','campus:write'],agentIds:['agent1'],campusKinds:['教务系统'],limit:10,hours:1}})).body.value;
  assert.equal((await call('/api/v1/agents/agent1/chat/completions',{method:'POST',token:agentToken,data:{messages:[{role:'user',content:'问题'}]}})).code,200);
  assert.equal(upstream.options.redirect,'error');assert.equal(JSON.parse(upstream.options.body).model,'test');
  const campusBatch={...batch,mapping:Object.fromEntries(['数据类型','用户编号','组织编号','课程编号','班级编号'].map(f=>[f,f])),records:[{'数据类型':'课程','用户编号':'T1','组织编号':'O1','课程编号':'1','班级编号':'C1'}]};
  assert.equal((await call('/api/v1/campus/'+encodeURIComponent('教务系统')+'/sync',{method:'POST',token:agentToken,data:campusBatch})).code,200);
  assert.equal((await call('/api/v1/campus/'+encodeURIComponent('统一认证')+'/sync',{method:'POST',token:agentToken,data:batch})).code,403);
  const state=await call('/admin/state');assert.equal(state.body.channels[0].key,undefined);assert.equal(state.body.tokens[0].digest,undefined);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})}
});

test('applications bind skill snapshots, filter courses and share quota across keys',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'application-test-')),admin='admin-'+randomUUID(),dataFile=join(dir,'state.json'),sourceFile=join(dir,'source.json'),agentsFile=join(dir,'agents.json');
 writeFileSync(sourceFile,JSON.stringify({organizations:[{id:'O1',name:'第一学院'}],classes:[{id:'c1',orgId:'O1'},{id:'c2',orgId:'O2'}],courses:[{id:1,name:'课程一',classId:'c1'},{id:2,name:'课程二',classId:'c2'}]}));
 writeFileSync(agentsFile,JSON.stringify([{id:'a1',url:'https://example.invalid/chat',model:'example'}]));
 let clock=Date.UTC(2026,11,21),messages;
 const gateway=createGateway({adminToken:admin,dataFile,sourceFile,agentsFile,now:()=>clock,fetchImpl:async(_,opts)=>{
  messages=JSON.parse(opts.body).messages;return Response.json({choices:[{message:{content:'执行结果'}}]});
 }});
 await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>gateway.close(resolve));rmSync(dir,{recursive:true,force:true})});
 async function call(path,data,token=admin){
  const r=await fetch('http://127.0.0.1:'+gateway.address().port+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+token},body:data&&JSON.stringify(data)});
  return {status:r.status,...{data:await r.json()}};
 }
 const path='/admin/applications',run='/api/v1/skills/builtin-analysis/execute';
 const form={name:'教学助手',owner:'教务处',orgId:'O1',limit:2,daily:3,scopes:['skills:execute','courses:read','usage:read'],skills:[{name:'分析',id:'builtin-analysis',instruction:'比较',agentId:'a1'}]};
 assert.equal((await call(path,{...form,orgId:'unknown'})).status,400);
 const longForm={...form,name:'多技能应用',skills:Array.from({length:6},(_,i)=>({
  ...form.skills[0],id:'builtin-long-'+i,instruction:'中'.repeat(4000)
 }))};
 assert.ok(Buffer.byteLength(JSON.stringify(longForm))>65536);
 assert.equal((await call(path,longForm)).status,200);
 const saved=(await call('/admin/state')).data.applications.find(a=>a.name===longForm.name);
 assert.deepEqual(saved.skills,longForm.skills);
 assert.equal((await call(path+'/keys',longForm)).status,413);
 const {id}=(await call(path,form)).data;
 const key=async name=>(await call(path+'/keys',{name,id,days:1})).data;
 const first=await key('first'),second=await key('second');
 assert.ok(first.value&&second.value);
 assert.ok(!readFileSync(dataFile,'utf8').includes(first.value));
 assert.equal((await call('/api/v1/skills/other/execute',{input:'材料'},first.value)).status,403);
 const courses=(await call('/api/v1/courses',null,first.value)).data;
 assert.deepEqual(courses.map(c=>c.id),[1]);
 assert.equal((await call(run,{input:'材料'},second.value)).data.output,'执行结果');
 assert.deepEqual(messages,[{role:'system',content:'比较'},{role:'user',content:'材料'}]);
 assert.equal((await call('/api/v1/usage',null,first.value)).status,429);
 clock+=61000;
 assert.equal((await call('/api/v1/usage',null,second.value)).data.count,3);
 assert.equal((await call(run,{input:'材料'},first.value)).status,429);
 await call('/admin/tokens/'+first.id+'/revoke',{});
 assert.equal((await call(run,{input:'材料'},first.value)).status,401);
 await call(path+'/status',{id,enabled:false});
 assert.equal((await call(run,{input:'材料'},second.value)).status,403);
});
