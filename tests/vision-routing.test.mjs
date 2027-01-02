import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {describeVisionImage,verifyVisionTransport,estimateVisionInputTokens} from '../server/vision-input.ts';
import {authorizeVisionRoute,availableVisionModels} from '../server/vision-routing.mjs';
import {sendMessageSchema} from '../shared/conversation-api.ts';
import {png,jpeg,webp,badCrcPng,badPixelsPng,animatedPng,animatedWebp} from './vision-images-fixture.mjs';

test('vision transport checks the actual image and binds its hash and dimensions',async()=>{
 const expected={sha256:createHash('sha256').update(png).digest('hex'),size:png.length,mime:'image/png',width:1,height:1};
 assert.deepEqual(await describeVisionImage(png,'image/png'),expected);
 const image={...expected,base64:png.toString('base64')};
 assert.deepEqual(await verifyVisionTransport(image,expected),image);
 await assert.rejects(describeVisionImage(png,'image/jpeg'),{status:400});
 await assert.rejects(describeVisionImage(png.subarray(0,-12),'image/png'),{status:400});
 await assert.rejects(describeVisionImage(Buffer.alloc(5*1024*1024+1),'image/png'),{status:400});
 await assert.rejects(verifyVisionTransport({...image,width:2},expected),{status:400});
 await assert.rejects(verifyVisionTransport({...image,base64:image.base64+'\n'},expected),{status:400});
 await assert.rejects(verifyVisionTransport(image,{...expected,sha256:'0'.repeat(64)}),{status:400});
 await assert.rejects(verifyVisionTransport(image,{...expected,url:'https://untrusted.invalid/'}),{status:400});
 // Reservation depends only on decoded dimensions, not file padding/encoding.
 assert.equal(estimateVisionInputTokens({...expected,size:4*1024*1024}),estimateVisionInputTokens(expected));
 assert.ok(estimateVisionInputTokens({...expected,width:4096,height:4096})>estimateVisionInputTokens(expected));
});
test('JPEG and WebP decoding verifies actual pixel data and format; CRC, truncated and animated originals fail closed',async()=>{
 for(const [data,mime,width,height] of [[jpeg,'image/jpeg',2,3],[webp,'image/webp',10,8]]){
  const descriptor=await describeVisionImage(data,mime);
  assert.equal(descriptor.width,width);assert.equal(descriptor.height,height);
  assert.deepEqual(await verifyVisionTransport({...descriptor,base64:data.toString('base64')},descriptor),{...descriptor,base64:data.toString('base64')});
  await assert.rejects(describeVisionImage(data.subarray(0,-1),mime),{status:400});
 }
 await assert.rejects(describeVisionImage(Buffer.concat([jpeg,jpeg]),'image/jpeg'),{status:400});
 for(const [data,mime] of [[badCrcPng,'image/png'],[badPixelsPng,'image/png'],[animatedPng,'image/png'],[animatedWebp,'image/webp']])
  await assert.rejects(describeVisionImage(data,mime),{status:400});
});
const a={iss:'https://campus.invalid',sub:'S100',role:'学生端'};
const rates={inputRate:'1',outputRate:'2'};
const textModel={id:7,name:'text-model',provider:'registered',enabled:true,inputs:['text'],outputs:['text'],tasks:['chat'],pointRates:rates};
const visualModel={...textModel,id:9,name:'vision-model',inputs:['text','image']};
const slot={...rates,enabled:true,model:'vision-model',revision:2,kind:'cloud-compatible',secret:'ciphertext',
 managedIssuer:createHash('sha256').update(a.iss).digest('hex'),managedFingerprint:'fingerprint'};
const index={ids:[7,9],editor:[textModel,visualModel],revision:3,routing:{scenes:{'通用对话':7},restrictUsers:true,allowedUserIds:[a.sub],
 sensitiveCourseIds:[],automaticRouting:false,capabilityRoutes:{vision:[9]}}};
test('vision uses explicit authoritative capability/rate route and existing user grants',async()=>{
 const req={modelId:9,revision:2};
 assert.equal(authorizeVisionRoute(index,a,req,slot).modality,'image');
 assert.equal(authorizeVisionRoute(index,a,req,{...slot,kind:'anthropic'}).route,'capability');
 assert.equal(authorizeVisionRoute(index,a,req,{...slot,kind:'gemini'}).modelId,9);
 assert.equal(authorizeVisionRoute({...index,routing:{...index.routing,automaticRouting:true,capabilityRoutes:undefined}},a,req,slot).route,'automatic');
 assert.throws(()=>authorizeVisionRoute(index,{...a,sub:'peer'},req,slot),{status:403});
 assert.throws(()=>authorizeVisionRoute(index,a,{...req,courseId:7},slot),{status:403});
 assert.throws(()=>authorizeVisionRoute(index,a,req,{...slot,kind:'local-compatible'}),{status:409});
 assert.throws(()=>authorizeVisionRoute(index,a,req,{...slot,inputRate:'3'}),{status:409});
 assert.throws(()=>authorizeVisionRoute(index,a,req,{...slot,revision:3}),{status:409});
 assert.throws(()=>authorizeVisionRoute(index,a,req,{...slot,managedIssuer:'wrong'}),{status:409});
 assert.throws(()=>authorizeVisionRoute({...index,editor:[textModel]},a,req,slot),{status:409});
 assert.throws(()=>authorizeVisionRoute({...index,editor:[textModel,{...visualModel,inputs:['text']}]},a,req,slot),{status:409});
 const db=async(cmd)=>JSON.stringify(cmd[1].startsWith('platform-models:')?index:slot);
 assert.deepEqual(await availableVisionModels(a,db),[{modelId:9,model:slot.model,revision:2,...rates}]);
 assert.deepEqual(await availableVisionModels({...a,sub:'peer'},db),[]);
});
test('public message accepts only a vision intent and authoritative resource pin, never client image bytes or URLs',()=>{
 const basic={expectedRevision:1,text:'observe',generate:{modelId:9,revision:1,selection:{},vision:true}};
 assert.equal(sendMessageSchema.parse(basic).generate.vision,true);
 for(const bad of [{...basic.generate,vision:'data:image/png;base64,anything'},{...basic.generate,base64:png.toString('base64')},
   {...basic.generate,imageUrl:'https://untrusted.invalid/image'}]){
  assert.equal(sendMessageSchema.safeParse({...basic,generate:bad}).success,false);
 }
});
