import {parseArgs} from 'node:util';
import {readFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {redisClient} from './redis-client.mjs';
import {verifyPilotRedis,verifyPilotDatabase,verifyPilotFiles} from './pilot-isolation.mjs';
import {reconcileWallet} from './wallet-reconciliation.mjs';

const {values}=parseArgs({options:{record:{type:'boolean'},opening:{type:'string'}}});
const env=process.env;
const pool=env.TEACHING_DATABASE_URL?new Pool({connectionString:env.TEACHING_DATABASE_URL,max:1,connectionTimeoutMillis:5000}):undefined;
try{
 const redis=redisClient(env);
 if(env.PILOT_SCHOOL_ID){
  if(!pool)throw Error('缺少试点数据库');
  await verifyPilotDatabase(env,pool);
  await verifyPilotRedis(env,redis);
  await verifyPilotFiles(env);
 }
 const openingUnits=values.opening?JSON.parse(await readFile(values.opening,'utf8')):{};
 if(!openingUnits||Array.isArray(openingUnits)||typeof openingUnits!=='object')throw Error('缺少期初清单');
 const report=await reconcileWallet({pool,env,redis,record:values.record,openingUnits});
 console.log(JSON.stringify(report));
 if(!report.ok)process.exitCode=2;
}finally{await pool?.end()}
