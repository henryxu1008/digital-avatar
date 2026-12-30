import {Pool} from 'pg';
import {createHash} from 'node:crypto';
import {sharedState} from './shared-state.mjs';
import {serverSafety} from './content-safety.mjs';
import {matchSafety} from '../src/safety-engine.mjs';

// Market settlement runs under a teaching transaction that protects
// authorization. Preparing the AI intent needs its own independent commit.
// Never borrow a second connection from the locked request/worker pool.
export function meteringPool(env,onConnect){
 const pool=new Pool({connectionString:env.TEACHING_DATABASE_URL,onConnect,max:4,
  application_name:'digital-avatar-meter',connectionTimeoutMillis:5000,statement_timeout:15000,allowExitOnIdle:true});
 pool.on('error',()=>console.error('AI accounting database unavailable'));
 return pool;
}

export function publicationPolicy(env){
 // Only identical publication rules may reuse catalog verdicts. Never cache
 // account or library grants, or the text being reviewed.
 let libraryPolicy;
 return sharedState(env)||env.CONTENT_SAFETY_DB?async client=>{
  const snapshot=await serverSafety(env).read(client),scope='公开发布';
  const rules=snapshot.rules.filter(rule=>rule.enabled&&rule.scope===scope);
  if(!rules.length||!snapshot.policies[scope].enabled)return;
  const key=JSON.stringify([snapshot.policies[scope],rules]);
  if(libraryPolicy?.key!==key){
   const check=text=>matchSafety(rules,snapshot.policies,text,scope).blocked;
   const fingerprint=createHash('sha256').update(key).digest('hex');
   libraryPolicy={key,check:Object.assign(check,{cacheKey:{},fingerprint})};
  }
  return libraryPolicy.check;
 }:undefined;
}
