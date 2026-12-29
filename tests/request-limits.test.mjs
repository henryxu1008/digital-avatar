import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import test from 'node:test';
import {withProxyLimits} from '../deploy/nginx-limits.mjs';
import {createProductionServer} from '../server/production.mjs';
import {createTeachingApp} from '../server/teaching/api.ts';
import {requestBody,requestBytes,teachingBase} from '../shared/request-limits.mjs';
import {request,TeachingError} from '../src/remote-teaching/client.ts';
import {secret,web} from './deployment-fixture.mjs';

test('the Nginx template stays in sync with the shared route limits and the gateway deadline',async()=>{
 const template=await readFile(new URL('../deploy/nginx.conf.example',import.meta.url),'utf8');
 assert.equal(withProxyLimits(template),template,'run npm run sync:nginx');
});

test('teaching clients and Hono agree on the three separate JSON limits, including URL queries',async()=>{
 const actor={iss:'school',sub:'T1',role:'教师端',courseIds:[1]};
 const app=createTeachingApp({},()=>actor,'https://school.test');
 const headers={'Content-Type':'application/json',Origin:'https://school.test',
  'X-Teaching-Actor':encodeURIComponent(JSON.stringify([actor.iss,actor.sub,actor.role]))};
 for(const [path,mib] of [['/works/1/grades',4],['/assignment-batches',12],
  ['/courses/1/experiments/submissions',30],['/unknown/experiments/submissions',4]]){
  const url=teachingBase+path+'?version=1';
  const size=mib*1024*1024;
  assert.equal(requestBytes(url),size);
  // Stop at the body limit before any handler can access a database.
  const response=await app.request(url,{method:'POST',headers:{...headers,'Content-Length':String(size+1)},body:'{}'});
  assert.equal(response.status,413,path);
 }
 const path='/works/1/grades';
 const bytes=requestBytes(teachingBase+path);
 const text='作业'+'a'.repeat(bytes-8);
 assert.equal(Buffer.byteLength(requestBody(teachingBase+path,text)),bytes);
 await assert.rejects(request(path,{},undefined,undefined,{id:'sample',command:{body:text+'a'}}),
  error=>error instanceof TeachingError&&error.status===413);
});

test('fixed length and streamed bodies return 413 instead of JSON errors or dropped connections',async t=>{
 const server=createProductionServer({env:{...web,TEACHING_DATABASE_URL:undefined,SKILL_EXECUTION_URL:undefined,
  SERVICE_SHARING_DB:':memory:',SERVICE_SHARING_ENCRYPTION_KEY:secret}});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 for(const path of ['/api/account-credits','/api/service-sharing','/api/learning-source-registry','/api/avatar-voice']){
  const size=requestBytes(path);
  const post=n=>fetch(base+path,{method:'POST',body:Buffer.alloc(n,32)});
  assert.equal((await post(size)).status,400,path);
  assert.equal((await post(size+1)).status,413,path);
 }
 assert.equal(requestBytes('/api/verification'),1024);
 const oversized=await fetch(base+'/api/verification',{method:'POST',body:'测'.repeat(342)});
 assert.equal(oversized.status,413);
 const path='/api/account-credits';
 const req=httpRequest(base+path,{method:'POST'});
 const response=once(req,'response');
 req.write(Buffer.alloc(requestBytes(path)));
 req.end('x');
 const [result]=await response;
 result.resume();
 assert.equal(result.statusCode,413);
});
