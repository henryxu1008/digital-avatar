import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {handleGrsai} from '../server/grsai-proxy.mjs';
import {createGateway} from '../server/open-platform-gateway.mjs';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {savePlatformService} from '../src/platform-services.ts';
import {marketEntries,openVisitorAccount,completeExternalMarketTurn} from '../src/market-conversations.ts';
import {exportGrsaiProducts,personalGrsaiProduct} from '../src/grsai-products.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';

const key='sk-test-secret-123456';
const upstream=()=>Response.json({model:'test-model',choices:[{message:{content:'真实回复样例'}}],usage:{prompt_tokens:12,completion_tokens:8}});
test('Grsai proxy restricts hosts, credentials, origin and response usage',async()=>{
 const request=(data,headers={})=>new Request('https://app.example/api/grsai',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 const input={region:'domestic',model:'test-model',messages:[{role:'user',content:'你好'}]};let calls=0;
 const fetchImpl=async(url,options)=>{calls++;assert.equal(url,'https://grsai.dakka.com.cn/v1/chat/completions');assert.equal(options.headers.Authorization,'Bearer '+key);assert.equal(JSON.parse(options.body).stream,false);return upstream()};
 assert.equal((await handleGrsai(request({...input,region:'https://evil.example'}),{fetchImpl})).status,400);
 assert.equal((await handleGrsai(request(input,{Origin:'https://evil.example'}),{fetchImpl})).status,403);
 assert.equal((await handleGrsai(request(input,{Authorization:''}),{fetchImpl})).status,401);
 const r=await handleGrsai(request(input),{fetchImpl});assert.deepEqual(await r.json(),{text:'真实回复样例',inputTokens:12,outputTokens:8,model:'test-model'});assert.equal(calls,1);
 assert.equal((await handleGrsai(request(input),{fetchImpl:async()=>Response.json({choices:[{message:{content:'x'}}]})})).status,502);
});
test('product endpoint enforces scoped access, meters usage and deduplicates',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'grsai-test-')),file=join(dir,'products.json');
 writeFileSync(file,JSON.stringify([{id:'p1',name:'辅导',enabled:true,region:'domestic',model:'test-model',keyEnv:'GRSAI_TEST_KEY',prompt:'教学助手',inputRate:1,outputRate:2}]));
 const old=process.env.GRSAI_TEST_KEY;process.env.GRSAI_TEST_KEY=key;let calls=0;
 const server=createGateway({adminToken:'a'.repeat(32),dataFile:join(dir,'state.json'),productsFile:file,fetchImpl:async()=>{calls++;return upstream()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const post=(path,body,token)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
 try{
  const created=await (await post('/admin/tokens',{name:'test',scopes:['products:invoke'],productIds:['p1'],limit:60,hours:1},'a'.repeat(32))).json();assert.ok(created.value);
  const body={requestId:'req1',messages:[{role:'user',content:'你好'}]};
  const res=await post('/api/v1/products/p1/chat',body,created.value);assert.equal(res.status,200);const data=await res.json();assert.equal(data.usage.inputTokens,12);assert.equal(data.usage.outputTokens,8);assert.equal(data.usage.points,0.028);
  assert.equal((await (await post('/api/v1/products/p1/chat',body,created.value)).json()).duplicate,true);assert.equal(calls,1);
  assert.equal((await post('/api/v1/products/p1/chat',{...body,messages:[{role:'user',content:'不同'}]},created.value)).status,409);
  assert.equal((await post('/api/v1/products/other/chat',body,created.value)).status,403);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});if(old===undefined)delete process.env.GRSAI_TEST_KEY;else process.env.GRSAI_TEST_KEY=old}
});
test('published platform products export only to authorized administrators and settle returned usage',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 s.models.push({id:999,provider:'Grsai',name:'test-model',enabled:true});
 s.platformAgents=[{id:'agent1',name:'助手',intro:'辅导',prompt:'教学助手',modelId:999,knowledge:'',skillIds:[],welcome:'你好'}];
 const agents=[{id:'agent1',name:'助手'}];
 s=savePlatformService(s,admin,agents,{agentId:'agent1',name:'平台辅导',description:'教学服务',category:'经济学与管理学',inputRate:'1',outputRate:'2'},true);
 assert.equal(exportGrsaiProducts(s,student,'domestic'),undefined);
 const products=exportGrsaiProducts(s,admin,'domestic');assert.equal(products.length,1);assert.equal(products[0].model,'test-model');
 s=openVisitorAccount(s,'V001');const entry=marketEntries(s,agents)[0],principal={visitorId:'V001'};
 const next=completeExternalMarketTurn(s,principal,agents,entry,'你好',undefined,undefined,{text:'供应商回答',inputTokens:12,outputTokens:8,model:'test-model'});
 assert.equal(next.serviceUsage[0].estimated,false);assert.equal(next.serviceUsage[0].points,0.028);
 assert.equal(next.marketConversations[0].messages.at(-1).text,'供应商回答');
 const stopped={...s,platformServices:s.platformServices.map(p=>({...p,published:false}))};
 assert.equal(completeExternalMarketTurn(stopped,principal,agents,entry,'你好',undefined,undefined,{text:'回答',inputTokens:1,outputTokens:1,model:'test-model'}),stopped);
});
test('gateway catalog merge, disable during flight and uncertain retry are safe',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'grsai-catalog-')),admin='a'.repeat(32),keyEnv='GRSAI_API_KEY';
 const old=process.env[keyEnv];process.env[keyEnv]=key;let release,started;const began=new Promise(r=>started=r);let calls=0;
 const server=createGateway({adminToken:admin,dataFile:join(dir,'state.json'),fetchImpl:async()=>{calls++;started();return await new Promise(r=>release=()=>r(upstream()))}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const post=(path,body,token=admin)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
 const product=id=>({id,name:id,enabled:true,region:'domestic',model:'test-model',keyEnv,prompt:'教学助手',inputRate:1,outputRate:2});
 try{
  assert.equal((await post('/admin/products/sync',{products:[product('p1')]})).status,200);
  const merged=await (await post('/admin/products/sync',{products:[product('p2')]})).json();assert.equal(merged.count,2);
  assert.equal((await post('/admin/products/sync',{products:[{...product('x'),keyEnv:'OTHER_SECRET'}]})).status,400);
  const token=(await (await post('/admin/tokens',{name:'client',scopes:['products:invoke'],productIds:['p1'],limit:60,hours:1})).json()).value;
  const body={requestId:'req1',messages:[{role:'user',content:'问题'}]};const pending=post('/api/v1/products/p1/chat',body,token);
  await began;assert.equal((await post('/admin/products/p1/disable',{})).status,200);release();assert.equal((await pending).status,409);
  await post('/admin/products/p1/enable',{});assert.equal((await post('/api/v1/products/p1/chat',body,token)).status,409);assert.equal(calls,1);
  const state=await (await fetch(base+'/admin/state',{headers:{Authorization:'Bearer '+admin}})).json();assert.equal(state.productAttempts[0].status,'待核查');assert.equal(state.productCatalog,undefined);
  assert.equal((await post('/admin/product-attempts/'+state.productAttempts[0].id+'/review',{note:'已核对上游账单'})).status,200);
  assert.equal((await post('/api/v1/products/p1/chat',body,token)).status,409);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});if(old===undefined)delete process.env[keyEnv];else process.env[keyEnv]=old}
});
test('personal export requires owner, public publication and text-only skill',()=>{
 let s=seedStore();const owner=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s.models.push({id:999,provider:'Grsai',name:'test-model',enabled:true});
 s=saveAvatarProfile(s,owner,{name:'学习助手',intro:'整理提纲',visibility:'仅自己'});const avatarId=s.personal[owner.id].avatars.at(-1).id;
 s=bindSkill(s,owner,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,owner,{name:'提纲服务',description:'整理学习提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,owner)[0].id;assert.equal(personalGrsaiProduct(s,owner,id,999,'domestic'),undefined);
 s=changeTrainingProduct(s,owner,id,'submit');s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 assert.equal(personalGrsaiProduct(s,owner,id,999,'domestic').id,id);assert.equal(personalGrsaiProduct(s,admin,id,999,'domestic'),undefined);
 s=changeTrainingProduct(s,owner,id,'unpublish');assert.equal(personalGrsaiProduct(s,owner,id,999,'domestic'),undefined);
});
