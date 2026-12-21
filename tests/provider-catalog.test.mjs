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

test('百炼分区工作空间使用详细分页目录，按接口返回导入模态和能力',async t=>{
 t.after(clearProviderKeys);
 const [cn,sg]=providers.filter(p=>p.region);
 assert.throws(()=>configureProvider('owner',cn,'not-a-real-key','a.b'));
 configureProvider('owner',cn,'not-a-real-key','ws-123');
 configureProvider('owner',sg,'second-secret','ws-987');
 const mock=t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(url.hostname,'ws-123.cn-beijing.maas.aliyuncs.com');
  assert.equal(url.pathname,'/api/v1/models');
  assert.equal(options.headers.Authorization,'Bearer not-a-real-key');
  const page=Number(url.searchParams.get('page_no'));
  return Response.json({success:true,output:{total:2,models:[{
   model:'future-'+page,model_info:{context_window:96000},capabilities:['TG','Reasoning'],features:['function-calling'],
   inference_metadata:{request_modality:['Text','Image','Video'],response_modality:['Text']}
  }]}});
 });
 const hints=new Map();
 const names=await listModels('owner',cn,new AbortController().signal,hints);
 assert.deepEqual(names,['future-1','future-2']);
 const [m]=newModels([],1,cn,names,hints);
 assert.deepEqual(m.inputs,['text','image','video']);
 assert.deepEqual(m.features,['tools','reasoning']);
 assert.equal(m.contextWindow,96000);
 assert.equal(m.connection.endpoint,cn.endpoint);
 mock.mock.restore();
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(url.hostname,'ws-987.ap-southeast-1.maas.aliyuncs.com');
  assert.equal(options.headers.Authorization,'Bearer second-secret');
  return Response.json({success:true,output:{total:0,models:[]}});
 });
 assert.deepEqual(await listModels('owner',sg,new AbortController().signal),[]);
});

test('能力取自结构化字段，不从名称或简介推断，无效上下文不导入',async()=>{
 const {discover}=await import('../src/provider-metadata.ts');
 const [generic,anthropic]=providers;
 const empty=discover(generic,{id:'image-vision-chat-reasoning',description:'text-to-image',context_length:-1});
 assert.deepEqual(empty,{inputs:[],outputs:[],tasks:[],features:[]});
 const a=discover(anthropic,{type:'model',capabilities:{image_input:{supported:true},thinking:{supported:true},structured_outputs:{supported:false}}});
 assert.deepEqual(a.inputs,['text','image']);assert.deepEqual(a.features,['reasoning']);
 const ark=discover(generic,{modalities:{input_modalities:['text'],output_modalities:['text']},features:{tools:{function_calling:true},thinking:{type:'enabled'},structured_outputs:{json_schema:true}}});
 assert.deepEqual(ark.features,['tools','structured','reasoning']);
 const mistral=discover(generic,{capabilities:{completion_chat:true,vision:true,function_calling:true},max_context_length:16000});
 assert.deepEqual(mistral.inputs,['text','image']);assert.equal(mistral.contextWindow,16000);
 const media=discover(generic,{architecture:{input_modalities:['text'],output_modalities:['image','video']}});
 assert.deepEqual(media.tasks,['image-generation','video-generation']);
 assert.deepEqual(discover(generic,{capabilities:{audio_transcription:true}}).tasks,['transcription']);
});

test('再次同步只补齐管理员选中的停用且未确认能力的记录',async()=>{
 const {backfillModels}=await import('../src/provider-catalog.ts');
 const p=providers[0];
 const models=newModels([],100,p,['one','two','three','four']);
 models[0].contextWindow=8000;models[0].pointRates={inputRate:'1',outputRate:'2'};
 models[1].enabled=true;models[2].tasks=['embedding'];
 const hints=new Map(models.map(m=>[m.name,{tasks:['chat'],inputs:['text'],outputs:['text'],features:[],contextWindow:32000}]));
 const out=backfillModels(models,p,['one','two','three'],hints);
 assert.equal(out.length,1);assert.equal(out[0].contextWindow,8000);
 assert.equal(out[0].pointRates.inputRate,'1');assert.deepEqual(out[0].tasks,['chat']);
 assert.deepEqual(models[0].tasks,[]);
 assert.deepEqual(backfillModels(models,providers[1],['one'],hints),[]);
});
