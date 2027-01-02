import {sharedState,sharedReady,closeShared} from './shared-state.mjs';
// A consumer owns no HTTP routes, schedulers for unrelated products, or
// second message broker. The committed task and its lease live in PG.
import {Client,Pool} from 'pg';
import {pathToFileURL} from 'node:url';
import {conversationOptions,parseWebConfig,pilotIdentity,pilotRelease,pilotExpired} from './deployment-config.mjs';
import {pilotRedis,pilotStores,verifyPilotDatabase} from './pilot-isolation.mjs';
import {redisClient,createSkillGateway} from './skill-gateway.mjs';
import {createMarket} from './market.mjs';
import {walletRuntime} from './wallet-transactions.mjs';
import {meteringPool,publicationPolicy} from './conversation-runtime.mjs';
import {conversationService,drainConversations} from './teaching/conversation-tasks.ts';
import {teachingDatabaseReady} from './teaching/db.ts';
import {recoveryTask} from './teaching/recovery-log.ts';

// LISTEN is session-bound. Never lend this connection to a transaction.
// Re-scan after LISTEN commits, and periodically for expired leases, lost
// notifications and recovery while the listener is reconnecting.
function subscribe(connectionString,kick){
 let client,closed=false;
 const reconnect=recoveryTask(async()=>{
  if(closed||client)return;
  const next=new Client({connectionString,application_name:'digital-avatar-wake',
   connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true});
  let ended=false;
  const lost=()=>{
   ended=true;
   if(client===next)client=undefined;
  };
  next.on('error',lost);
  next.once('end',lost);
  next.on('notification',({channel})=>{
   if(!closed&&client===next&&channel==='digital_avatar_conversations')kick();
  });
  try{
   await next.connect();
   await next.query('LISTEN digital_avatar_conversations');
   if(closed||ended){await next.end();return}
   client=next;
   kick();
  }catch(error){await next.end().catch(()=>{});throw error}
 });
 const tick=()=>{
  if(closed)return;
  kick();
  if(!client)void reconnect.drain().catch(()=>console.warn('Conversation notifications unavailable, polling'));
 };
 const timer=setInterval(tick,2000);
 tick();
 return async()=>{
  closed=true;
  clearInterval(timer);
  await reconnect.idle()?.catch(()=>{});
  await client?.end().catch(()=>{});
 };
}

export async function createConversationWorker({env=process.env,fetcher}={}){
 if(sharedState(env))env={...env};
 const {external,concurrency}=conversationOptions(env);
 if(!external)throw Error('Dedicated workers require TEACHING_CONVERSATION_MODE=external');
 const issuer=env.SKILL_SESSION_ISSUER,connectionString=env.TEACHING_DATABASE_URL;
 if(!issuer||!env.SKILL_REDIS_URL||!env.SKILL_REDIS_TOKEN)throw Error('Missing conversation store configuration');
 const pilot=pilotIdentity(env,{service:true}),deployment=pilotRelease(env);
 const onConnect=pilot?client=>verifyPilotDatabase(env,client):undefined;
 const raw=pilot?pilotRedis(env):redisClient(env);
 const pool=new Pool({connectionString,application_name:'digital-avatar-consumer',onConnect,
  max:concurrency+2,connectionTimeoutMillis:5000,statement_timeout:15000});
 pool.on('error',()=>console.error('Conversation database unavailable'));
 const meter=meteringPool(env,onConnect);
 const journal=walletRuntime(env,raw,onConnect);
 const lifetime=new AbortController();
 let gateway,market,service,unsubscribe,closing,checking;
 const allowed=async()=>{
  if(lifetime.signal.aborted||pilotExpired(deployment))return false;
  if(pilot){
   checking??=pilotStores(env,{pool,redis:raw,ready:false}).finally(()=>{checking=undefined});
   await checking;
  }
  return !lifetime.signal.aborted&&!pilotExpired(deployment);
 };
 const close=()=>closing??=(async()=>{
  try{
   await Promise.all([drainConversations(service,lifetime),unsubscribe?.()]);
  }finally{
   lifetime.abort();
   await Promise.allSettled([market?.close(),gateway?.close()]);
   await Promise.all([pool.end(),meter.end(),journal?.close(),closeShared(env)]);
  }
 })();
 try{
  if(!await allowed()||!await teachingDatabaseReady(pool,issuer,false,true)||!await sharedReady(env,pool)||await raw(['PING'])!=='PONG')
   throw Error('Conversation worker storage or release is not ready');
  const policy=publicationPolicy(env),redis=journal.client,teachingPool=async()=>pool;
  gateway=createSkillGateway({env,redis,teachingPool,accountingPool:async()=>meter,fetcher});
  const enabled=env.TEACHING_CONVERSATION_DISPATCH!=='false';
  if(env.MARKET_ENABLED==='true'){
   market=createMarket({env,redis,teachingPool,models:gateway.conversation.models,
    dispatch:enabled,policy,origin:env.PLATFORM_ORIGIN});
  }
  // On restart close the first page of interrupted wallet writes from their
  // original evidence. The per-account lock also protects competing Web sweeps.
  const {pending}=await journal.client.recover();
  if(pending)console.warn('Wallet recovery still pending',pending);
  service=conversationService(pool,{issuer,enabled,concurrency,allowed,gateway:gateway.conversation,
    interactionRealm:sharedState(env)&&env.SCHOOL_OIDC_ISSUER?JSON.stringify([issuer,env.SKILL_SESSION_AUDIENCE]):undefined,
   market:market?.authorize},policy,lifetime.signal);
  unsubscribe=subscribe(connectionString,service.kick);
  return {close,concurrency};
 }catch(error){await close();throw error}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 parseWebConfig(process.env);
 const worker=await createConversationWorker();
 console.log('Conversation worker ready, concurrency '+worker.concurrency);
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{
  void worker.close().catch(()=>{console.error('Conversation shutdown failed');process.exitCode=1});
 });
}
