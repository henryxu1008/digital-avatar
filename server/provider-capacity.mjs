import {createHash,randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {setTimeout as sleep} from 'node:timers/promises';

const fail=(status,message)=>Object.assign(Error(message),{status});
const hash=s=>createHash('sha256').update(s).digest('hex');
const context=new AsyncLocalStorage();
const settingsKey=issuer=>'skill:provider-concurrency:v1:'+hash(issuer).slice(0,24);
const slotKey=(issuer,endpoint)=>'skill:provider-slots:'+hash(JSON.stringify([issuer,new URL(endpoint).origin]));
const MAX_MS=30*60_000;
function settings(env){
 const maxConcurrency=Number(env.SKILL_PROVIDER_MAX_CONCURRENCY??40),queueTimeoutMs=Number(env.SKILL_PROVIDER_QUEUE_TIMEOUT_MS??120000);
 if(!valid(maxConcurrency,queueTimeoutMs))throw fail(503,'模型并发配置无效。');
 return {maxConcurrency,queueTimeoutMs};
}
function valid(limit,queue){
 return Number.isInteger(limit)&&limit>=1&&limit<=500&&Number.isInteger(queue)&&queue>=1000&&queue<=120000;
}
export const saveCapacityScript=`-- skill-provider-concurrency-save
local raw=redis.call('GET',KEYS[1])
local old=raw and cjson.decode(raw) or {}
if (old.revision or 0)~=tonumber(ARGV[1]) then return 0 end
redis.call('SET',KEYS[1],ARGV[2]);return 1`;
export const acquireCapacityScript=`-- skill-provider-slot-acquire-v2
local raw=redis.call('GET',KEYS[2])
local cfg=raw and cjson.decode(raw) or {}
local limit=tonumber(cfg.maxConcurrency or ARGV[1]); local queue=tonumber(cfg.queueTimeoutMs or ARGV[2])
if not limit or limit~=math.floor(limit) or limit<1 or limit>500 or not queue or queue~=math.floor(queue) or queue<1000 or queue>120000 then return {-1,0} end
local tm=redis.call('TIME'); local now=tonumber(tm[1])*1000+math.floor(tonumber(tm[2])/1000)
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now)
if tonumber(ARGV[5])>=queue or redis.call('ZCARD',KEYS[1])>=limit then return {0,queue} end
local ttl=tonumber(ARGV[3]);redis.call('ZADD',KEYS[1],now+ttl,ARGV[4])
if redis.call('PTTL',KEYS[1])<ttl then redis.call('PEXPIRE',KEYS[1],ttl) end
return {1,queue}`;
export const releaseCapacityScript=`-- skill-provider-slot-release-v2
return redis.call('ZREM',KEYS[1],ARGV[1])`;

export async function providerConcurrencyAction(b,actor,env,db){
 if(actor.role!=='管理端'||!actor.permissions?.includes('models:manage'))throw fail(403,'需要模型管理权限。');
 const key=settingsKey(actor.iss),fallback=settings(env);
 if(b.operation==='read'){
  const raw=await db(['GET',key]),saved=raw?JSON.parse(raw):null;
  if(saved&&!valid(saved.maxConcurrency,saved.queueTimeoutMs))throw fail(503,'已保存的模型并发配置无效。');
  return {settings:{...fallback,...saved,revision:saved?.revision??0,source:saved?'管理端设置':'平台默认值'}};
 }
 if(b.operation!=='save'||!Number.isSafeInteger(b.revision)||b.revision<0||!valid(b.maxConcurrency,b.queueTimeoutMs))throw fail(400,'并发数需为 1–500，排队时长需为 1–120 秒。');
 const next={maxConcurrency:b.maxConcurrency,queueTimeoutMs:b.queueTimeoutMs,revision:b.revision+1,updatedAt:Date.now()};
 if(Number(await db(['EVAL',saveCapacityScript,1,key,b.revision,JSON.stringify(next)]))!==1)throw fail(409,'并发配置已更新，请刷新。');
 return {settings:{...next,source:'管理端设置'}};
}

// Track only published route/credential reads, never wallet data or prompts.
// Redis is the authority, including when injected by the production worker.
const authoritative=/^(?:course-ai:config:\d+$|skill:config$|platform-models:v1:|platform-services:v1:|provider:v1:|platform-bailian-media:v1:)/;
export function withCapacityContext({actor,db,env,deadline},run){
 const evidence=new Map();
 const observed=async(command,...rest)=>{
  const value=await db(command,...rest);
  if(command[0]==='GET'||command[0]==='MGET'){
   const values=command[0]==='GET'?[value]:value;
   for(let i=1;i<command.length;i++)if(authoritative.test(command[i])&&!evidence.has(command[i]))evidence.set(command[i],values[i-1]??null);
  }
  return value;
 };
 const recheck=async()=>{
  if(actor.exp!==undefined&&actor.exp<=Date.now()/1000)throw fail(401,'登录已到期，请重新登录。');
  if(!evidence.size)return;
  const keys=[...evidence.keys()];
  const current=await db(['MGET',...keys]);
   if(!Array.isArray(current)||current.length!==keys.length)throw fail(503,'无法核对模型授权。');
  if(keys.some((k,i)=>(current[i]??null)!==evidence.get(k)))throw fail(409,'模型授权或配置已更新，请重新核对。');
 };
 return context.run({db,env,issuer:actor.iss,deadline,recheck},()=>run(observed));
}
// An authenticated stop on a peer is a Redis marker, not a local AbortSignal.
export function bindCapacityCancellation(check){
 const ctx=context.getStore();if(ctx)ctx.cancelled=check;
}
export async function releaseProviderSlot(db,slot){
 if(slot)await db(['EVAL',releaseCapacityScript,1,slot.key,slot.token]).catch(()=>{});
}
// Capacity and work share an absolute deadline. A process lost in flight
// cannot strand capacity; the unique owner cannot release another lease.
export async function withProviderSlot(endpoint,signal,work,{timeoutMs=90000,retainMs=0}={}){
 const ctx=context.getStore();
 if(!ctx)throw fail(503,'模型调用缺少并发授权上下文。');
 const {db,env,issuer,recheck}=ctx,defaults=settings(env);
 const start=performance.now(),deadline=Math.min(ctx.deadline??Infinity,Date.now()+timeoutMs),ttl=Math.min(MAX_MS,Math.max(1,Math.ceil(deadline-Date.now()))+Math.min(MAX_MS,Math.max(0,retainMs))+15000);
 const key=slotKey(issuer,endpoint),token=randomUUID(),lease={key,token};
 const left=()=>Math.floor(deadline-Date.now()),expired=()=>fail(429,'模型请求等待超时，请稍后再试。');
 const check=()=>{signal?.throwIfAborted();if(left()<=0)throw expired()};
 let acquired=false,retained=false;
 try{
  for(;;){
   check();await ctx.cancelled?.();check();
   const elapsed=Math.floor(performance.now()-start);
   const r=await db(['EVAL',acquireCapacityScript,2,key,settingsKey(issuer),defaults.maxConcurrency,defaults.queueTimeoutMs,ttl,token,elapsed],Math.min(10000,Math.max(1,left())));
   if(!Array.isArray(r)||r.length!==2||![0,1].includes(Number(r[0]))||!Number.isFinite(Number(r[1])))throw fail(503,'模型并发服务暂不可用。');
   if(Number(r[0])===1){acquired=true;break}
   const wait=Math.min(Number(r[1])-(performance.now()-start),left());
   if(wait<=0)throw expired();
   try{await sleep(Math.max(1,Math.min(wait,120+Math.random()*90)),undefined,{signal})}
   catch(e){signal?.throwIfAborted();throw e}
  }
  check();await recheck();await ctx.cancelled?.();check();
  const timer=AbortSignal.timeout(Math.max(1,left())),combined=signal?AbortSignal.any([signal,timer]):timer;
  const result=await work(combined,lease);
  // Media jobs retain their original bounded owner after the job ID is
  // durably saved; polling never allocates or extends an execution slot.
  if(retainMs&&result?.retainProviderSlot)retained=true;
  combined.throwIfAborted();await recheck();
  return result;
 }finally{if(acquired&&!retained)await releaseProviderSlot(db,lease)}
}
