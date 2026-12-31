import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createHistogram} from 'node:perf_hooks';
import getPort from 'get-port';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {localDevice,verifyOffload} from './p6-gpu.mjs';
import {stageRecorder,postgresStages} from './p6-load-stages.mjs';

// Real loopback inference, only the generated fixture and disposable wallets.
// Constrain output shape at llama.cpp, never synthesize an answer or usage.
export async function launchLocalModel(t,dir,redis,issuer,executable,weights,threads,slots,backend='cpu'){
 assert.ok([1,4,8].includes(slots));
 assert.match(threads,/^(?:[1-9]|1[0-6])$/);
 assert.ok(executable&&weights,'Pass paths to llama-server and a local GGUF');
 const schema=join(dir,'response.json');
 await writeFile(schema,JSON.stringify({type:'object',properties:{
  answer:{type:'string',minLength:1,maxLength:90},citations:{type:'array',items:{type:'string'},maxItems:0},
  insufficient:{type:'boolean'},basis:{type:'string',enum:['general','out']}},
  required:['answer','citations','insufficient','basis'],additionalProperties:false}));
 const host='127.0.0.1',port=await getPort({host}),base=`http://${host}:${port}`;
 const model='qwen-local';
 const binary=resolve(executable),env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot};
 const device=await localDevice(binary,env,backend);
 const service=spawn(binary,['--host',host,'--port',String(port),'--no-webui','--no-warmup',
  ...(device?['--device',device.id,'-ngl','99']:['-ngl','0']),'--threads',threads,'--parallel',String(slots),'--ctx-size',String(4096*slots),'--predict','180','--temp','0',
  ...(slots>1?['--cont-batching','--cache-prompt']:[]),
  '--model',resolve(weights),'--alias',model,'--json-schema-file',schema],
 {windowsHide:true,stdio:device?['ignore','pipe','pipe']:'ignore',env});
 let startup='';
 if(device)for(const pipe of [service.stdout,service.stderr]){
  pipe.setEncoding('utf8');
  pipe.on('data',part=>{if(startup.length<1024*1024)startup+=part});
 }
 await once(service,'spawn');
 t.after(async()=>{
  if(service.exitCode===null&&service.signalCode===null){
   const ended=once(service,'exit');service.kill();await ended;
  }
 });
 const deadline=Date.now()+60000;
 for(;;){
  assert.equal(service.exitCode,null,'llama-server stopped');
  const ready=await fetch(base+'/health',{signal:AbortSignal.timeout(1000),redirect:'error'}).catch(()=>null);
  if(ready?.ok)break;
  assert.ok(Date.now()<deadline,'llama-server readiness timed out');
  await wait(200);
 }
 if(device){
  console.log('P6_GPU '+JSON.stringify(verifyOffload(startup,device)));
  service.stdout.removeAllListeners('data');service.stdout.resume();
  service.stderr.removeAllListeners('data');service.stderr.resume();
  startup='';
 }
 const endpoint=base+'/v1';
 const managedIssuer=createHash('sha256').update(issuer).digest('hex');
 await redis(['SET','platform-models:v1:'+managedIssuer,JSON.stringify({ids:[17]})]);
 await redis(['SET','course-ai:config:17',JSON.stringify({managedIssuer,kind:'local-compatible',endpoint,
  model,revision:1,enabled:true,inputRate:'1',outputRate:'2'})]);
 return base;
}

export async function localModel(t,dir,redis,issuer,executable,weights,samples='1',threads='3',...extra){
 assert.match(samples,/^(?:[1-9]|1[0-9]|20)$/);
 assert.deepEqual(extra,[]);
 const rounds=Number(samples),latency=createHistogram();
 const endpoint=await launchLocalModel(t,dir,redis,issuer,executable,weights,threads,1)+'/v1';
 const usage=[];
 async function fetcher(url,options){
  assert.equal(String(url),endpoint+'/chat/completions');
  assert.ok(usage.length<rounds);
  const start=process.hrtime.bigint();
  const response=await fetch(url,{...options,redirect:'error'});
  assert.equal(response.status,200);
  usage.push((await response.clone().json()).usage);
  latency.record(process.hrtime.bigint()-start);
  return response;
 }
 return {fetcher,usage,rounds,latency,threads:Number(threads)};
}

export async function checkDelivery(t,{form,api,teacher,manager,student,write,invoke,live,redis,pool,env}){
 const {id,version}=await api(teacher,form);
 await api(manager,write(manager,{action:'approve',id,version,expectedRevision:1}));
 await stageRecorder(pool);
 const visible=createHistogram(),ids=[];
 for(let round=1;round<=live.rounds;round++){
  const command=invoke({id,version},'用一句中文解释什么是水。');
  const start=Date.now();
  const [first,retry]=await Promise.all([api(student,command),api(student,command)]);
  assert.deepEqual(first,retry);
  ids.push(first.taskId);
  let task;
  do{
   assert.ok(Date.now()-start<90000,'inference timeout');
   await wait(200);
   task=await api(student,{action:'task',taskId:first.taskId});
   assert.ok(!['failed','cancelled','unknown'].includes(task.status),task.status);
  }while(task.status!=='completed');
  assert.ok(task.answer?.trim());
  visible.record(Math.max(1,Date.now()-start));
  assert.deepEqual(await api(student,command),first);
  assert.equal(live.usage.length,round);
  const {prompt_tokens:input,completion_tokens:output}=live.usage.at(-1);
  assert.ok(input>0&&output>0);
  t.diagnostic(JSON.stringify({round,input,output,answerLength:task.answer.length}));
 }
 const [entry]=(await api(teacher,{action:'state'})).earnings;
 assert.equal(entry.count,live.rounds);
 assert.ok(entry.chargedUnits>0);
 assert.equal(entry.chargedUnits,entry.authorUnits+entry.platformUnits);
 assert.equal(5000000-Number(await redis(['GET','wallet:units:S001'])),entry.chargedUnits);
 assert.equal(await redis(['LLEN','skill:usage:S001']),live.rounds);
 assert.deepEqual((await reconcileWallet({pool,env,redis})).issues,[]);
 const providerP95Ms=live.latency.percentile(95)/1e6;
 t.diagnostic(JSON.stringify({mode:env.TEACHING_CONVERSATION_MODE??'integrated',threads:live.threads,postgres:await postgresStages(pool,ids),
  providerP95Ms,visibleP95Ms:visible.percentile(95),sampling:'single prompt, sequential',
  withinLocalP95:live.rounds>=20?providerP95Ms<=2000:null,chargedUnits:entry.chargedUnits,
  authorUnits:entry.authorUnits,dispatches:live.usage.length,retries:2*live.rounds}));
}
