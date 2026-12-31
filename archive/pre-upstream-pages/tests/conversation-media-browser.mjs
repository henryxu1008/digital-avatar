import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {teachingTestServer} from './teaching-test-server.mjs';
import {decodeMediaResult} from '../src/media-client.ts';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';

// Use the production media decoder and disposable P2 original storage.
// The bytes stand in for previously generated files, never provider calls.
function sampleAudio(){
 const file=Buffer.alloc(844,128);
 file.write('RIFF',0);file.writeUInt32LE(836,4);file.write('WAVEfmt ',8);
 file.writeUInt32LE(16,16);file.writeUInt16LE(1,20);file.writeUInt16LE(1,22);
 file.writeUInt32LE(8000,24);file.writeUInt32LE(8000,28);file.writeUInt16LE(1,32);file.writeUInt16LE(8,34);
 file.write('data',36);file.writeUInt32LE(800,40);
 return file;
}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const wav=sampleAudio();

test('campus conversation previews exact media bytes, honors retraction and reads only the pinned local voice',async t=>{
 const {origin,env,login,pool,request,restart}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 env.P3_TEST_MODEL='true';
 await restart();
 const actor={iss:env.SKILL_SESSION_ISSUER,sub:'S001',role:'学生端',courseIds:[]};
 const call=async(path,body)=>{
  const response=await request(actor.sub,path,{body});
  assert.equal(response.status,200,path+' '+JSON.stringify(response.data).slice(0,250));
  return response.data;
 };
 async function save(kind,title,fields){
  const result=await call('/resources',{kind,title,text:'',expectedRevision:0,links:[],indexed:false,published:false,...fields});
  return {resourceId:result.resourceId,revision:result.revision};
 }
 async function archive(data,mime,task){
  const result=decodeMediaResult({dataBase64:data.toString('base64'),mime,units:1},task,1);
  const bytes=Buffer.from(await result.blob.arrayBuffer());
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const name='output.'+result.extension;
  const {fileId}=await beginResourceFile(pool,actor,randomUUID(),{name,size:bytes.length,sha256,purpose:'workspace'});
  await putResourcePart(pool,actor,fileId,0,sha256,bytes);
  await completeResourceFile(pool,actor,fileId);
  return save('workspace',name,{fileId});
 }
 const image=await archive(png,'image/png','image-generation');
 const audio=await archive(wav,'audio/wav','speech-synthesis');
 const voice=await save('voice','测试音色',{text:'Local A'});
 const title='校园媒体归档';
 const {conversationId}=await call('/conversations',{title,participants:[]});
 const room='/conversations/'+conversationId;
 const {taskId}=await call(room+'/messages',{expectedRevision:1,text:'分身朗读测试',attachments:[image,audio],
  generate:{modelId:91,revision:1,selection:{voice}}});
 let task;
 for(let i=0;i<120;i++){
  task=await call('/conversation-tasks/'+taskId);
  if(!['queued','running'].includes(task.status))break;
  await delay(150);
 }
 assert.equal(task.status,'completed',JSON.stringify(task));
 assert.equal((await request('S002',room)).status,404);
 // Push this exchange outside the latest page. Media checks must re-read
 // its original page rather than assuming the latest 50 messages contain it.
 const latest=await call(room);
 for(let i=0;i<50;i++)await call(room+'/messages',{expectedRevision:latest.room.revision+i,text:'后续记录 '+i});
 const cursor=(await call(room)).previousBefore;
 assert.equal(cursor,latest.room.revision+1);
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await login(context,actor.sub);
 const page=await context.newPage();
 const unexpected=[];
 page.on('request',req=>{if(req.method()==='POST')unexpected.push(new URL(req.url()).pathname)});
 await page.addInitScript(()=>{
  window.spoken=[];
  Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class{constructor(text){this.text=text}}});
  Object.defineProperty(window,'speechSynthesis',{value:{
   getVoices:()=>[{name:'Local A',voiceURI:'remote',localService:false},{name:'Local A',voiceURI:'local',localService:true}],
   speak(value){window.spoken.push([value.voice.voiceURI,value.text]);value.onend()},
   cancel(){},
  }});
 });
 await page.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded'});
 const btn=name=>page.getByRole('button',{name,exact:true});
 await btn('会话与智能体').click();
 await page.getByRole('button',{name:new RegExp(title)}).click();
 await btn('查看更早消息').click();
 const log=page.getByRole('log',{name:'消息记录'});
 const verify=async(n,tag,name,bytes)=>{
  await btn('预览图片或音频 '+n).click();
  const media=log.locator(tag+'[src^="blob:"]');
  await media.waitFor();
  assert.equal(await media.getAttribute(tag==='img'?'alt':'aria-label'),name);
  const copy=await media.evaluate(async el=>Array.from(new Uint8Array(await (await fetch(el.src)).arrayBuffer())));
  assert.deepEqual(Buffer.from(copy),bytes);
  await btn('关闭媒体预览').click();
  await media.waitFor({state:'detached'});
 };
 await verify(1,'img','output.png',png);
 await verify(2,'audio','output.wav',wav);
 assert.deepEqual(await page.evaluate(()=>window.spoken),[]);
 await btn('本机离线朗读').click();
 await page.waitForFunction(()=>window.spoken.length===1);
 assert.deepEqual(await page.evaluate(()=>window.spoken),[['local','第一段第二段已完成']]);
 await page.route('**/resources/'+image.resourceId+'/content?*',async route=>{
  const response=await route.fetch();
  assert.equal(response.status(),200);
  await call('/resources/'+image.resourceId+'/archive',{expectedRevision:1});
  await route.fulfill({response});
 },{times:1});
 await btn('预览图片或音频 1').click();
 await log.getByRole('alert').first().waitFor();
 assert.equal(await log.locator('img').count(),0);
 await call('/resources/'+voice.resourceId+'/archive',{expectedRevision:1});
 await btn('刷新会话').click();
 await btn('本机离线朗读').waitFor({state:'detached'});
 assert.equal((await call(room+'?before='+cursor)).messages.at(-1).redacted,true);
 assert.deepEqual(unexpected,[]);
});
