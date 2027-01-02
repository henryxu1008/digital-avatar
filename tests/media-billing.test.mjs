import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {validMediaBilling,mediaPoints,mediaSpendIssue,mediaAccessIssue,mediaSignature,settleMedia,recordManagedMedia} from '../src/media-billing.ts';
import {decodeMediaResult,generateMedia} from '../src/media-client.ts';

function fixture(){
 const s=seedStore(),m=s.models[0];
 Object.assign(m,{enabled:true,inputs:['text'],outputs:['image','audio','video'],tasks:['image-generation','speech-synthesis','video-generation'],
  mediaBilling:{scope:'external',protocol:'gateway',endpoint:'https://example.com/media',rates:{'image-generation':'2','speech-synthesis':'0.1','video-generation':'0.5'}}});
 return {s,m};
}
const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
test('媒体费率、范围和余额校验',()=>{
 const {s,m}=fixture();
 assert.equal(validMediaBilling(m,m.mediaBilling),true);
 assert.equal(validMediaBilling(m,{...m.mediaBilling,endpoint:'http://example.com'}),false);
 assert.equal(validMediaBilling(m,{...m.mediaBilling,protocol:'openai-image'}),false);
 assert.equal(mediaPoints('0.1',7),0.7);
 assert.equal(mediaSpendIssue(s,'T001',m,'image-generation',1,'生成图片'),undefined);
 assert.ok(mediaSpendIssue(s,'T001',m,'video-generation',121,'生成视频'));
 assert.equal(mediaSpendIssue(s,'S001',m,'image-generation',1,'生成图片'),undefined);
 assert.ok(mediaSpendIssue(s,'A001',m,'image-generation',1,'生成图片'));
});
test('媒体结算保留费率，拒绝重复、变价和超量',()=>{
 const {s,m}=fixture(),attachment={id:'file',name:'a.png',type:'image/png',size:12},signature=mediaSignature(m);
 const next=settleMedia(s,'T001',m.id,'image-generation',1,1,'生成图片',signature,attachment,'job');
 assert.equal(next.mediaUsage[0].points,2);
 assert.equal(next.personal.T001.points,s.personal.T001.points-2);
 assert.equal(settleMedia(next,'T001',m.id,'image-generation',1,1,'生成图片',signature,attachment,'job'),next);
 const studentSettlement=settleMedia(s,'S001',m.id,'image-generation',1,1,'生成图片',signature,attachment,'student-job');
 assert.notEqual(studentSettlement,s);
 assert.equal(studentSettlement.mediaUsage[0].userId,'S001');
 assert.equal(settleMedia(s,'T001',m.id,'video-generation',5,6,'生成视频',signature,attachment,'other'),s);
 const changed={...s,models:s.models.map(x=>x.id===m.id?{...x,name:'changed'}:x)};
 assert.equal(settleMedia(changed,'T001',m.id,'image-generation',1,1,'生成图片',signature,attachment,'job'),changed);
});

test('托管语音和百炼媒体按服务器回执记产物，远端模式不读写本地积分，演示保留一次扣款',()=>{
 const {s,m}=fixture();
 const stale={...s,personal:{...s.personal,T001:{...s.personal.T001,points:0,ledger:[]}}};
 assert.match(mediaSpendIssue(stale,'T001',m,'image-generation',1,'生成图片'),/积分不足/);
 assert.equal(mediaSpendIssue(stale,'T001',m,'image-generation',1,'生成图片',true),undefined);
 for(const task of ['image-generation','video-generation','speech-synthesis']){
  const usage={id:'receipt-'+task,userId:'T001',modelId:m.id,modelName:m.name,provider:m.provider,task,points:2,
   units:1,rate:'2',time:new Date().toISOString(),attachment:{id:'file',name:'result',type:'image/png',size:12}};
  const next=recordManagedMedia(stale,usage,true);
  assert.equal(next.personal,stale.personal);
  assert.equal(next.mediaUsage[0],usage);
  assert.equal(recordManagedMedia(next,usage,true),next);
  const demo=recordManagedMedia(s,usage,false);
  assert.equal(demo.personal.T001.points,s.personal.T001.points-2);
  assert.equal(recordManagedMedia(demo,usage,false),demo);
  const revoked={...s,modelRouting:{...s.modelRouting,restrictUsers:true,allowedUserIds:[]}};
  assert.equal(recordManagedMedia(revoked,usage,true),revoked);
 }
});

test('白名单撤销后立即禁止调用和结算',()=>{
 const {s,m}=fixture(),signature=mediaSignature(m);
 const restricted={...s,modelRouting:{...s.modelRouting,restrictUsers:true,allowedUserIds:['T001']}};
 assert.equal(mediaAccessIssue(restricted,'S001'),'未列入模型调用白名单。');
 assert.equal(mediaAccessIssue(restricted,'T001'),undefined);
 assert.equal(mediaSpendIssue(restricted,'S001',m,'image-generation',1,'生成图片'),'未列入模型调用白名单。');
 assert.equal(settleMedia(restricted,'S001',m.id,'image-generation',1,1,'生成图片',signature,{id:'file',name:'a.png',type:'image/png',size:12},'job'),restricted);
});
test('网关任务轮询与文件格式验证',async()=>{
 const {m}=fixture(),old=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,options)=>{
  calls.push([url,options]);
  return Response.json(calls.length===1?{status:'running',id:'job_1'}:{status:'succeeded',result:{mime:'image/png',dataBase64:png,units:1}});
 };
 try{
  const result=await generateMedia(m.mediaBilling,m.name,'image-generation','生成图片',1,'test-key',new AbortController().signal);
  assert.equal(result.units,1);assert.equal(result.blob.type,'image/png');
  assert.equal(calls[0][0],'https://example.com/media/jobs');assert.equal(calls[1][0],'https://example.com/media/jobs/job_1');
  assert.throws(()=>decodeMediaResult({mime:'video/mp4',dataBase64:png,units:1},'image-generation',1));
  assert.throws(()=>decodeMediaResult({mime:'image/png',dataBase64:'AAAA',units:1},'image-generation',1));
 }finally{globalThis.fetch=old}
});
test('兼容语音接口返回 WAV，音色和请求地址正确',async()=>{
 const {m}=fixture(),old=globalThis.fetch;
 const billing={scope:'external',protocol:'openai-speech',endpoint:'https://example.com/v1',voice:'alloy',rates:{'speech-synthesis':'0.1'}};
 assert.equal(validMediaBilling(m,billing),true);
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://example.com/v1/audio/speech');
  assert.equal(JSON.parse(options.body).voice,'alloy');
  return new Response(Buffer.from('RIFF0000WAVE'));
 };
 try{const r=await generateMedia(billing,'voice-model','speech-synthesis','你好',5,'key',new AbortController().signal);assert.equal(r.blob.type,'audio/wav');assert.equal(r.units,undefined)}
 finally{globalThis.fetch=old}
});

test('school students and teachers cannot spend locally or record a private generated image as a campus receipt',()=>{
 const {s,m}=fixture();
 s.school={school:'fixture',userId:'S001',role:'学生端'};
 const attachment={id:'file',name:'a.png',size:9,type:'image/png'};
 for(const userId of ['S001','T001']){
  assert.match(mediaSpendIssue(s,userId,m,'image-generation',1,'创建图片'),/学校/);
  assert.equal(settleMedia(s,userId,m.id,'image-generation',1,1,'创建图片',mediaSignature(m),attachment,'id'),s);
  assert.equal(recordManagedMedia(s,{id:'id',points:1,userId,attachment},true),s);
 }
});
