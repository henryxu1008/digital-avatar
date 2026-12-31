import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {GenericContainer,Wait} from 'testcontainers';
import {parse} from 'yaml';
import {redisClient} from '../server/redis-client.mjs';
import {initializeScript,reserveScript,settleScript} from '../server/wallet-scripts.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';

// Use the deployment's exact HTTP adapter, never a production Redis URL or
// docker exec per operation. Only a new random HTTP port is reachable.
export async function loadRedis(t){
 const config=parse(await readFile(new URL('../deploy/pilot-capacity.compose.yaml',import.meta.url),'utf8'));
 const image=config.services['redis-http'].image;
 assert.match(image,/^hiett\/serverless-redis-http@sha256:[0-9a-f]{64}$/);
 const token=randomUUID();
 let store,adapter;
 t.after(async()=>{
  try{await adapter?.stop()}finally{await store?.stop()}
 });
 // Share this fixture's network namespace as the pilot compose file does.
 // No new docker bridge or host Redis port is required.
 store=await new GenericContainer('redis:7-alpine').withExposedPorts(80)
  .withCommand(['redis-server','--bind','127.0.0.1'])
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 adapter=await new GenericContainer(image).withNetworkMode('container:'+store.getId())
  .withEnvironment({SRH_MODE:'env',SRH_TOKEN:token,SRH_CONNECTION_STRING:'redis://127.0.0.1:6379'})
  .withWaitStrategy(Wait.forSuccessfulCommand(config.services['redis-http'].healthcheck.test[1].replaceAll('$$','$'))).start();
 assert.ok(['localhost','127.0.0.1'].includes(store.getHost()),'Only a local Docker daemon is supported');
 const env={SKILL_REDIS_URL:'http://127.0.0.1:'+store.getMappedPort(80),SKILL_REDIS_TOKEN:token};
 const redis=redisClient(env);
 assert.equal(await redis(['PING']),'PONG');
 return {env,redis,image};
}

// Exercise Lua's mixed response types and the same PG proof path as a
// campus debit. An HTTP adapter returning strings in place of arrays fails.
export async function walletProbe(pool,env,redis){
 const issuer=env.SKILL_SESSION_ISSUER,id='p6-probe',operation=id+':'+randomUUID();
 const wallet=walletClient({pool,issuer,redis}),balance='wallet:units:'+id,hold='skill:hold:'+id;
 const time=new Date().toISOString();
 const entry=JSON.stringify({id:'initialize:'+id,actor:'A001',accountId:id,units:50000,kind:'initialize',time});
 assert.equal(await wallet(['EVAL',initializeScript,6,balance,hold,'skill:usage:'+id,'voice:usage:'+id,
  'payment:ledger:'+id,'account:ledger:'+id,50000,entry]),1);
 const now=Date.now();
 assert.equal(await wallet(['EVAL',reserveScript,2,balance,hold,now,25000,
  JSON.stringify({id:operation,units:25000,expires:now+60000})]),1);
 const receipt=JSON.stringify({text:'probe',digest:'exact'});
 const row=JSON.stringify({id:operation,userId:id,kind:'general-chat',account:'个人',units:15000,time});
 const settle=['EVAL',settleScript,5,balance,'general-ai:receipt:'+operation,'skill:usage','skill:usage:'+id,
  hold,15000,receipt,row,operation];
 assert.equal((await wallet(settle))[0],1);
 assert.equal((await wallet(settle))[0],2);
 assert.equal(await redis(['GET',balance]),'35000');
 assert.equal(await redis(['LLEN','skill:usage:'+id]),1);
 assert.deepEqual((await reconcileWallet({pool,env,redis})).issues,[]);
 return {balanceUnits:35000,chargedUnits:15000,duplicateCharges:0};
}
