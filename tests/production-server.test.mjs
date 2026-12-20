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
  assert.equal((await fetch(origin+'/api/skill-gateway',{method:'POST',headers:{'content-type':'application/json'},body:'{'})).status,400);
  assert.equal((await fetch(origin+'/api/unknown')).status,404);
 }finally{await new Promise(r=>server.close(r));await rm(dist,{recursive:true,force:true})}
});

test('production refuses non-loopback execution upstreams',()=>{
 assert.throws(()=>createProductionServer({env:{SKILL_EXECUTION_URL:'https://example.edu'}}));
});
