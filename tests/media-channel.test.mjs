import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMediaParameters,validMediaParameters,mediaRoleAllowed,imageChoicesFromText,imageChoiceAllowed,validMediaPaths} from '../src/media-channel.ts';
import {validMediaBilling,mediaSpendIssue} from '../src/media-billing.ts';
import {generateMedia} from '../src/media-client.ts';
import {seedStore} from '../src/identity.ts';

test('扩展参数只接受普通标量且保护平台字段',()=>{
 assert.deepEqual(parseMediaParameters('{"seed":123,"style":"natural","enhance":true}'),{seed:123,style:'natural',enhance:true});
 for(const input of ['{"model":"other"}','{"apiKey":"secret"}','{"n":20}','{"x":{}}','[]','bad'])assert.equal(parseMediaParameters(input),undefined);
 assert.equal(validMediaParameters(JSON.parse('{"__proto__":"x"}')),false);
});
test('演示教学媒体可用于师生，显式角色限制仍生效',()=>{
 const s=seedStore(),m=s.models[0];
 Object.assign(m,{enabled:true,inputs:['text'],outputs:['image'],tasks:['image-generation'],
  mediaBilling:{scope:'external',protocol:'openai-image',endpoint:'https://example.com/v1',roles:['学生端'],rates:{'image-generation':'2'}}});
 assert.equal(mediaRoleAllowed(undefined,'教师端'),true);
 assert.equal(mediaRoleAllowed(m.mediaBilling.roles,'教师端'),false);
 assert.equal(validMediaBilling(m,{...m.mediaBilling,roles:[]}),false);
 assert.equal(mediaSpendIssue(s,'S001',m,'image-generation',1,'教学图片'),undefined);
 assert.match(mediaSpendIssue(s,'T001',m,'image-generation',1,'教学图片'),/无权/);
 m.mediaBilling.roles=['教师端'];
 assert.equal(mediaSpendIssue(s,'T001',m,'image-generation',1,'教学图片'),undefined);
});
test('图片选项仅允许管理员公布的值',()=>{
 const choices=imageChoicesFromText('1024x1024, 1536x1024','auto, high');
 assert.ok(choices);assert.equal(imageChoiceAllowed(choices,'1536x1024','high'),true);
 assert.equal(imageChoiceAllowed(choices,'4096x4096','high'),false);
 assert.equal(imageChoicesFromText('../bad','auto'),undefined);
 assert.equal(imageChoicesFromText('1024x1024,1024x1024',''),undefined);
});
test('自定义路径限制在基础地址内并验证查询模板',()=>{
 assert.equal(validMediaPaths({create:'/v2/render',result:'/v2/tasks/{id}'},true,false),true);
 for(const create of ['//other.example','/../secret','/a?key=x','https://other.example'])assert.equal(validMediaPaths({create},true,false),false);
 assert.equal(validMediaPaths({result:'/tasks/no-id'},true,false),false);
 assert.equal(validMediaPaths({create:'/render'},false,true),false);
});
test('自建网关使用配置的生成与查询路径',async()=>{
 const old=globalThis.fetch,urls=[];
 globalThis.fetch=async(url)=>{urls.push(String(url));return Response.json(urls.length===1?{status:'running',id:'a1'}:{status:'succeeded',result:{mime:'image/png',dataBase64:'iVBORw0KGgoAAAAA',units:1}})};
 try{
  await generateMedia({scope:'external',protocol:'gateway',endpoint:'https://example.com/api',paths:{create:'/render',result:'/tasks/{id}'},rates:{'image-generation':'1'}},'model','image-generation','示例',1,'key',new AbortController().signal);
  assert.deepEqual(urls,['https://example.com/api/render','https://example.com/api/tasks/a1']);
 }finally{globalThis.fetch=old}
});
test('扩展参数传入请求且不能覆盖模型和生成数量',async()=>{
 const old=globalThis.fetch;let body;
 globalThis.fetch=async(_url,options)=>{body=JSON.parse(options.body);return Response.json({data:[{b64_json:'iVBORw0KGgoAAAAA'}]})};
 try{
  const b={scope:'external',protocol:'openai-image',endpoint:'https://example.com/v1',parameters:{seed:123},rates:{'image-generation':'2'}};
  await generateMedia(b,'my-model','image-generation','教学图片',1,'key',new AbortController().signal);
  assert.equal(body.seed,123);assert.equal(body.model,'my-model');assert.equal(body.n,1);
  await assert.rejects(()=>generateMedia({...b,parameters:{n:20}},'my-model','image-generation','教学图片',1,'key',new AbortController().signal),/参数无效/);
 }finally{globalThis.fetch=old}
});
test('媒体服务响应按声明长度和实际流量限制大小',async()=>{
 const old=globalThis.fetch,b={scope:'external',protocol:'openai-speech',endpoint:'https://example.com/v1',voice:'alloy',rates:{'speech-synthesis':'1'}};
 const send=()=>generateMedia(b,'voice','speech-synthesis','朗读',5,'key',new AbortController().signal);
 try{
  globalThis.fetch=async()=>new Response('x',{headers:{'content-length':String(11*1024*1024)}});
  await assert.rejects(send,/超过大小限制/);
  let cancelled=false;
  globalThis.fetch=async()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(10*1024*1024+1))},cancel(){cancelled=true}}));
  await assert.rejects(send,/超过大小限制/);assert.equal(cancelled,true);
 }finally{globalThis.fetch=old}
});
