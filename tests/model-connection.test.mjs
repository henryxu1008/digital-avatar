import test from 'node:test';
import assert from 'node:assert/strict';
import {validConnection,connectionUrl,requestModelConnection,testModelConnection} from '../src/model-connection.ts';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting,resolveModelRoute} from '../src/model-routing.ts';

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
 s.modelRouting={...emptyRouting(),defaultModelId:m.id,sensitiveCourseIds:[1],localEndpoints:{[m.id]:'http://localhost:8000'}};
 m.connection={kind:'cloud-compatible',endpoint:'https://example.com/v1'};
 assert.match(resolveModelRoute(s,u,'课堂答疑',1).error,/本地/);
 m.connection={kind:'ollama',endpoint:'http://localhost:11434'};
 assert.deepEqual(resolveModelRoute(s,u,'课堂答疑',1),{modelId:m.id,local:true});
});
test('本地测试可无密钥，真实调用缺少用量时拒绝结算',async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async(url,options)=>{assert.equal(url,'http://localhost:11434/api/chat');assert.equal(options.headers.Authorization,undefined);return new Response(JSON.stringify({message:{content:'回复'}}))};
  const c={kind:'ollama',endpoint:'http://localhost:11434'};
  assert.equal((await testModelConnection(c,'qwen','' ,'你好')).text,'回复');
  await assert.rejects(requestModelConnection(c,'qwen','',[{role:'user',content:'你好'}]),/Token/);
 }finally{globalThis.fetch=original}
});
