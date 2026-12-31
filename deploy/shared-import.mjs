// Run offline after teaching:migrate and roster import. Arguments contain
// only archive paths, explicit omissions and the operator's preview digest.
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {pilotIdentity,sharedState} from '../server/deployment-config.mjs';
import {verifyPilotFiles,verifyPilotDatabase} from '../server/pilot-isolation.mjs';
import {verifyTeachingRelease} from '../server/teaching/db.ts';
import {importShared} from '../server/shared-import.mjs';

export function options(args){
 const flag={type:'boolean'},value={type:'string'};
 const {values:v,tokens}=parseArgs({args,strict:true,tokens:true,options:{
  fresh:flag,safety:value,sharing:value,community:value,'no-sharing':flag,'no-community':flag,apply:value
 }});
 if(new Set(tokens.map(t=>t.name)).size!==tokens.length||
    tokens.some(t=>t.value!==undefined&&!t.value.trim())||
    v.apply!==undefined&&!/^[a-f0-9]{64}$/.test(v.apply))throw Error('Invalid import arguments');
 if(v.fresh){
  if(tokens.some(t=>!['apply','fresh'].includes(t.name)))throw Error('Fresh mode cannot import an archive');
 }else if(!v.safety||!!v.sharing===!!v['no-sharing']||!!v.community===!!v['no-community']){
  throw Error('Specify every archive or explicitly mark it absent');
 }
 return {fresh:!!v.fresh,safety:v.safety,sharing:v.sharing,community:v.community,
  dryRun:v.apply===undefined,expectedDigest:v.apply};
}

export async function run(env,args){
 const plan=options(args);
 const {TEACHING_DATABASE_URL:connectionString,SKILL_SESSION_ISSUER:issuer}=env;
 if(!sharedState(env)||!/^postgres(ql)?:\/\//.test(connectionString))throw Error('PostgreSQL target required');
 const isolated=pilotIdentity(env);
 if(isolated&&!plan.fresh)verifyPilotFiles({...env,MEMORY_DB:'',PAYMENT_DB:'',VOICE_DB:'',
  CONTENT_SAFETY_DB:plan.safety,SERVICE_SHARING_DB:plan.sharing,CONTENT_PUBLICATION_DB:plan.community});
 const pool=new Pool({connectionString,connectionTimeoutMillis:5000,max:1,
  onConnect:isolated?c=>verifyPilotDatabase(env,c):undefined});
 try{
  await verifyTeachingRelease(pool,new URL('../server/teaching/migrations/',import.meta.url));
  return await importShared(pool,issuer,{...plan,env});
 }finally{await pool.end()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await run(process.env,process.argv.slice(2))))}
 catch(error){
  // Database errors and paths may contain private school information.
  const code=/^[0-9A-Z]{5}$/.test(error.code)?error.code:'blocked';
  console.error('共享存储迁移未确认完成。请核对站点、归档、签名配置、预演摘要和数据库权限。',code);
  process.exitCode=1;
 }
}
