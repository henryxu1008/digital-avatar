import {randomUUID} from 'node:crypto';
import {cpus,freemem,totalmem} from 'node:os';
import {statfs} from 'node:fs/promises';
import {authenticate,redisClient} from './skill-gateway.mjs';

const routes=new Map([
 ['/api/skill-gateway','技能网关'],['/api/grsai','模型代理'],['/api/verification','验证码服务']
]);

const minute=60000;
export async function pingRedis(env,redis,signal){
 const db=redis??redisClient(env,(url,options)=>fetch(url,{...options,redirect:'error',signal:signal??options.signal}));
 return await db(['PING'])==='PONG';
}
const checks=new Map([['gateway','独立开放平台网关'],['redis','Redis'],['database','数据库'],['storage','文件存储']]);
function cpu(){
 let total=0,idle=0;
 for(const {times} of cpus()){idle+=times.idle;total+=Object.values(times).reduce((n,t)=>n+t,0)}
 return {idle,total};
}
const percent=(used,total)=>total>0?Math.max(0,Math.min(100,Math.round(100*used/total))):null;

// One collector per running web process. Never retain URLs, identities, payloads or headers.
export function createOperations(env,clock=Date.now){
 const health={gateway:env.OPS_GATEWAY_ORIGIN,database:env.OPS_DATABASE_HEALTH_URL,storage:env.OPS_STORAGE_HEALTH_URL};
 const configured={redis:!!(env.SKILL_REDIS_URL&&env.SKILL_REDIS_TOKEN),gateway:!!health.gateway,database:!!health.database,storage:!!health.storage};
 const started=clock(),events=[],groups=new Map(),samples=[],services=new Map();
 let previous=cpu(),reading;
 function prune(time){
  const oldest=time-7*24*60*minute;
  for(const key of groups.keys()){if(key>=oldest)break;groups.delete(key)}
  while(samples.length&&samples[0].time<oldest)samples.shift();
 }
 async function sample(){
  const time=clock();
  prune(time);
  if(samples.length&&time-samples.at(-1).time<minute)return;
  const current=cpu(),diff=current.total-previous.total;
  const point={time,cpu:percent(diff-(current.idle-previous.idle),diff),memory:percent(totalmem()-freemem(),totalmem()),disk:null};
  previous=current;
  try{
   const fs=await statfs(process.cwd());
   point.disk=percent(fs.blocks-fs.bfree,fs.blocks);
  }catch{/* Unsupported storage remains unknown. */}
  samples.push(point);
 }
 function collect(){
  if(!reading)reading=sample().finally(()=>{reading=null});
  return reading;
 }
 function observe(path,res){
  let name=routes.get(path)||(path.startsWith('/api/learning-execution/')?'技能执行服务':null);
  if(!name)return;
  const id=randomUUID(),start=performance.now();
  let model=path==='/api/grsai',done=false;
  res.setHeader('X-Request-Id',id);
  function finish(){
   if(done)return;
   done=true;
   const time=clock(),code=res.writableFinished?res.statusCode:499;
   const ms=Math.round(performance.now()-start);
   const event={id,time,code,ms,name,model};
   events.unshift(event);
   if(events.length>500)events.pop();
   const key=Math.floor(time/minute)*minute;
   const bucket=groups.get(key)||{time:key,count:0,models:0,errors:0,duration:0};
   bucket.count++;bucket.duration+=ms;
   if(model)bucket.models++;
   if(code>=400)bucket.errors++;
   groups.set(key,bucket);
   prune(time);
   const list=services.get(name)||[];
   list.unshift(event);list.length=Math.min(100,list.length);
   services.set(name,list);
  }
  res.once('finish',finish);res.once('close',finish);
  return provider=>{model=true;name=provider?'模型 · '+provider:'技能助手模型'};
 }
 async function handle(req,res,json){
  const reply=(status,data)=>json(res,status,data);
  if(req.method!=='GET')return reply(405,{error:'仅支持 GET'});
  if(req.headers.origin&&(!env.PLATFORM_ORIGIN||req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin))return reply(403,{error:'请求来源无效'});
  const actor=authenticate(req,env);
  if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||!actor.permissions.includes('ops:read')||actor.sub!==req.headers['x-ops-owner'])
   return reply(403,{error:'需要当前账号的 ops:read 权限'});
  const probe=req.headers['x-ops-check'];
  if(checks.has(probe)){
   const before=performance.now();
   const finish=(status,data)=>{
    const event={id:randomUUID(),time:clock(),code:status,ms:Math.round(performance.now()-before),name:checks.get(probe),model:false,probe};
    events.unshift(event);
    if(events.length>500)events.pop();
    res.setHeader('X-Request-Id',event.id);
    return reply(status,{...data,ms:event.ms});
   };
   if(probe!=='redis'){
    if(!health[probe])return reply(503,{error:checks.get(probe)+'未配置'});
    try{
     const target=new URL(health[probe]);
     const loopback=['127.0.0.1','[::1]','localhost'].includes(target.hostname);
     if(target.username||target.password||target.search||target.hash||
       !(target.protocol==='https:'||target.protocol==='http:'&&loopback))throw Error();
     if(probe==='gateway'){
      if(target.pathname!=='/')throw Error();
      target.pathname='/health';
     }
     const response=await fetch(target,{redirect:'error',signal:AbortSignal.timeout(5000)});
     if(!response.ok||(await response.json()).status!=='ok')throw Error();
     return finish(200,{});
    }catch{return finish(503,{error:checks.get(probe)+'检查失败'})}
   }
   if(!env.SKILL_REDIS_URL||!env.SKILL_REDIS_TOKEN)return reply(503,{error:'Redis 未配置'});
   try{
    if(!await pingRedis(env))throw Error();
    return finish(200,{});
   }catch{return finish(503,{error:'Redis 检查失败'})}
  }
  await collect();
  const time=clock();
  const rows=[...new Set([...routes.values(),'技能执行服务',...services.keys()])].map(name=>{
   const recent=(services.get(name)||[]).filter(e=>time-e.time<15*minute);
   return {name,last:recent[0]||null,total:recent.length,failures:recent.filter(e=>e.code>=500).length};
  });
  return reply(200,{started,time,events,rows,buckets:[...groups.values()],samples,configured});
 }
 return {handle,observe,collect};
}
