import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProductionServer} from '../server/production.mjs';

test('production serves assets and fails closed for unconfigured APIs',async()=>{
 const dist=await mkdtemp(join(tmpdir(),'avatar-production-'));
 await writeFile(join(dist,'index.html'),'<h1>平台</h1>');
 const server=createProductionServer({dist,env:{PLATFORM_ORIGIN:'https://platform.example.edu'}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 try{
  assert.equal(await (await fetch(origin)).text(),'<h1>平台</h1>');
  assert.equal((await fetch(origin+'/missing.js')).status,404);
  assert.equal((await fetch(origin+'/api/learning-execution/snapshot')).status,503);
  assert.equal((await fetch(origin+'/api/skill-gateway')).status,401);
  assert.equal((await fetch(origin+'/api/teaching/v1/me')).status,503);
  assert.equal((await fetch(origin+'/api/skill-gateway',{method:'POST',headers:{'content-type':'application/json'},body:'{'})).status,400);
  assert.equal((await fetch(origin+'/api/unknown')).status,404);
 }finally{await new Promise(r=>server.close(r));await rm(dist,{recursive:true,force:true})}
});

test('only teaching review accepts a large UTF-8 gateway envelope',async()=>{
 const server=createProductionServer({env:{PLATFORM_ORIGIN:'https://platform.example.edu'},
  gateway:async req=>({status:200,headers:{},body:{question:JSON.parse(req.body.input).question}})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/api/skill-gateway';
 const question='作'.repeat(11999)+'尾';
 const post=(mode,action='course-ai-teaching',text=question)=>{
  const input=JSON.stringify({mode,question:text,sources:Array.from({length:8},(_,i)=>({id:'D'+(i+1),text:'"'.repeat(700),material:'资'.repeat(180),section:'章'.repeat(150)}))});
  const body=JSON.stringify({action,input});
  assert.ok(Buffer.byteLength(body)>65536);
  return fetch(url,{method:'POST',headers:{'content-type':'application/json'},body});
 };
 try{
  const result=await post('批阅');assert.equal(result.status,200);
  assert.equal((await result.json()).question,question);
  assert.equal((await post('答疑')).status,413);
  assert.equal((await post('批阅','course-ai-chat')).status,413);
  assert.equal((await post('批阅','course-ai-teaching','作'.repeat(100000))).status,413);
 }finally{await new Promise(r=>server.close(r))}
});

test('production refuses non-loopback execution upstreams',()=>{
 assert.throws(()=>createProductionServer({env:{SKILL_EXECUTION_URL:'https://example.edu'}}));
});
