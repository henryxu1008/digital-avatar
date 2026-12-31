// Same server code, same signed requests and roster, same host. Only the
// PG client boundary inside this disposable fixture can inject latency.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {Agent,createServer,get} from 'node:http';
import {createHistogram,monitorEventLoopDelay} from 'node:perf_hooks';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import test from 'node:test';
import {teachingWebPoolMax} from '../server/deployment-config.mjs';
import {authenticate} from '../server/skill-gateway.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestClient} from './teaching-test-client.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {releaseDirectory} from './p6-release.mjs';
import {enroll} from './p6-load-campus.mjs';

const pinned='80bc44e81e076fa0a1287bf8945da63d2084ac9a';
const epoch=process.hrtime.bigint;
const ms=ns=>Math.round(Number(ns)/10000)/100;
const p95=h=>h.count?ms(h.percentile(95)):null;
function trace(pool){
 const connect=pool.connect.bind(pool);
 const checkedOut=new WeakMap();
 let round,lag;
 pool.on('connect',c=>{
  const query=c.query.bind(c);
  c.query=(...args)=>{
   if(!round)return query(...args);
   round.commands++;
   if(!lag)return query(...args);
   if(typeof args.at(-1)==='function'){
    setTimeout(()=>query(...args),lag);
    return;
   }
   return wait(lag).then(()=>query(...args));
  };
 });
 pool.on('acquire',c=>checkedOut.set(c,epoch()));
 pool.on('release',(_,c)=>{
  if(round&&checkedOut.has(c))round.hold.record(epoch()-checkedOut.get(c));
 });
 pool.connect=callback=>{
  if(!round)return connect(callback);
  const start=epoch(),current=round;
  const observe=err=>{
   current.acquire.record(epoch()-start);
   if(err?.message==='timeout exceeded when trying to connect')current.timeouts++;
   else if(err)current.other++;
  };
  const job=callback?connect((err,...args)=>{observe(err);callback(err,...args)}):
   connect().then(c=>{observe();return c},err=>{observe(err);throw err});
  current.waiting=Math.max(current.waiting,pool.waitingCount);
  return job;
 };
 return {
  start(delay){
   lag=delay;
   round={commands:0,waiting:0,timeouts:0,other:0,acquire:createHistogram(),hold:createHistogram()};
  },
  finish(){
   const {commands,waiting,timeouts,other,acquire,hold}=round;
   round=undefined;
   return {commands,waiting,timeouts,other,acquireP95:p95(acquire),holdP95:p95(hold)};
  }
 };
}

test('P6 pool profile at 500 identities, with and without injected per-command delay',async t=>{
 const baseline=process.argv.includes('--baseline');
 const file=baseline?pathToFileURL(join(await releaseDirectory(t,pinned),'server/teaching/http.ts')):
  new URL('../server/teaching/http.ts',import.meta.url);
 const {teachingHttp}=await import(file.href);
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot();
 const ids=await replaceRoster(pool,roster);
 await enroll(pool,roster);
 const origin='https://profile.invalid';
 const env={SKILL_SESSION_ISSUER:roster.iss,SKILL_SESSION_AUDIENCE:'profile',SKILL_SESSION_SECRET:randomUUID()};
 const [courseId,otherCourseId]=roster.courses.map(c=>ids.get(c.externalId));
 const {authorization}=teachingTestClient({courseId,otherCourseId,origin,env});
 const tuned=process.argv.includes('--tuned');
 assert.ok(!(tuned&&baseline),'Use the original pool for the baseline');
 const max=teachingWebPoolMax(tuned?{TEACHING_WEB_POOL_MAX:'16'}:{});
 const service=teachingHttp(connectionString,origin,req=>authenticate(req,env),undefined,undefined,undefined,undefined,max);
 const db=service.accountingPool(),stats=trace(db);
 const web=createServer(service.handle);
 const agents=new Map();
 web.keepAliveTimeout=30000;
 try{
  web.listen({port:0,host:'127.0.0.1',backlog:1024});
  await once(web,'listening');
  const request=async id=>{
   if(!agents.has(id))agents.set(id,new Agent({keepAlive:true,maxSockets:1}));
   const agent=agents.get(id);
   const res=await new Promise((resolve,reject)=>get({hostname:'127.0.0.1',port:web.address().port,agent,
    headers:{origin,authorization:authorization(id)},path:'/api/teaching/v1/me',signal:AbortSignal.timeout(30000)},
    resolve).once('error',reject));
   const chunks=[];
   for await(const bytes of res)chunks.push(bytes);
   return {status:res.statusCode,data:JSON.parse(Buffer.concat(chunks))};
  };
  const students=roster.accounts.filter(a=>a.role==='学生端').slice(0,500);
  assert.equal(students.length,500);
  for(let i=0;i<500;i+=50)await Promise.all(students.slice(i,i+50).map(async s=>assert.equal((await request(s.id)).status,200)));
  console.log('P6 profile warmed',agents.size);
  for(const delay of [0,0,0,18]){
   const loop=monitorEventLoopDelay({resolution:10}),latency=createHistogram();
   loop.enable();await wait(15);
   stats.start(delay);
   let failed=0;
   try{
    await Promise.all(students.map(async({id})=>{
     const started=epoch();
     const {status,data}=await request(id);
     latency.record(epoch()-started);
     if(status===503){failed++;return}
     assert.equal(status,200);
     assert.equal(data.userId,id);assert.equal(data.courses.length,1);
    }));
   }finally{loop.disable()}
   const sample={baseline,max,delay,requests:latency.count,failed,p95:p95(latency),
    loopMax:ms(loop.max),...stats.finish()};
   console.log('P6_POOL '+JSON.stringify(sample));
   assert.equal(sample.other,0);
   assert.equal(failed,sample.timeouts);
   if(baseline&&delay)assert.ok(sample.timeouts>0);
   if(!baseline){
    assert.equal(sample.commands,500);
    assert.equal(failed,0);
    if(tuned)assert.ok(sample.p95<=1500,'Tuned 500-user pool exceeded 1500 ms');
   }
  }
 }finally{
  for(const agent of agents.values())agent.destroy();
  web.close();web.closeAllConnections();
  await service.close();
 }
});
