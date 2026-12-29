import {Pool} from 'pg';
import {verifyPilotExecution} from '../server/pilot-isolation.mjs';
import {context,sha256} from './pilot-evidence.mjs';
import {schoolLoginParameters,operatorDatabase} from '../server/deployment-config.mjs';
import {archiveDigest} from './pilot-recovery-evidence.mjs';

// Called only after the ordinary service preflight (not --startup). Each
// component runs under its own account, using just its own environment.
export async function serviceEvidence(service,env,config,build){
 const site=context(env);
 const local={...site,service,port:config.port};
 if(env.PILOT_DELIVERY_ID!==undefined)local.deliveryId=archiveDigest.parse(env.PILOT_DELIVERY_ID);
 if(service==='execution'){
  await verifyPilotExecution({...env,SKILL_EXECUTION_URL:'http://127.0.0.1:'+config.port});
 }else{
  const {teachingDatabaseReady}=await import('../server/teaching/db.ts');
  const db=new Pool({connectionString:env.TEACHING_DATABASE_URL,max:1,connectionTimeoutMillis:3500,statement_timeout:5000});
  try{
   if(!await teachingDatabaseReady(db,env.SKILL_SESSION_ISSUER,env.STUDIO_BATCH_ENABLED==='true',true))throw Error('Teaching runtime unavailable');
   if(local.deliveryId){
    const {schoolDispatchStopped}=await import('../server/teaching/ai-limits.ts');
    if(config.host!=='127.0.0.1'||!await schoolDispatchStopped(db,env.SKILL_SESSION_ISSUER))
     throw Error('Check campus proxy and school dispatch policy');
    Object.assign(local,{dispatchStopped:true,oidc:sha256(JSON.stringify(schoolLoginParameters(env))),
     login:decodeURIComponent(operatorDatabase(env.TEACHING_DATABASE_URL).username)});
   }
  }finally{await db.end()}
  Object.assign(local,{build,executionPort:Number(config.execution.port||80)});
 }
 return {...local,checkedAt:new Date().toISOString()};
}
