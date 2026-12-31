// Separate slow regression. Both containers use the same private loopback
// namespace. No published port, application data, provider key or inference.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {GenericContainer,Wait} from 'testcontainers';
import {createExecutionServer} from '../server/skill-execution-service.mjs';
import {secret} from './deployment-fixture.mjs';
import {defaultBodyBytes,executionBodyBytes,routeLimits,teachingLimits} from '../shared/request-limits.mjs';

async function checkProxy(limits){
 const {default:assert}=await import('node:assert/strict');
 const {createServer}=await import('node:http');
 const {once}=await import('node:events');
 const service=createServer(async(req,res)=>{
  let received=0;
  for await(const chunk of req)received+=chunk.length;
  if(req.url.endsWith('?slow'))await new Promise(resolve=>setTimeout(resolve,123000));
  res.end(String(received));
 });
 service.listen(4310,'127.0.0.1');
 await once(service,'listening');
 try{
  const post=(path,bytes)=>fetch('http://127.0.0.1:8080'+path,{
   method:'POST',body:Buffer.alloc(bytes),signal:AbortSignal.timeout(140000)
  });
  for(const [path,limit] of Object.entries(limits)){
   const at=await post(path,limit);
   assert.equal(at.status,200,path);
   assert.equal(await at.text(),String(limit),path);
   const over=await post(path,limit+1);
   assert.equal(over.status,413,path);
   await over.body.cancel();
  }
  console.log('Verified request boundaries for',Object.keys(limits).length,'routes');
  const start=Date.now();
  const slow=await post('/api/skill-gateway?slow',2);
  assert.equal(slow.status,200);
  assert.equal(await slow.text(),'2');
  assert.ok(Date.now()-start>=123000);
  console.log('Slow gateway response delivered in',Date.now()-start,'ms');
 }finally{service.close()}
}

test('Nginx forwards a 123-second non-streaming response and enforces exact body sizes',async t=>{
 const template=await readFile(new URL('../deploy/nginx.conf.example',import.meta.url),'utf8');
 // Only the public TLS listener is replaced for the internal HTTP fixture.
 const conf=template.replace('listen 443 ssl;','listen 127.0.0.1:8080;')
  .replace(/^\s*ssl_certificate(?:_key)? .*;\s*$/gm,'');
 const nginx=await new GenericContainer('nginx:stable-alpine').withNetworkMode('none')
  .withCopyContentToContainer([{content:conf,target:'/etc/nginx/conf.d/default.conf'}])
  .withWaitStrategy(Wait.forLogMessage('start worker process')).start();
 t.after(()=>nginx.stop());
 const client=await new GenericContainer('node:22-bookworm').withNetworkMode('container:'+nginx.getId())
  .withCommand(['node','-e','setInterval(()=>{},60000)']).start();
 t.after(()=>client.stop());
 await t.test('the real Docker daemon reports selected images without pulling missing ones',async()=>{
  for(const [image,expected] of [['node:22-bookworm',200],['missing-'+randomUUID()+':test',503]]){
   const server=createExecutionServer({tokens:{T001:secret},images:{Python:[],'Node.js':[image],JavaScript:[]}});
   server.listen(0,'127.0.0.1');
   await once(server,'listening');
   try{
    const origin='http://127.0.0.1:'+server.address().port;
    assert.equal((await fetch(origin+'/readyz')).status,expected);
    assert.equal((await fetch(origin+'/healthz')).status,200);
   }finally{await new Promise(resolve=>server.close(resolve))}
  }
 });
 const limits={...routeLimits,'/api/payments':defaultBodyBytes,'/api/learning-execution/tasks':executionBodyBytes,
  '/api/teaching/v1/works/1/grades':teachingLimits.work,
  '/api/teaching/v1/resources':teachingLimits.work,
  '/api/teaching/v1/resource-files/5942026a-6910-47f2-8856-387955963306/parts/0':teachingLimits.work,
  '/api/teaching/v1/courses/7/experiments/submissions':teachingLimits.submission};
 const run='await ('+checkProxy.toString()+')('+JSON.stringify(limits)+')';
 const result=await client.exec(['node','--input-type=module','-e',run]);
 assert.equal(result.exitCode,0,result.output);
 t.diagnostic(result.output);
});
