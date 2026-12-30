import assert from 'node:assert/strict';
import test from 'node:test';
import {SchoolSession,schoolLoginNotice,schoolLoginPath} from '../src/school-session.ts';
import {teachingMode} from '../src/teaching-mode.ts';

const origin='https://school.test';
const account=sessionTag=>({authenticated:true,sessionTag,expiresAt:Math.floor(Date.now()/1000)+3600});
const check=client=>client.check(new AbortController().signal);
const work='/api/teaching/v1/works/1/grades';

test('school mode precedes the demo and login carries only a local teaching route',()=>{
 for(const path of ['/','/login/teacher','/admin','/student/assignments']){
  assert.equal(teachingMode('demo',path,'?teaching=demo',true),'campus');
  assert.equal(teachingMode('remote',path,'?teaching=campus',true),'remote');
 }
 assert.equal(teachingMode('campus','/teaching/courses/1/study','',true),'remote');
 const login=pathname=>new URL(schoolLoginPath({pathname,search:'?course=9&schoolError=denied&code=ignore&state=ignore'}),origin);
 const url=login('/teacher/assignments');
 assert.equal(url.origin,origin);
 assert.equal(url.pathname,'/api/school/login');
 assert.deepEqual([...url.searchParams],[['returnTo','/teacher/assignments?course=9']]);
 assert.match(schoolLoginNotice('?schoolError=denied'),/授权|访问权限/);
 assert.match(schoolLoginNotice('?schoolError=unavailable'),/暂时不可用/);
 assert.equal(schoolLoginNotice('?schoolError=unexpected'),'');
 assert.equal(schoolLoginPath({pathname:'/',search:'?course=private&teaching=demo&view=secret'}),'/api/school/login?returnTo=%2F');
 for(const path of ['//other.test/','https://other.test/','/%2fother.test/'])
  assert.equal(login(path).searchParams.get('returnTo'),'/');
});

test('an unverifiable or expired session never authorizes a teaching request',async()=>{
 for(const result of [{authenticated:false},{...account('old'),expiresAt:1},null,account(''),{},503]){
  let calls=0;
  const client=new SchoolSession(origin,async input=>{
   calls++;
   assert.equal(input,'/api/school/session');
   return result===503?new Response(null,{status:503}):Response.json(result);
  });
  if(result?.authenticated===false||result?.expiresAt===1)assert.equal(await check(client),'anonymous');
  else await assert.rejects(check(client));
  await assert.rejects(client.request(work,{method:'POST'}));
  assert.equal(calls,1);
 }
});

test('a replacement cookie cannot move pending work, AI retries or late responses to a new session',async()=>{
 let identity=account('first');
 const calls=[],pending=Promise.withResolvers();
 const client=new SchoolSession(origin,async(input,options)=>{
  if(input==='/api/school/session')return Response.json(identity);
  calls.push(options);
  return pending.promise;
 });
 assert.equal(await check(client),'active');
 await assert.rejects(client.request('https://elsewhere.test/api/skill-gateway'));
 const first=client.request(work,{method:'POST',headers:{'X-Teaching-Actor':'first-teacher','X-School-Session':'forged'}});
 assert.equal(calls[0].headers.get('X-School-Session'),'first');
 assert.equal(calls[0].headers.get('X-Teaching-Actor'),'first-teacher');
 assert.equal(calls[0].redirect,'error');
 assert.equal(calls[0].credentials,'same-origin');
 identity=account('second');
 assert.equal(await check(client),'changed');
 assert.equal(calls[0].signal.aborted,true);
 pending.resolve(Response.json({graded:true}));
 await assert.rejects(first);
 await assert.rejects(client.request('/api/skill-gateway',{method:'POST'}));
 assert.equal(calls.length,1);
});

