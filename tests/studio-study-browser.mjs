import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {insertBatch} from '../server/teaching/studio-records.ts';
import {studioPlanInput} from '../shared/studio-batch.mjs';
import {reviewFixture} from './studio-review-fixture.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
const button=(page,name)=>page.getByRole('button',{name,exact:true});
test('upstream campus artifacts persist flashcards and quiz attempts only after server confirmation',{timeout:180000},async t=>{
 const material='复习原文',text='训练时只使用训练集。';
 const f=await reviewFixture(t,{fetcher:()=>assert.fail('studying must not call a model'),credential:'fixture-only',
  course:'复习测试',sources:[{id:'D1',material,section:'第一节',text}]});
 const owner={iss:f.issuer,role:'学生端',sub:'S001',courseIds:[f.courseId]};
 const plans=new Map();
 for(const kind of ['自测题','记忆闪卡']){
  const plan=f.plan({kind}),digest=hash(studioPlanInput(plan)),key=hash(JSON.stringify([f.issuer,'S001','学生端',plan.id]));
  plans.set(plan.id,plan);
  const step={model:'fixture',inputTokens:20,outputTokens:10,inputRate:'1',outputRate:'2',points:0.04,text,digest};
  const source={source:material,label:'第一节',evidence:text};
  const output={kind,cards:[{...source,heading:'复习问题',text}]};
  if(kind==='自测题')output.quiz=[{...source,question:'训练时使用哪个集合？',options:['训练集','测试集'],answer:'训练集',explanation:text}];
  await insertBatch(f.pool,key,{plan,owner,digest,steps:[step],events:[]},'completed',1,output);
 }
 const site=await createServer({cacheDir:'node_modules/.vite-school-studio-study',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],writes=[];
 let drop=true,offline=false,revoked=false;
 const peer=await f.peer();
 async function device(post){
  const page=await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(request.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   const json=(json,status=200)=>route.fulfill({json,status});
   if(path==='/api/school/session')return json({authenticated:true,sessionTag:'study-test',expiresAt:Math.floor(Date.now()/1000)+300});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/skill-gateway'&&request.method()==='POST'){
    const body=request.postDataJSON();
    if(body.action==='course-ai-studio-batch'){
     if(!['list','restore','study'].includes(body.op)){errors.push(body.op);return json({},400)}
     if(body.op==='study'&&revoked)return json({error:'课程已撤权。'},404);
     if(body.change&&offline)return route.abort();
     const response=await post(plans.get(body.id),{op:body.op,fields:body});
     const result=await response.json();
     if(body.change){
      writes.push([body.change.requestId,response.status]);
      if(drop&&response.ok){drop=false;return route.abort()}
     }
     return json(result,response.status);
    }
   }
   if(!path.startsWith('/api/teaching/v1/'))return json({},503);
   const received=await f.teachingRequest('S001',path.slice('/api/teaching/v1'.length)+url.search,{
    body:request.method()==='POST'?request.postDataJSON():undefined});
   return json(received.data,received.status);
  });
  await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习产物'));
  await button(page,'找回云端任务').waitFor({timeout:45000});
  return page;
 }
 async function restore(page,kind){
  await button(page,'找回云端任务').click();
  const region=page.getByRole('region',{name:'云端生成记录'});
  const select=region.locator('select');
  if(await select.inputValue()!==String(f.courseId))await select.selectOption(String(f.courseId));
  await button(region.locator('.studio-library-row').filter({hasText:kind}),'找回').click();
  await region.waitFor({state:'hidden'});
  await button(page,kind==='自测题'?'开始练习':'开始复习').click();
 }
 const reconnect=page=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
 try{
  const a=await device(f.post);
  await restore(a,'记忆闪卡');
  let oldDownload=false;a.once('download',()=>oldDownload=true);
  await button(a,'下载 PDF').click();
  await a.getByText('旧闪卡缺少可核验的原件版本，请依据当前课程资料重新创作。',{exact:true}).waitFor();
  assert.equal(oldDownload,false,'legacy results cannot guess an original version from current materials');
  await button(a,'标记已掌握').click();
  await a.waitForFunction(()=>document.body.innerText.includes('尚未确认学习进度')||document.body.innerText.includes('取消掌握'));
  await reconnect(a);
  await button(a,'取消掌握').waitFor();
  assert.equal(drop,false);
  assert.equal(new Set(writes.map(w=>w[0])).size,1);
  const b=await device(peer);
  await restore(b,'记忆闪卡');
  await button(b,'取消掌握').click();
  await button(b,'标记已掌握').waitFor();
  await reconnect(a);
  await button(a,'标记已掌握').waitFor();
  for(const page of [a,b]){
   await button(page,'关闭产物').click();
   await restore(page,'自测题');
  }
  await b.getByRole('radio').last().check();
  await a.getByRole('radio').first().check();
  offline=true;
  await button(a,'提交自测').click();
  await a.getByText('尚未确认学习进度，请联网后核对。',{exact:true}).waitFor();
  assert.equal(await button(a,'重新练习').count(),0);
  assert.ok(await a.getByRole('radio').first().isChecked());
  offline=false;
  await button(a,'提交自测').click();
  await button(a,'重新练习').waitFor();
  await reconnect(b);
  await button(b,'提交自测').click();
  await button(b,'重新练习').waitFor();
  assert.equal(writes.at(-1)[1],409);
  assert.ok(await b.getByRole('radio').first().isChecked());
  assert.equal((await f.pool.query('SELECT * FROM teaching.studio_study')).rowCount,3);
  assert.equal(await f.redis(['GET','wallet:units:S001']),'1000000');
  revoked=true;
  await reconnect(a);
  await button(a,'开始练习').waitFor({state:'hidden'});
  await button(a,'重新练习').waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await site.close()}
});
