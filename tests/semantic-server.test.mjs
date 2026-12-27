import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProductionServer} from '../server/production.mjs';
import {writePagesEntries} from '../deploy/pages-entrypoints.mjs';
import {pagePaths,roleSlug} from '../src/semantic-paths.ts';

const fixed=[...pagePaths,'/teaching','/login','/visitor','/visitor/works','/visitor/chats','/visitor/records','/visitor/account'];
for(const role of Object.values(roleSlug))fixed.push('/'+role,'/login/'+role);
const shell='<script type="module" src="/digital-avatar/assets/index.js"></script>';

async function documentFixture(t){
 const dist=await mkdtemp(join(tmpdir(),'avatar-entry-'));
 t.after(()=>rm(dist,{recursive:true,force:true}));
 await writeFile(join(dist,'index.html'),shell);
 return dist;
}

test('deep links load the entry document, without hiding asset and API errors',async t=>{
 const dist=await documentFixture(t);
 const server=createProductionServer({dist,env:{}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 for(const path of ['/', '/index.html#/login/学生端',...fixed,'/student/studio/?teaching=remote',
  '/avatar/T001/18','/service/service%3At.lee%3A7','/teaching/courses/72','/teaching/courses/42/quiz-history/']){
  const res=await fetch(origin+path,{redirect:'manual'});
  assert.equal(res.status,200,path);
  assert.equal(res.headers.get('cache-control'),'no-cache');
  assert.match(res.headers.get('content-type'),/^text\/html/);
  assert.equal(await res.text(),shell);
 }
 const head=await fetch(origin+'/student/studio',{method:'HEAD'});
 assert.equal(head.status,200);
 assert.equal(await head.text(),'');
 for(const path of ['/missing','/api/missing','/assets/unknown','/student/asset.js','/teacher/assets/chunk.js',
  '/login/wrong','/visitor/not-found','/avatar/T001/missing','/service/file.css','/teaching/courses/12/asset.svg']){
  const res=await fetch(origin+path,{headers:{Accept:'text/html'}});
  assert.equal(res.status,404,path);
  assert.match(res.headers.get('content-type'),/^application\/json/);
  await res.arrayBuffer();
 }
 const post=await fetch(origin+'/admin/users',{method:'POST'});
 assert.equal(post.status,405);
 await post.arrayBuffer();
});

test('Pages emits each fixed route and the shared-link fallback with the same deployed asset paths',async t=>{
 const dist=await documentFixture(t);
 await writePagesEntries(dist);
 for(const path of fixed)assert.equal(await readFile(join(dist,path,'index.html'),'utf8'),shell,path);
 assert.equal(await readFile(join(dist,'404.html'),'utf8'),shell);
});
