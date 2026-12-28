import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readPersistedStore} from './persisted-store.mjs';
import {createChatFixture} from './chat-stream-fixture.mjs';
import {activeUser,saveCourseQA,SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const store=legacySeedStore();
const model={id:99,provider:'OpenAI',name:'fixture',enabled:true,
 connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}};
store.models=[model];
store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
const seed=saveCourseQA(store,activeUser(store,'T001'),1,{scope:'course',question:'什么是智能体？',answer:'智能体依据目标执行任务。',tags:[],enabled:true});
const config={modelId:model.id,model:model.name,revision:1,enabled:true,...model.pointRates};
const {server,calls,call}=await createChatFixture(config,'node_modules/.vite-student-stream');
let browser;
try{
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch();
 const page=await browser.newPage(),errors=[];
 page.setDefaultNavigationTimeout(120000);
 page.on('pageerror',error=>errors.push(error.message));
 page.on('dialog',dialog=>dialog.accept());
 await page.route(url=>url.origin!==origin,route=>route.abort());
 await page.addInitScript(({seed,key,session})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed));
  sessionStorage.setItem(session,'S001');
 },{seed,key:STORE_KEY,session:SESSION_KEY});
 const input=page.getByLabel('学习问题'),preview=page.locator('.wb-chat .chat-stream-preview');
 const button=name=>page.getByRole('button',{name,exact:true});
 const stored=()=>readPersistedStore(page);
 async function ask(question){
  await input.fill(question);
  const request=await call(()=>button('发送').click());
  assert.equal(request.body.action,'course-ai-chat');
  assert.match(request.accept,/text\/event-stream/);
  assert.equal(JSON.parse(request.body.input).question,question);
  return request;
 }
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
 const first='智能体是怎样工作的？',second='智能体如何感知环境？';
 const interrupted=await ask(first);
 interrupted.delta('中断前的回答');
 await preview.filter({hasText:'中断前的回答'}).waitFor();
 assert.equal(JSON.stringify(await stored()).includes('中断前的回答'),false);
 const cancel=await call(()=>button('停止等待').click());
 cancel.done({cancelRequested:true});
 assert.equal(cancel.body.action,'chat-stream-control');
 assert.equal(cancel.body.chatAction,'course-ai-chat');
 assert.equal(cancel.body.streamControl,'cancel');
 assert.equal(cancel.body.id,interrupted.body.id);
 await button('发送').waitFor({timeout:5000});
 // The stop button shares the submit button's position. The same click must not resubmit.
 assert.deepEqual(calls.map(b=>b.streamControl||'ask'),['ask','cancel']);
 assert.equal(await input.inputValue(),first);
 assert.equal(await preview.count(),0);
 assert.equal((await stored()).personal.S001.points,seed.personal.S001.points);

 const started=await ask(second);
 const prefix='智能体感知环境',suffix='，并根据目标采取行动。';
 started.delta(prefix);
 await preview.filter({hasText:prefix}).waitFor();
 const resume=await call(started.interrupt);
 assert.equal(resume.body.action,'chat-stream-control');
 assert.equal(resume.body.chatAction,'course-ai-chat');
 assert.equal(resume.body.streamControl,'resume');
 assert.equal(resume.body.id,started.body.id);
 assert.equal(resume.body.streamOffset,prefix.length);
 resume.delta(suffix);
 await preview.filter({hasText:suffix}).waitFor();
 assert.equal(await preview.textContent(),prefix+suffix);
 const result={model:model.name,inputTokens:1000,outputTokens:500,
  text:JSON.stringify({answer:prefix+suffix+'[Q1]',citations:['Q1'],insufficient:false})};
 resume.done(result);
 await page.locator('.study-answer-card').getByText('引用来源').waitFor();
 const saved=await stored();
 assert.equal(saved.personal.S001.points,seed.personal.S001.points-2);
 assert.deepEqual(saved.tokenUsage.map(row=>row.id),[started.body.id]);
 assert.deepEqual(saved.personal.S001.courseChats.filter(chat=>chat.modelUsage).map(chat=>chat.q),[second]);
 assert.equal(saved.personal.S001.courseChats.at(-1).aiSources[0].kind,'qa');

 // A page refresh loses all React state. Retrying must address the same receipt.
 const third='举例说明智能体的工作过程';
 const lost=await ask(third);
 lost.delta('尚未收到回执');
 await preview.filter({hasText:'尚未收到回执'}).waitFor();
 await page.reload();
 const replay=await ask(third);
 assert.equal(replay.body.id,lost.body.id);
 replay.done(result);
 await page.locator('.study-answer-card').getByText('引用来源').nth(1).waitFor();
 const recovered=await stored();
 assert.equal(recovered.personal.S001.points,seed.personal.S001.points-4);
 assert.deepEqual(recovered.tokenUsage.map(row=>row.id),[lost.body.id,started.body.id]);
 assert.deepEqual(calls.map(b=>b.streamControl||'ask'),['ask','cancel','ask','resume','ask','ask']);
 assert.deepEqual(errors,[]);
 console.log('Course streaming stop, resume, citations and receipt recovery passed');
}finally{await browser?.close();await server.close()}
