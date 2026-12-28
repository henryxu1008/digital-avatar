import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {seedStore,STORE_KEY} from '../src/identity.ts';
import {readPersistedStore} from './persisted-store.mjs';
import {studentWork} from '../src/assignment-items.ts';

const server=await createServer({cacheDir:'node_modules/.vite-review-length-4594',
 server:{host:'127.0.0.1',port:4594,strictPort:true,hmr:false},logLevel:'error'});
let browser;
try{
 await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 // Exercise Vite's actual byte limit without a session or provider. Only a
 // review this large reaches the normal "login required" response.
 const transport=mode=>fetch(origin+'/api/skill-gateway',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
  action:'course-ai-teaching',input:JSON.stringify({mode,question:'作'.repeat(12000),
   sources:Array.from({length:8},(_,i)=>({id:'D'+(i+1),text:'"'.repeat(700),material:'资'.repeat(180),section:'章'.repeat(150)}))})
 })});
 assert.equal((await transport('答疑')).status,413);
 assert.equal((await transport('批阅')).status,401);
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 page.setDefaultNavigationTimeout(120000);
 const store=seedStore(),model=store.models[0],calls=[],errors=[];
 Object.assign(model,{enabled:true,name:'test-review',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
 const work=store.works.find(w=>w.courseId===1&&w.studentId==='S001');
 Object.assign(work,{status:'待批阅',items:undefined,question:'请举例说明',answer:'答'.repeat(3000)+'作答结束'});
 store.works.push({...work,id:919,title:'超长作业',answer:'答'.repeat(12000)+'最后一句'});
 store.works.push({...work,id:920,title:'分项作答复核',items:[
  {id:'q1',type:'简答题',question:'解释定义',answer:'简洁作答',max:40},
  {id:'q2',type:'材料分析题',question:'解释定义',materialText:'课程案例原文',answer:'案例作答',max:60}
 ]});
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>d.accept());
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/api/skill-gateway'&&req.method()==='POST'){
   const b=req.postDataJSON();calls.push(b);
   if(b.action==='course-ai-status')return route.fulfill({json:{config:{modelId:model.id,model:model.name,revision:1,enabled:true,inputRate:'1',outputRate:'2'}}});
   if(b.action==='course-ai-teaching')return route.fulfill({json:{model:model.name,inputTokens:100,outputTokens:50,points:0.2,
    text:JSON.stringify({answer:JSON.parse(b.input).question.includes('"itemId":"q1"')?
      JSON.stringify({items:[{itemId:'q2',score:30,reason:'举例',evidence:'案例作答',feedback:'请补充论据'},
       {itemId:'q1',score:40,reason:'完整',evidence:'简洁作答',feedback:'正确'}]}):'合成批阅反馈',sources:[1]})}});
  }
  if(url.pathname.startsWith('/api/')||req.method()!=='GET')return route.abort();
  return route.continue();
 });
 await page.goto(origin);
 await page.evaluate(({store,key})=>{localStorage.setItem(key,JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2','T001')},{store,key:STORE_KEY});
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('AI学习工作台'));await page.reload();
 const wb=page.locator('.teach-workspace'),input=wb.getByLabel('教学问题'),send=wb.getByRole('button',{name:'发送',exact:true});
 await input.waitFor();
 const openTools=async()=>{const toggle=wb.locator('.teach-tools-toggle');if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click()};
 await openTools();await wb.getByRole('button',{name:/AI 辅助批阅/}).click();
 const draft=await input.inputValue();
 assert.ok(draft.length>3000&&draft.endsWith('作答结束'));
 await page.reload();await input.waitFor();
 assert.equal((await input.inputValue()).length,draft.length,'review drafts must survive reload without truncation');
 await wb.getByLabel('选择待批阅作业').selectOption('919');
 await wb.getByRole('button',{name:'载入到对话框'}).click();
 assert.ok((await input.inputValue()).endsWith('最后一句'));
 assert.equal(await send.isDisabled(),true);
 const long=draft+'写'.repeat(12000-draft.length-2)+'尾标';
 await input.fill(long+'超');
 assert.equal((await input.inputValue()).length,12001);
 assert.equal(await send.isDisabled(),true);
 await wb.getByRole('alert').filter({hasText:/12000/}).waitFor();
 await input.press('Control+Enter');
 await page.reload();await input.waitFor();
 assert.equal((await input.inputValue()).length,12001);
 assert.equal(calls.length,0,'oversized turns must not even request a model configuration');
 await input.fill(long);await send.click();
 await wb.getByText('合成批阅反馈',{exact:true}).waitFor();
 assert.deepEqual(calls.map(c=>c.action),['course-ai-status','course-ai-teaching']);
 const forwarded=JSON.parse(calls[1].input);
 assert.equal(forwarded.mode,'批阅');assert.equal(forwarded.question,long);
 await page.reload();await wb.getByText('合成批阅反馈',{exact:true}).waitFor();
 assert.equal(await wb.locator('.teach-question').last().textContent(),long);
 const saved=await readPersistedStore(page);
 assert.equal(saved.teachingUsage.length,1);assert.equal(saved.personal.T001.points,store.personal.T001.points-0.2);
 await openTools();await wb.getByRole('button',{name:/^AI 备课/}).click();
 await input.fill('写'.repeat(2001));
 await wb.getByRole('alert').filter({hasText:/2000/}).waitFor();
 assert.equal(await send.isDisabled(),true);await input.press('Control+Enter');
 await input.fill('写'.repeat(2000));assert.equal(await send.isEnabled(),true);
 assert.equal(calls.length,2);assert.deepEqual(errors,[]);
 await input.fill('');
 await openTools();await wb.getByRole('button',{name:/AI 辅助批阅/}).click();
 const queue=wb.getByRole('region',{name:'作业批阅队列'});
 await queue.locator('article').filter({hasText:'分项作答复核'}).getByRole('button',{name:'开始 AI 批阅'}).click();
 await wb.getByRole('button',{name:'提交批阅',exact:true}).click();
 const last=JSON.parse(calls.at(-1).input);
 assert.match(last.question,/课程案例原文/);
 assert.doesNotMatch(last.question,/S001|学生甲|作答结束/);
 const form=wb.locator('.teach-inline-ai-grade'),scores=form.getByLabel('得分');
 assert.equal(await scores.nth(1).inputValue(),'30');
 assert.equal((await readPersistedStore(page)).works.find(w=>w.id===920).status,'待批阅');
 await scores.nth(1).fill('39.25');
 await form.getByRole('button',{name:'保存批阅'}).click();
 await wb.getByRole('button',{name:'已提交批阅',exact:true}).waitFor();
 await page.reload();await input.waitFor();
 const reviewed=(await readPersistedStore(page)).works.find(w=>w.id===920);
 assert.equal(reviewed.status,'待发布');assert.equal(reviewed.score,79.25);
 assert.equal(reviewed.items[1].comment,'请补充论据');
 assert.equal(studentWork(reviewed).score,0);
 assert.equal(studentWork(reviewed).items[1].comment,undefined);
 assert.equal(calls.filter(c=>c.action==='course-ai-teaching').length,2);
 assert.deepEqual(errors,[]);
 console.log('Review drafting, 12000 / 2000 limits, charging and readback passed');
}finally{await browser?.close();await server.close()}
