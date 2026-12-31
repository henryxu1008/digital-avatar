import {getRequestListener} from '@hono/node-server';
import {Pool,type ClientBase} from 'pg';
import type {SandboxChannel} from './school-sandbox.ts';
import type {SchoolMcpProvider} from './school-mcp-calls.ts';
import {createTeachingApp} from './api.ts';
import {conversationService,drainConversations,type ConversationConfig} from './conversation-tasks.ts';
import {teachingDatabaseReady} from './db.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {courseChat} from './course-chat.ts';
import type {StudioGateway} from './studio-batch.ts';
import {recoveryLog,recoveryTask} from './recovery-log.ts';
import {aiHealth} from './studio-report.ts';
import {reconcileSettlements} from './ai-settlements.ts';
import {experimentReview} from './experiment-read.ts';
import {verifyTeacherTask} from './teacher-tasks.ts';
import {assignmentReview} from './assignment-requests.ts';
import {experimentRewards} from './experiment-rewards.ts';
import {experimentReviewRequest} from '../../shared/experiment-api.ts';
import {fail,type Actor} from './context.ts';

type Verify=(request:{headers:Record<string,string>})=>Actor;
type Wallet={issuer:string;redis:Parameters<typeof experimentRewards>[2];allowRecovery?:()=>Promise<boolean>;meterPool?:Pool};

// Keep the PostgreSQL backlog visible during a Redis outage. Proof lookup
// is read-only, and only a matching proof can mark a pending debit confirmed.
export function accountingRecovery(pool:Pool,{issuer,redis}:Wallet){
 const settlements=recoveryLog('ai-settlements'),monitor=recoveryLog('ai-accounting');
 async function recover(){
  let dependency:'postgres'|'redis'='postgres';
  try{
   await reconcileSettlements(pool,issuer,async command=>{
    dependency='redis';
    const proofs=await redis(command);
    if(!Array.isArray(proofs)||proofs.length!==command.length-1||
     proofs.some(p=>p!==null&&typeof p!=='string'))throw Error('Invalid Redis proof response');
    dependency='postgres';
    return proofs;
   });
   settlements.success({});
  }catch(error){settlements.failure(dependency,error)}
  try{monitor.success(await aiHealth(pool,issuer,true))}
  catch(error){monitor.failure('postgres',error)}
 }
 return recoveryTask(recover);
}

export function teachingHttp(connectionString:string,origin:string,verify:Verify,wallet?:Wallet,publicationCheck?:PublicationPolicy,
 onConnect?:(client:ClientBase)=>Promise<void>,conversationConfig?:ConversationConfig,poolMax=10,schoolMcp?:SchoolMcpProvider,schoolRunner?:SandboxChannel){
 const pool=new Pool({connectionString,max:poolMax,connectionTimeoutMillis:5000,statement_timeout:15000,onConnect});
 const database=recoveryLog('teaching'),studioLog=recoveryLog('studio');
 pool.on('error',error=>database.failure('postgres',error));
 pool.on('connect',()=>database.success({}));
 const lifetime=new AbortController();
 const conversations=conversationConfig&&conversationService(pool,conversationConfig,publicationCheck,lifetime.signal);
 const context={signal:lifetime.signal,allowed:wallet?.allowRecovery};
 const chat=wallet&&courseChat(pool,wallet.issuer,wallet.redis,context);
 const rewards=wallet&&experimentRewards(pool,wallet.issuer,wallet.redis,context);
 const accounting=wallet&&accountingRecovery(wallet.meterPool??pool,wallet);
 // The drain itself reports failures, including those triggered by expFinalize.
 const recoverRewards=()=>!shutdown?rewards?.drain().catch(()=>{}):undefined;
 type Studio=Awaited<ReturnType<typeof import('./studio-batch.ts').studioBatches>>;
 let current:Studio|undefined,starting:Promise<Studio>|undefined,shutdown:Promise<void>|undefined;
 // Both the periodic recovery and new requests share a single transition.
 // A probe can only see a fully published instance. Never replace a paused
 // queue, or start another consumer until the previous one has shut down.
 function studio(issuer:string,invoke:StudioGateway,review=false){
  if(shutdown)return Promise.reject(Error('Teaching service closed'));
  if(starting)return starting;
  if(current&&!current.stopped())return Promise.resolve(current);
  return starting=(async()=>{
   if(current){
    await current.close();
    current=undefined;
   }
   const {studioBatches}=await import('./studio-batch.ts');
   if(shutdown)throw Error('Teaching service closed');
   const next=await studioBatches(pool,connectionString,issuer,invoke,review,studioLog,lifetime.signal,publicationCheck);
   if(shutdown){
    await next.close();
    throw Error('Teaching service closed');
   }
   return current=next;
  })().catch(error=>{
   if(!shutdown)studioLog.failure('postgres',error);
   throw error;
  }).finally(()=>{starting=undefined});
 }
 function close(){
  return shutdown??=(async()=>{
   lifetime.abort(Error('Teaching service closed'));
   try{
    await starting?.catch(()=>{});
    await current?.close();
   }finally{
    await Promise.allSettled([chat?.idle(),rewards?.idle(),accounting?.idle(),conversations?.idle()]);
    await pool.end();
   }
  })();
 }
 const app=createTeachingApp(pool,request=>{
  try{return verify({headers:Object.fromEntries(request.headers)})}
  catch{fail(401,'请先登录校园账户。')}
 },origin,recoverRewards,publicationCheck,conversations,schoolMcp,schoolRunner);
 return {
  recoverConversations:()=>conversations?.kick(),
  drainConversations:()=>drainConversations(conversations,lifetime),
  handle:getRequestListener(app.fetch,{overrideGlobalObjects:false}),
  async ready(issuer:string,studioEnabled:boolean):Promise<boolean>{
   if(shutdown||!issuer?.trim()||pool.ending||wallet&&wallet.issuer!==issuer)return false;
   try{
    if(!await teachingDatabaseReady(pool,issuer,studioEnabled,!!wallet))return false;
    // Inspect the existing worker only. A probe must never start a consumer,
    // import jobs, run migrations or reserve a wallet.
    return !shutdown&&(!studioEnabled||!!current&&!starting&&await current.ready(issuer));
   }catch{return false}
  },
  recoverRewards,
  accountingPool:()=>pool,
  recoverAccounting:()=>!shutdown?accounting?.drain():undefined,
  teacherTask:(actor:Actor,target:Parameters<typeof verifyTeacherTask>[2],launch?:Parameters<typeof verifyTeacherTask>[3],commit?:Parameters<typeof verifyTeacherTask>[4])=>verifyTeacherTask(pool,actor,target,launch,commit),
  assignmentReview:(actor:Actor,input:unknown)=>assignmentReview(pool,actor,input),
  experimentReview:(actor:Actor,input:unknown)=>{
   const target=experimentReviewRequest.safeParse(input);
   if(!target.success)fail(400,'请核对实验提交版本。');
   if(actor.role!=='教师端'||!Array.isArray(actor.courseIds)||!actor.courseIds.includes(target.data.courseId))
    fail(403,'没有该实验的验收权限。');
   return experimentReview(pool,actor,target.data);
  },
  chat(issuer=wallet?.issuer,redis=wallet?.redis){
   if(!chat||issuer!==wallet?.issuer||redis!==wallet?.redis)fail(503,'答疑服务尚未配置。');
   return chat;
  },
  studio,close,
 };
}
