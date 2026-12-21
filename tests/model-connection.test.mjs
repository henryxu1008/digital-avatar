import test from 'node:test';
import assert from 'node:assert/strict';
import {validConnection,connectionUrl,connectionScope,connectionIdentity,requestModelConnection,testModelConnection} from '../src/model-connection.ts';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting,resolveModelRoute,routingReferenceIssues,pruneRoutingReferences} from '../src/model-routing.ts';
import {grsaiRegionForModel} from '../src/grsai-products.ts';

test('同一模型可区分部署地址，等价基础地址视为相同',()=>{
 const a={kind:'cloud-compatible',endpoint:'https://EXAMPLE.com:443/v1/'};
 assert.equal(connectionIdentity(a),connectionIdentity({...a,endpoint:'https://example.com/v1'}));
 assert.notEqual(connectionIdentity(a),connectionIdentity({kind:'local-compatible',endpoint:'http://localhost:8000/v1'}));
});

test('失效路由引用可在草稿清理，保留有效设置',()=>{
 const s=seedStore(),m=s.models[0];m.name='test-model';m.enabled=true;m.connection={kind:'ollama',endpoint:'http://localhost:11434'};
 const r={...emptyRouting(),defaultModelId:m.id,scenes:{'课堂答疑':9999},sensitiveCourseIds:[1,9999],allowedUserIds:['S001','missing']};
 assert.equal(routingReferenceIssues(s,r).length,3);
 const cleaned=pruneRoutingReferences(s,r);
 assert.deepEqual(routingReferenceIssues(s,cleaned),[]);assert.equal(cleaned.defaultModelId,m.id);
 assert.deepEqual(cleaned.scenes,{});assert.deepEqual(cleaned.sensitiveCourseIds,[1]);assert.deepEqual(cleaned.allowedUserIds,['S001']);
 assert.equal(r.scenes['课堂答疑'],9999);
});

test('通用云端配置仅在官方地址匹配时支持 Grsai 网关导出',()=>{
 const m={id:1,provider:'Grsai',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://grsaiapi.com/v1'}};
 assert.equal(grsaiRegionForModel(m,'domestic'),'global');
 assert.equal(grsaiRegionForModel({...m,connection:{...m.connection,endpoint:'https://example.com/v1'}},'domestic'),undefined);
 assert.equal(grsaiRegionForModel({...m,provider:'其他供应商'},'domestic'),undefined);
});

test('接入地址区分本地和云端，禁止凭据和查询参数',()=>{
 assert.equal(validConnection({kind:'ollama',endpoint:'http://localhost:11434'}),true);
 assert.equal(validConnection({kind:'local-compatible',endpoint:'http://192.168.1.10:8000/v1'}),true);
 assert.equal(validConnection({kind:'ollama',endpoint:'https://example.com'}),false);
 assert.equal(validConnection({kind:'cloud-compatible',endpoint:'http://example.com/v1'}),false);
 assert.equal(validConnection({kind:'cloud-compatible',endpoint:'https://localhost/v1'}),false);
 assert.equal(validConnection({kind:'local-compatible',endpoint:'http://user:pass@localhost/v1'}),false);
 assert.equal(validConnection({kind:'cloud-compatible',endpoint:'https://example.com/v1?key=secret'}),false);
 assert.equal(connectionUrl({kind:'ollama',endpoint:'http://localhost:11434/'}),'http://localhost:11434/api/chat');
 assert.equal(connectionUrl({kind:'local-compatible',endpoint:'http://localhost:8000/v1/'}),'http://localhost:8000/v1/chat/completions');
});
test('敏感课程只接受明确配置为本地的模型',()=>{
 const s=seedStore(),u=activeUser(s,'S001'),m=s.models[0];
 m.name='test-model';
 s.modelRouting={...emptyRouting(),defaultModelId:m.id,sensitiveCourseIds:[1],localEndpoints:{[m.id]:'http://localhost:8000'}};
 m.connection={kind:'cloud-compatible',endpoint:'https://example.com/v1'};
 assert.match(resolveModelRoute(s,u,'课堂答疑',1).error,/本地/);
 m.connection={kind:'ollama',endpoint:'http://localhost:11434'};
 assert.deepEqual(resolveModelRoute(s,u,'课堂答疑',1),{modelId:m.id,local:true});
});
test('本地测试可无密钥，真实调用缺少用量时拒绝结算',async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async(url,options)=>{assert.equal(url,'http://localhost:11434/api/chat');assert.equal(options.headers.Authorization,undefined);return new Response(JSON.stringify({message:{content:'回复'},prompt_eval_count:3,eval_count:4}))};
  const c={kind:'ollama',endpoint:'http://localhost:11434'};
  assert.equal((await testModelConnection(c,'qwen','' ,'你好')).text,'回复');
  globalThis.fetch=async()=>new Response(JSON.stringify({message:{content:'回复'}}));
  await assert.rejects(testModelConnection(c,'qwen','','你好'),/Token/);
  await assert.rejects(requestModelConnection(c,'qwen','',[{role:'user',content:'你好'}]),/Token/);
 }finally{globalThis.fetch=original}
});
test('外部原生协议转换消息、认证和用量',async()=>{
 const original=globalThis.fetch;
 const messages=[{role:'system',content:'规则'},{role:'user',content:'你好'}];
 try{
  globalThis.fetch=async(url,options)=>{
   assert.equal(url,'https://api.anthropic.com/v1/messages');
   assert.equal(options.headers['x-api-key'],'test-key');
   assert.equal(JSON.parse(options.body).system,'规则');
   return new Response(JSON.stringify({content:[{type:'text',text:'回答'}],usage:{input_tokens:3,output_tokens:4}}));
  };
  const a=await requestModelConnection({kind:'anthropic',endpoint:'https://api.anthropic.com/v1'},'test-model','test-key',messages);
  assert.equal(a.text,'回答');assert.equal(a.outputTokens,4);
  globalThis.fetch=async(url,options)=>{
   assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
   assert.equal(options.headers['x-goog-api-key'],'test-key');
   assert.equal(JSON.parse(options.body).systemInstruction.parts[0].text,'规则');
   return new Response(JSON.stringify({candidates:[{content:{parts:[{thought:true,text:'内部'},{text:'回答'}]}}],usageMetadata:{promptTokenCount:3,candidatesTokenCount:4,thoughtsTokenCount:2}}));
  };
  const g=await requestModelConnection({kind:'gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta'},'gemini-test','test-key',messages);
  assert.equal(g.text,'回答');assert.equal(g.outputTokens,6);
  assert.equal(connectionScope({kind:'ollama'}),'local');
 }finally{globalThis.fetch=original}
});
