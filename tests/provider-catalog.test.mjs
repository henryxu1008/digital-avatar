import test from 'node:test';
import assert from 'node:assert/strict';
import {providers,configureProvider,clearProviderKeys,listModels,providerKey,newModels,parseNames} from '../src/provider-catalog.ts';

test('密钥仅在相同账号、厂商、协议、地址间共享，替换和撤销即时生效',()=>{
 const p=providers[0];
 const [a,b]=newModels([],1,p,['a','b']);
 configureProvider('admin',p,'first');
 assert.equal(providerKey('admin',a),'first');
 assert.equal(providerKey('admin',b),'first');
 assert.equal(providerKey('other',a),'');
 assert.equal(providerKey('admin',{...a,provider:'Other'}),'');
 for(const change of [{endpoint:p.endpoint+'.other'},{kind:'anthropic'}])
  assert.equal(providerKey('admin',{...a,connection:{...a.connection,...change}}),'');
 configureProvider('admin',p,'second');
 assert.equal(providerKey('admin',a),'second');
 configureProvider('admin',p,'');
 assert.equal(providerKey('admin',b),'');
});
test('批量导入跳过重复项且保留现有配置',()=>{
 const p=providers[0],existing=newModels([],7,p,['x']);
 existing[0].enabled=true;
 const added=newModels(existing,1,p,parseNames('x,y，y\nz',p));
 assert.deepEqual(added.map(m=>[m.id,m.name,m.enabled]),[[8,'y',false],[9,'z',false]]);
 assert.ok(existing[0].enabled);
 assert.throws(()=>parseNames('invalid?query',p));
});
test('原生目录分页、去重和权限错误',async t=>{
 t.after(clearProviderKeys);
 for(const p of providers.filter(p=>p.kind!=='cloud-compatible')){
  const google=p.kind==='gemini';
  let count=0;
  configureProvider('admin',p,'secret');
  const mock=t.mock.method(globalThis,'fetch',async (url,options)=>{
   assert.equal(options.headers[google?'x-goog-api-key':'x-api-key'],'secret');
   assert.equal(options.redirect,'error');
   assert.equal(url.searchParams.get(google?'pageToken':'after_id'),count?'next':null);
   const id=count++?'b':'a';
   return Response.json(google?{models:[{name:'models/'+id}],nextPageToken:count===1?'next':''}:{data:[{id},{id}],has_more:count===1,last_id:'next'});
  });
  assert.deepEqual(await listModels('admin',p,new AbortController().signal),['a','b']);
  mock.mock.restore();
 }
 t.mock.method(globalThis,'fetch',async()=>new Response('private',{status:403}));
 await assert.rejects(listModels('admin',providers[1],new AbortController().signal),/目录权限/);
});

test('缺少明确证据时不把导入的模型当成对话模型',async t=>{
 t.after(clearProviderKeys);
 const p=providers.find(row=>row.kind==='gemini');
 configureProvider('owner',p,'synthetic-key');
 t.mock.method(globalThis,'fetch',async()=>Response.json({models:[
  {name:'models/unknown',supportedGenerationMethods:['generateContent']},
  {name:'models/vector',supportedGenerationMethods:['embedContent']}
 ]}));
 const hints=new Map();
 const names=await listModels('owner',p,new AbortController().signal,hints);
 const [unknown,vector]=newModels([],1,p,names,hints);
 assert.deepEqual(unknown.tasks,[]);
 assert.equal(unknown.enabled,false);
 assert.deepEqual(vector.tasks,['embedding']);
 assert.deepEqual(vector.outputs,[]);
});
