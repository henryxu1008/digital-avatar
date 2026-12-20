import test from 'node:test';
import assert from 'node:assert/strict';
import {generateMedia} from '../src/media-client.ts';
import {validMediaBilling} from '../src/media-billing.ts';
import {mediaEndpointIssue,mediaRequestDestination} from '../src/media-protocols.ts';
import {seedStore} from '../src/identity.ts';
const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const billing=protocol=>({scope:'external',protocol,endpoint:'https://provider.example.com',rates:{'image-generation':'2'}});
const generate=b=>generateMedia(b,'image-model','image-generation','教学示意图',1,'secret-key',new AbortController().signal);

test('base addresses show the actual destination and reject duplicate paths',()=>{
 assert.equal(mediaRequestDestination('grsai-image','https://provider.example.com/v1/'),'https://provider.example.com/v1/api/generate');
 assert.equal(mediaRequestDestination('openai-image','https://provider.example.com/v1/'),'https://provider.example.com/v1/images/generations');
 assert.equal(mediaRequestDestination('gateway','https://provider.example.com/'),'https://provider.example.com/jobs');
 assert.ok(mediaEndpointIssue('openai-image','https://provider.example.com/v1/images/generations'));
 assert.ok(mediaEndpointIssue('grsai-image','https://provider.example.com/v1/api'));
 assert.equal(mediaEndpointIssue('grsai-image','https://provider.example.com/v1'),'');
});

test('protocol capability and image options are validated',()=>{
 const m={...seedStore().models[0],inputs:['text'],outputs:['image'],tasks:['image-generation']};
 assert.equal(validMediaBilling(m,billing('grsai-image')),true);
 assert.equal(validMediaBilling(m,{...billing('grsai-image'),imageOptions:{size:'16:9',quality:'auto'}}),true);
 assert.equal(validMediaBilling(m,{...billing('grsai-image'),imageOptions:{size:'../bad'}}),false);
 assert.equal(validMediaBilling(m,{...billing('grsai-image'),rates:{'speech-synthesis':'1'}}),false);
 assert.equal(validMediaBilling(m,{...billing('grsai-image'),endpoint:'https://provider.example.com/v1/api/generate'}),false);
});
test('native image generation polls and downloads without forwarding credentials',async()=>{
 const old=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,options)=>{
  calls.push({url:String(url),options});
  if(calls.length===1)return Response.json({id:'job-1',status:'processing'});
  if(calls.length===2)return Response.json({id:'job-1',status:'succeeded',results:[{url:'https://files.example.com/image.png?signature=abc'}]});
  return new Response(png,{headers:{'content-type':'image/png'}});
 };
 try{
  const r=await generate({...billing('grsai-image'),endpoint:'https://provider.example.com/v1',imageOptions:{size:'16:9',quality:'auto'}});
  assert.equal(r.units,1);assert.equal(r.blob.type,'image/png');
  assert.equal(calls[0].url,'https://provider.example.com/v1/api/generate');
  assert.deepEqual(JSON.parse(calls[0].options.body),{model:'image-model',prompt:'教学示意图',images:[],aspectRatio:'16:9',quality:'auto',replyType:'json'});
  assert.equal(calls[1].url,'https://provider.example.com/v1/api/result?id=job-1');
  assert.equal(calls[1].options.headers.Authorization,'Bearer secret-key');
  assert.equal(calls[2].options.headers,undefined);assert.equal(calls[2].options.credentials,'omit');
 }finally{globalThis.fetch=old}
});
test('compatible image URL and base64 responses work and unsafe URLs are rejected',async()=>{
 const old=globalThis.fetch;let calls=0,url='https://files.example.com/image.png';
 globalThis.fetch=async(_url,options)=>{
  calls++;return calls===1?Response.json({data:[{url}]}):new Response(png);
 };
 try{
  assert.equal((await generate({...billing('openai-image'),endpoint:'https://provider.example.com/v1'})).blob.type,'image/png');
  for(const unsafe of ['http://localhost/image.png','https://127.0.0.1/image.png','https://user:pass@files.example.com/a','https://example.internal/a']){
   calls=0;url=unsafe;await assert.rejects(()=>generate(billing('openai-image')),/图片地址/);assert.equal(calls,1);
  }
  globalThis.fetch=async()=>Response.json({data:[{b64_json:png.toString('base64')}]});
  assert.equal((await generate(billing('openai-image'))).blob.type,'image/png');
 }finally{globalThis.fetch=old}
});
test('native failures do not return or bill an image',async()=>{
 const old=globalThis.fetch;
 globalThis.fetch=async()=>Response.json({status:'failed'});
 try{await assert.rejects(()=>generate(billing('grsai-image')),/生成失败/)}
 finally{globalThis.fetch=old}
});