test('business permission errors keep the session, a 401 retires the document once',async()=>{
 let status=403,rejected=0;
 const client=new SchoolSession(origin,async url=>url==='/api/school/session'?
  Response.json(account('one')):new Response(null,{status}));
 client.onRejected=()=>rejected++;
 await check(client);
 assert.equal((await client.request(work)).status,403);
 assert.equal(client.active,true);
 assert.equal(rejected,0);
 status=401;
 assert.equal((await client.request(work)).status,401);
 assert.equal(client.active,false);
 assert.equal(rejected,1);
 assert.equal(await check(client),'anonymous');
 await assert.rejects(client.request(work));
});

test('a disconnected school page cancels reads and waits for confirmation of its own session',async()=>{
 let session='one';
 const held=Promise.withResolvers();
 let first;
 const client=new SchoolSession(origin,async(url,options)=>{
  if(url==='/api/school/session')return Response.json(account(session));
  if(!first){first=options.signal;return held.promise}
  return Response.json({ok:true});
 });
 await check(client);
 const late=client.request(work);
 client.suspend();
 assert.ok(first.aborted&&!client.active);
 await assert.rejects(client.request(work));
 assert.equal(await check(client),'active');
 held.resolve(Response.json({old:true}));
 await assert.rejects(late);
 assert.deepEqual(await (await client.request(work)).json(),{ok:true});
 client.suspend();
 session='two';
 assert.equal(await check(client),'changed');
 await assert.rejects(client.request(work));
});

test('identity rechecks retire old authorizations without interrupting an accepted write',async()=>{
 const held=Promise.withResolvers();
 let writing;
 const client=new SchoolSession(origin,async(url,options)=>{
  if(url==='/api/school/session')return Response.json(account('one'));
  writing=options.signal;
  return held.promise;
 });
 await check(client);
 const local=new AbortController();
 const old=client.guardRead(local.signal);
 const save=client.request(work,{method:'POST'});
 client.invalidateReads();
 assert.ok(old.aborted&&client.guardRead(local.signal).aborted);
 assert.ok(!writing.aborted&&client.active);
 await check(client);
 assert.ok(client.guardRead(local.signal).aborted,'wait for the teaching identity too');
 client.confirmReads();
 const resumed=client.guardRead(local.signal);
 assert.ok(!resumed.aborted&&old.aborted);
 held.resolve(Response.json({saved:true}));
 assert.deepEqual(await (await save).json(),{saved:true});
 local.abort();
 assert.ok(resumed.aborted);
 const next=client.guardRead(new AbortController().signal);
 client.suspend();
 assert.ok(next.aborted);
});

test('school change hints are bound to the document and can only request a fresh check',async()=>{
 const client=new SchoolSession(origin,async(url,options)=>{
  if(url==='/api/school/session')return Response.json(account('first'));
  assert.equal(url.href,origin+'/api/school/changes');
  assert.equal(options.headers.get('X-School-Session'),'first');
  assert.equal(options.cache,'no-store');
  return replies.shift();
 });
 const replies=[new Response(null,{status:204}),Response.json({changed:'true'}),
  Response.json({changed:true}),new Response(null,{status:401})];
 const changes=()=>client.changes(new AbortController().signal);
 await check(client);
 assert.equal(await changes(),'heartbeat');
 assert.equal(await changes(),'unavailable');
 assert.equal(await changes(),'changed');
 assert.equal(client.active,true);
 await changes();
 assert.equal(client.active,false);
 await assert.rejects(changes());
});

test('logout retires writes before confirmation and retries only with the original tag',async()=>{
 for(const all of [true,false]){
  const replies=[503,204];
  const client=new SchoolSession(origin,async(url,options)=>{
   if(url==='/api/school/session')return Response.json(account('old'));
   assert.equal(url,all?'/api/school/logout-all':'/api/school/logout');
   assert.equal(options.method,'POST');
   assert.equal(options.headers['X-School-Session'],'old');
   assert.equal(options.body,undefined);
   return new Response(null,{status:replies.shift()});
  });
  await check(client);
  const pending=client.logout(all);
  assert.equal(client.active,false);
  await assert.rejects(pending);
  await assert.rejects(client.request(work));
  assert.equal(await client.logout(all),true);
  assert.equal(client.active,false);
 }
});
