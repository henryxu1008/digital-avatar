import {getRequestListener} from '@hono/node-server';
import {Pool} from 'pg';
import {createTeachingApp} from './api.ts';
import {teachingDatabaseReady} from './db.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {courseChat} from './course-chat.ts';
import type {StudioGateway} from './studio-batch.ts';
import {experimentReview} from './experiment-read.ts';
import {assignmentReview} from './assignment-requests.ts';
import {experimentRewards} from './experiment-rewards.ts';
import {experimentReviewRequest} from '../../shared/experiment-api.ts';
import {fail,type Actor} from './context.ts';

type Verify=(request:{headers:Record<string,string>})=>Actor;
type Wallet={issuer:string;redis:Parameters<typeof experimentRewards>[2]};
export function teachingHttp(connectionString:string,origin:string,verify:Verify,wallet?:Wallet,publicationCheck?:PublicationPolicy){
 const pool=new Pool({connectionString,max:10,connectionTimeoutMillis:5000,statement_timeout:15000});
 pool.on('error',()=>console.error('Teaching database connection lost'));
 const rewards=wallet&&experimentRewards(pool,wallet.issuer,wallet.redis);
 let studio:ReturnType<typeof import('./studio-batch.ts').studioBatches>|undefined;
 const recoverRewards=()=>rewards?.drain().catch(()=>console.error('Experiment reward recovery unavailable'));
 const app=createTeachingApp(pool,request=>{
  try{return verify({headers:Object.fromEntries(request.headers)})}
  catch{fail(401,'请先登录校园账户。')}
 },origin,recoverRewards,publicationCheck);
 return {
  handle:getRequestListener(app.fetch,{overrideGlobalObjects:false}),
  async ready(issuer:string,studioEnabled:boolean):Promise<boolean>{
   if(!issuer?.trim()||pool.ending||wallet&&wallet.issuer!==issuer)return false;
   try{
    if(!await teachingDatabaseReady(pool,issuer,studioEnabled))return false;
    // Inspect the existing worker only. A probe must never start a consumer,
    // import jobs, run migrations or reserve a wallet.
    return !studioEnabled||!!studio&&await (await studio).ready(issuer);
   }catch{return false}
  },
  recoverRewards,
  assignmentReview:(actor:Actor,input:unknown)=>assignmentReview(pool,actor,input),
  experimentReview:(actor:Actor,input:unknown)=>{
   const target=experimentReviewRequest.safeParse(input);
   if(!target.success)fail(400,'请核对实验提交版本。');
   if(actor.role!=='教师端'||!Array.isArray(actor.courseIds)||!actor.courseIds.includes(target.data.courseId))
    fail(403,'没有该实验的验收权限。');
   return experimentReview(pool,actor,target.data);
  },
  chat:(issuer:string,redis:Parameters<typeof courseChat>[2])=>courseChat(pool,issuer,redis),
  studio:(issuer:string,invoke:StudioGateway,review=false)=>studio??=import('./studio-batch.ts')
   .then(module=>module.studioBatches(pool,connectionString,issuer,invoke,review)).catch(error=>{studio=undefined;throw error}),
  close:async()=>{try{await (await studio)?.close()}finally{await pool.end()}},
 };
}
