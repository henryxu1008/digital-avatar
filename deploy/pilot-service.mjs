import {Pool} from 'pg';
import {verifyPilotExecution} from '../server/pilot-isolation.mjs';
import {context} from './pilot-evidence.mjs';

// Called only after the ordinary service preflight (not --startup). Each
// component runs under its own account, using just its own environment.
export async function serviceEvidence(service,env,config,build){
 const site=context(env);
 const local={...site,service,port:config.port};
 if(service==='execution'){
  await verifyPilotExecution({...env,SKILL_EXECUTION_URL:'http://127.0.0.1:'+config.port});
 }else{
  const {teachingDatabaseReady}=await import('../server/teaching/db.ts');
  const db=new Pool({connectionString:env.TEACHING_DATABASE_URL,max:1,connectionTimeoutMillis:3500,statement_timeout:5000});
  try{
   if(!await teachingDatabaseReady(db,env.SKILL_SESSION_ISSUER,env.STUDIO_BATCH_ENABLED==='true',true))throw Error('Teaching runtime unavailable');
  }finally{await db.end()}
  Object.assign(local,{build,executionPort:Number(config.execution.port||80)});
 }
 return {...local,checkedAt:new Date().toISOString()};
}
