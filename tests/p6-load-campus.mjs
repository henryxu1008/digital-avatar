import assert from 'node:assert/strict';
import {Agent,get} from 'node:http';
import {createHistogram} from 'node:perf_hooks';
import {setTimeout as wait} from 'node:timers/promises';
import {replaceRoster} from '../server/teaching/roster.ts';
import {exerciseClass} from './p6-load-experiments.mjs';
import {measure} from './pilot-capacity-run.mjs';

export function measurements(signal){
 const report={target:{p95Ms:null},observed:{rounds:0,measuredMs:0,requests:0,errors:0,
  inconsistencies:0,p95Breaches:0}};
 const samples=[];
 async function timed(stage,operation,concurrency,rows,run){
  const sample=await measure(stage,operation,concurrency,rows,run,report,signal);
  samples.push(sample);
  report.observed.rounds++;
  return sample;
 }
 return {timed,samples};
}

export async function enroll(pool,roster){
 roster.revision++;
 while(roster.accounts.length<5000){
  const id='C'+String(roster.accounts.length).padStart(4,'0');
  roster.accounts.push({id,name:'容量学生 '+id,enabled:true,role:'学生端'});
  roster.classes[1].studentIds.push(id);
 }
 await replaceRoster(pool,roster);
 const {rows:[{n}]}=await pool.query('SELECT count(*)::int AS n FROM teaching.accounts WHERE iss=$1 AND enabled',[roster.iss]);
 assert.equal(n,5000);
}

// Extra pressure wave, excluded from all normal HTTP percentiles. Hold the
// first reads on the disposable DB long enough to observe the entire cohort
// in the real server, then measure from the rollback request to each reply.
async function heldWave(pool,web,agents,read){
 await web.reply('reset');
 const lock=await pool.connect();
 let peak=0,start,released,results,timer;
 try{
  await lock.query('BEGIN');
  await lock.query("SET LOCAL lock_timeout='2s'");
  await lock.query('LOCK TABLE teaching.accounts IN ACCESS EXCLUSIVE MODE');
  start=process.hrtime.bigint();
  const bound=new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('Missing 500 in-flight requests before lock deadline')),3500);
  });
  results=Promise.allSettled(agents.map(async session=>{await read(session);return process.hrtime.bigint()}));
  do{
   ({peak}=await Promise.race([web.reply('peak'),bound]));
   if(peak<agents.length)await wait(5);
  }while(peak<agents.length);
 }finally{
  clearTimeout(timer);
  released=process.hrtime.bigint();
  try{await lock.query('ROLLBACK')}finally{lock.release()}
 }
 const elapsed=Number(process.hrtime.bigint()-start)/1e6;
 assert.ok(elapsed<4000,'Pressure wave lock exceeded 4s');
 assert.equal(peak,500);
 const latency=createHistogram();
 for(const result of await results){
  if(result.status==='rejected')throw result.reason;
  latency.record(result.value-released);
 }
 assert.equal(latency.count,500);
 return {peakInFlight:peak,responses:latency.count,holdMs:elapsed,releaseP95Ms:latency.percentile(95)/1e6};
}

// One keep-alive TCP connection per signed-in identity. Check socket liveness
// simultaneously between rounds, with the production server's idle timeout.
export function studentConnections(web,env,accounts,onReplacement=()=>assert.fail('an authenticated connection was replaced')){
 const users=accounts.filter(account=>account.role==='学生端').slice(0,500);
 assert.equal(new Set(users.map(x=>x.id)).size,500);
 const agents=users.map(({id,role})=>({
  agent:new Agent({keepAlive:true,maxSockets:1}),id,headers:{origin:env.PLATFORM_ORIGIN,
   authorization:web.client.authorization(id),
   'x-teaching-actor':encodeURIComponent(JSON.stringify([env.SKILL_SESSION_ISSUER,id,role]))}
 }));
 async function read(session){
  const {headers,agent,id}=session;
  const response=await new Promise((resolve,reject)=>{
   get({hostname:'127.0.0.1',port:web.port,path:'/api/teaching/v1/me',headers,agent,signal:AbortSignal.timeout(30000)},
    resolve).once('error',reject);
  });
  assert.equal(response.statusCode,200);
  if(session.socket&&response.socket!==session.socket)onReplacement();
  session.socket=response.socket;
  const chunks=[];
  for await(const chunk of response)chunks.push(chunk);
  const me=JSON.parse(Buffer.concat(chunks));
  assert.equal(me.userId,id);
  assert.equal(me.courses.length,1);
 }
 return {agents,read,close(){for(const session of agents)session.agent.destroy()}};
}

export async function online(web,env,accounts,timed,http,pressurePool){
 const {agents,read,close}=studentConnections(web,env,accounts);
 try{
  await web.reply('reset');
  const start=performance.now();
  for(let round=1;round<=3;round++){
   await timed('single-web','online-'+round,500,agents,async session=>{
    const started=process.hrtime.bigint();
    let status;
    try{await read(session);status=200}
    finally{http.recordOnline(round,process.hrtime.bigint()-started,status)}
   });
   assert.equal(new Set(agents.map(s=>s.socket)).size,500);
   assert.ok(agents.every(s=>!s.socket.destroyed));
  }
  const {peak}=await web.reply('peak');
  const stats={accounts:500,rounds:3,peakInFlight:peak,elapsedMs:Math.round(performance.now()-start)};
  if(pressurePool)stats.heldWave=await heldWave(pressurePool,web,agents,read);
  return stats;
 }finally{close()}
}

export async function campus(pool,{courseId,env,http},nodes,timed){
 const [a]=nodes;
 let index=0,wave=0;
 const request=(...args)=>nodes[index++%nodes.length].request(...args);
 const roster=await exerciseClass({pool,courseId,request},async(kind,sends)=>{
  const receipts=new Map();
  await timed('class',++wave+'-'+kind,70,sends,async send=>{receipts.set(send,await send())});
  return sends.map(send=>receipts.get(send));
 });
 await enroll(pool,roster);
 const sessions=await online(a,env,roster.accounts,timed,http,env.TEACHING_CONVERSATION_MODE==='external'?pool:undefined);
 const counts=[0,0];
 await timed('dual-web','registered',50,roster.accounts.map((account,i)=>({...account,web:i%2})),async({id,role,web})=>{
  const {status,data}=await nodes[web].request(id,'/me',{signal:AbortSignal.timeout(30000)});
  assert.equal(status,200,id);
  assert.equal(data.userId,id);
  assert.equal(data.role,role);
  assert.equal(data.school,roster.iss);
  counts[web]++;
 });
 assert.deepEqual(counts,[2500,2500]);
 return {roster,stats:{classSize:70,experimentWrites:280,online:sessions,registeredByNode:counts}};
}
