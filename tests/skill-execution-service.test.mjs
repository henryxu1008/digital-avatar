import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawnSync} from 'node:child_process';
import {createSkillExecutionHandler,dockerArguments} from '../server/skill-execution-service.mjs';

test('container arguments enforce isolation and never include source code',()=>{
 const args=dockerArguments('Python','skill-test','');
 for(const flag of ['--network','none','--read-only','--cap-drop','ALL','--memory','--pids-limit','--pull=never','65534:65534'])assert.ok(args.includes(flag),flag);
 assert.throws(()=>dockerArguments('无头浏览器','skill-test','--privileged'));
 assert.ok(dockerArguments('无头浏览器','skill-test','runner-browser:1').includes('runner-browser:1'));
});
test('trusted Node wrapper fixture accepts JSON and returns a result',()=>{
 const wrapper=dockerArguments('Node.js','skill-test','').at(-1);
 const result=spawnSync(process.execPath,['-e',wrapper],{input:JSON.stringify({script:'return input.x + 1',parameters:{x:2}}),encoding:'utf8',timeout:3000});
 assert.equal(result.status,0);assert.deepEqual(JSON.parse(result.stdout.trim()),{result:3});
});
test('execution API authenticates, scopes receipts, deduplicates and cancels',async()=>{
 const alice='a'.repeat(40),bob='b'.repeat(40),calls=[];
 const handler=createSkillExecutionHandler({tokens:{T001:alice,S001:bob},runner:(input,done)=>{calls.push(input);return ()=>done({status:'已取消',logs:[]})}});
 const server=http.createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port+'/api/learning-execution';
 const req=(path,token,body,key)=>fetch(base+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json','Idempotency-Key':key||'key-1'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 try{
  assert.equal((await req('/snapshot')).status,401);
  const input={backend:'Python',workspace:'临时实例',script:'print(input["x"])',parameters:{x:1}};
  const submitted=await (await req('/tasks',alice,input)).json(),id=submitted.submittedTaskId;assert.ok(id);
  assert.equal((await (await req('/snapshot',bob)).json()).receipts.length,0);
  assert.equal((await (await req('/tasks',alice,input)).json()).submittedTaskId,id);assert.equal(calls.length,1);
  assert.equal((await req('/tasks',alice,{...input,script:'print(2)'})).status,409);
  assert.equal((await req('/tasks/'+id+'/cancel',bob,{})).status,404);
  assert.equal((await req('/tasks',alice,{...input,workspace:'持久工作区'},'key-2')).status,400);
  const cancelled=await (await req('/tasks/'+id+'/cancel',alice,{})).json();assert.equal(cancelled.receipts[0].status,'已取消');
  assert.equal((await req('/tasks',alice,{...input,backend:'无头浏览器'},'key-3')).status,400);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
});
