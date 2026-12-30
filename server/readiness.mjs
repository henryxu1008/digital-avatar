import {stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {readBuildMode} from './build-profile.mjs';
import {parseWebConfig} from './deployment-config.mjs';
import {pingRedis} from './operations.mjs';
import {pilotStores} from './pilot-isolation.mjs';

// Never use an operations dashboard request or a billable model call as a
// readiness check. Only the local execution service and configured stores
// participate. Share concurrent probes without caching a stale success.
export function webReadiness({env,dist,redis,teachingService,school}){
 let checking,checkingDatabase=false;
 async function probe(signal){
  const config=parseWebConfig(env,await readBuildMode(dist,true));
  if(env.MARKET_ENABLED==='true'&&!(await stat(resolve(dist,'../dist-admin/index.html'))).isFile())return false;
  const pilot=env.PILOT_ISOLATION==='true';
  const execution=async()=>{
   const response=await fetch(new URL('/readyz',config.execution),{signal,redirect:'error'});
   return response.ok&&(await response.json()).status==='ok';
  };
  async function teaching(){
   if(!config.teachingRequired)return true;
   // A timed-out probe must not keep queuing new work on a slow pool.
   if(checkingDatabase||signal.aborted)return false;
   checkingDatabase=true;
   try{
    const service=await teachingService();
    if(pilot)await pilotStores(env,{redis,pool:service.accountingPool(),signal,school});
    return await service.ready(env.SKILL_SESSION_ISSUER,env.STUDIO_BATCH_ENABLED==='true');
   }
   finally{checkingDatabase=false}
  }
  const results=await Promise.allSettled([pilot||execution(),pingRedis(env,redis,signal),teaching()]);
  return results.every(result=>result.status==='fulfilled'&&result.value===true);
 }
 return function ready(){
  if(!checking){
   const controller=new AbortController();
   let timer;
   const deadline=new Promise(resolve=>{
    timer=setTimeout(()=>{controller.abort();resolve(false)},5000);
   });
   checking=Promise.race([probe(controller.signal),deadline]).catch(()=>false).finally(()=>{
    clearTimeout(timer);
    controller.abort();
    checking=undefined;
   });
  }
  return checking;
 };
}
