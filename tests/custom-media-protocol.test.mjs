import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultCustomMedia,validCustomMedia,customMediaSupports,readCustomMediaPath} from '../src/custom-media-protocol.ts';
import {generateMedia} from '../src/media-client.ts';
import {validMediaBilling} from '../src/media-billing.ts';

test('自定义映射限制危险字段和不支持的用途',()=>{
 const c=defaultCustomMedia();
 assert.equal(validCustomMedia(c),true);
 for(const patch of [{modelField:'prompt'},{promptField:'apiKey'},{dataPath:'__proto__.x'},{dataPath:'a..b'},{auth:'unknown'}])
  assert.equal(validCustomMedia({...c,...patch}),false);
 assert.equal(customMediaSupports({...c,output:'image-url'},'video-generation'),false);
 assert.equal(customMediaSupports({...c,unitsPath:''},'speech-synthesis'),false);
 assert.equal(readCustomMediaPath({data:[{value:42}]},'data.0.value'),42);
 assert.equal(readCustomMediaPath({},'constructor'),undefined);
});
test('自定义 JSON 请求使用映射字段、鉴权和实际时长',async()=>{
 const old=globalThis.fetch;let sent;
 const custom={...defaultCustomMedia(),auth:'api-key',modelField:'engine',promptField:'input',taskField:'',unitsField:'duration',dataPath:'result.file',mimePath:'result.mime',unitsPath:'usage.seconds'};
 const billing={scope:'external',protocol:'custom-json',endpoint:'https://example.com/v1',paths:{create:'/render'},custom,parameters:{seed:42},rates:{'speech-synthesis':'2'}};
 assert.equal(validMediaBilling({inputs:['text'],outputs:['audio'],tasks:['speech-synthesis']},billing),true);
 globalThis.fetch=async(url,options)=>{sent={url,options};return Response.json({result:{file:'UklGRgAAAABXQVZF',mime:'audio/wav'},usage:{seconds:3}})};
 try{
  const result=await generateMedia(billing,'voice','speech-synthesis','你好',5,'secret',new AbortController().signal);
  assert.equal(sent.url,'https://example.com/v1/render');
  assert.equal(sent.options.headers['X-API-Key'],'secret');
  assert.deepEqual(JSON.parse(sent.options.body),{seed:42,engine:'voice',input:'你好',duration:5});
  assert.equal(result.units,3);assert.equal(result.extension,'wav');
  await assert.rejects(()=>generateMedia({...billing,custom:{...custom,unitsPath:''}},'voice','speech-synthesis','你好',5,'secret',new AbortController().signal),/自定义协议/);
 }finally{globalThis.fetch=old}
});

test('多用途须有用途字段，扩展参数不能覆盖映射',()=>{
 const model={inputs:['text'],outputs:['image','audio'],tasks:['image-generation','speech-synthesis']};
 const billing={scope:'external',protocol:'custom-json',endpoint:'https://example.com/v1',custom:defaultCustomMedia(),rates:{'image-generation':'2','speech-synthesis':'1'}};
 assert.equal(validMediaBilling(model,billing),false);
 assert.equal(validMediaBilling(model,{...billing,custom:{...billing.custom,taskField:'taskType'}}),true);
 assert.equal(validMediaBilling(model,{...billing,custom:{...billing.custom,taskField:'taskType'},parameters:{prompt:'override'}}),false);
 assert.equal(validMediaBilling(model,{...billing,rates:{'image-generation':'2'},parameters:{seed:42}}),true);
});
