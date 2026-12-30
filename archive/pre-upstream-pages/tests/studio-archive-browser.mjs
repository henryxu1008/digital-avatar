import assert from 'node:assert/strict';
import test from 'node:test';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {studioTransfer} from '../src/studio-transfer.ts';
import {createHash} from 'node:crypto';
import {studioDigestInput} from '../shared/studio-batch.mjs';
import {migrateStudio,studioBatches} from '../server/teaching/studio-batch.ts';

const panel=p=>p.getByRole('dialog',{name:'Studio 任务与作品'});
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const click=(p,name)=>button(panel(p),name).click();
const field=(p,name)=>panel(p).getByLabel(name,{exact:true});
const wait=(p,text)=>panel(p).getByText(text,{exact:false}).first().waitFor();

test('Studio reconciles lost replies, edits and authorized generation across two campus devices',async t=>{
 const {pool,origin,login,request,courseId,env}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[],model=[];
 let queue;
 async function open(p){
  await button(p,'Studio 任务与作品').click();
  await panel(p).waitFor();
 }
 async function device(width){
  const context=await browser.newContext({viewport:{width,height:860}});
  await login(context,'T001');
  const p=await context.newPage();
  p.setDefaultTimeout(16000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',req=>{if(req.url().endsWith('/api/skill-gateway')&&req.postData()?.includes('studio-batch'))model.push(req.method())});
  await p.goto(origin+'/teacher/assignments?teaching=campus&course='+courseId,{waitUntil:'domcontentloaded'});
  await open(p);return p;
 }
 try{
  const laptop=await device(1366),phone=await device(390);
  const path='/courses/'+courseId+'/studio';
  const server=async()=> (await request('T001',path+'?tab=work')).data.items;
  await laptop.route('**/api/teaching/v1'+path,async route=>{
   if(route.request().method()!=='POST')return route.fallback();
   assert.equal((await route.fetch()).status(),200);
   await route.abort('connectionreset');
  },{times:1});
  await click(laptop,'新建作品');
  await field(laptop,'作品标题').fill('修订课件');
  await field(laptop,'作品正文').fill('原文');
  await click(laptop,'保存作品');
  await wait(laptop,'待确认操作');
  await panel(laptop).getByRole('alert').first().waitFor();
  await laptop.reload({waitUntil:'domcontentloaded'});
  await open(laptop);await click(laptop,'核对原回执');await wait(laptop,'已核对作品回执');
  assert.equal((await server()).length,1);
  await click(phone,'我的作品');await click(phone,'查看');await wait(phone,'原文');
  assert.ok(await panel(phone).evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await Promise.all([click(laptop,'编辑作品'),click(phone,'编辑作品')]);
  await field(laptop,'作品正文').fill('电脑修订');
  await field(phone,'作品正文').fill('手机草稿');
  await click(laptop,'保存作品');await wait(laptop,'版本 2');
  if(await button(panel(phone),'保存作品').isEnabled())await click(phone,'保存作品');
  await wait(phone,'请对照另一设备的作品');await wait(phone,'电脑修订');
  assert.equal(await field(phone,'作品正文').inputValue(),'手机草稿');
  await click(phone,'已核对，基于当前版本继续');await click(phone,'保存作品');await wait(phone,'版本 3');
  await field(phone,'复习状态').selectOption('已掌握');
  await wait(phone,'版本 3 · 已掌握');
  await click(phone,'上一版本');await wait(phone,'电脑修订');
  await click(laptop,'返回列表');
  const transfer=studioTransfer({id:'artifact',title:'旧工作台闪卡',courseId,materials:['第一章.pdf'],taskId:'old',
   studio:{kind:'记忆闪卡',cards:[{heading:'回忆',text:'验证误差',source:'第一章.pdf',label:'第1页',evidence:'模型评估'}]}},
   {id:'old',courseId,artifactId:'artifact',status:'已完成',template:'课程资料与模型',templateVersion:1,mode:'预习',difficulty:'基础'});
  laptop.once('dialog',d=>d.accept());
  await field(laptop,'导入浏览器作品').setInputFiles({
   name:'studio-browser.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(transfer)),
  });
  await wait(laptop,'旧工作台闪卡');await wait(laptop,'浏览器生成');
  assert.equal((await server()).length,2);
  assert.deepEqual(model,[]);
  // Use the deployed queue and its real PostgreSQL checkpoints. Only the
  // model/wallet boundary is simulated; the HTTP+Redis test covers that layer.
  const note=await request('T001','/resources',{body:{kind:'note',title:'私有原文',text:'模型评估要比较训练误差与验证误差。',
   indexed:true,published:false,links:[],expectedRevision:0}});
  assert.equal(note.status,200,JSON.stringify(note.data));
  await migrateStudio(pool);
  const actor={iss:env.SKILL_SESSION_ISSUER,sub:'T001',role:'教师端',courseIds:[courseId]};
  const responses=[];
  queue=await studioBatches(pool,env.TEACHING_DATABASE_URL,actor.iss,async(_actor,step,verify,lookup)=>{
   if(lookup)return {state:'unknown'};
   await verify();
   const input=JSON.parse(step.input);
   responses.push(input);
   const question={question:'比较哪类误差？',options:['验证误差','大小','类型','范围'],correct:0,
    explanation:'根据记录',source:'D1',evidence:'训练误差与验证误差'};
   return {model:'fixture',inputTokens:1,outputTokens:1,inputRate:'1',outputRate:'1',points:0.002,
    digest:createHash('sha256').update(studioDigestInput(step)).digest('hex'),text:JSON.stringify({questions:[question]})};
  });
  await laptop.route('**/api/skill-gateway',async route=>{
   const message=route.request().postDataJSON();
   if(message.action==='course-ai-available')return route.fulfill({json:{studioBatch:true,
    configs:[{enabled:true,revision:1,model:'fixture',modelId:9,inputRate:'1',outputRate:'1'}]}});
   assert.equal(message.op,'grounded');
   await queue.handle(actor,message);
   await route.abort('connectionreset');
  });
  await click(laptop,'返回列表');
  await click(laptop,'用资源生成');
  await panel(laptop).getByLabel(/平台模型/).selectOption('9');
  await field(laptop,'学习目标').fill('模型评估');
  await panel(laptop).getByLabel(/本次允许使用/).check();
  await panel(laptop).getByLabel(/私有原文/).check();
  laptop.once('dialog',d=>d.accept());
  await click(laptop,'确认生成');
  await panel(laptop).getByRole('alert').first().waitFor();
  await laptop.reload({waitUntil:'domcontentloaded'});
  await open(laptop);await click(laptop,'核对原回执');
  await wait(laptop,'比较哪类误差？');
  await click(phone,'返回列表');await click(phone,'后台任务');
  await wait(phone,'已完成 1/1');await click(phone,'查看');
  await wait(phone,'比较哪类误差？');
  assert.equal(responses.length,1);
  assert.equal(responses[0].sources[0].material,'私有原文');
  const roster=teachingSnapshot(2);
  roster.classes[0].teacherIds=['T002'];
  roster.courses[0].teacherIds=['T002'];
  await replaceRoster(pool,roster);
  assert.equal((await request('T001',path+'?tab=work')).status,404);
  assert.deepEqual(model,['POST']);assert.deepEqual(errors,[]);
 }catch(e){
  for(const c of browser.contexts())for(const p of c.pages())
   t.diagnostic((await p.locator('body').innerText().catch(()=>'')).slice(0,800));
  t.diagnostic(JSON.stringify(errors));throw e;
 }finally{await queue?.close()}
});
