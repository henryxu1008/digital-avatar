import {editPersistedStore} from './persisted-store.mjs';
import {waitForProject} from './project-ready.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

test('typing reuses the class report, while a new local day and a roster update invalidate the draft',async t=>{
 const origin='http://127.0.0.1:4827';
 const server=await createServer({cacheDir:'node_modules/.vite-study-performance',logLevel:'error',
  server:{host:'127.0.0.1',port:4827,strictPort:true,hmr:false}});
 t.after(()=>server.close());
 await server.listen();
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const context=await browser.newContext({timezoneId:'Asia/Shanghai'});
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/second-tab')return route.fulfill({contentType:'text/html',body:'<title>Roster</title>'});
  return route.continue();
 });
 const page=await context.newPage(),other=await context.newPage();
 page.setDefaultTimeout(15000);
 page.setDefaultNavigationTimeout(90000);
 await other.goto(origin+'/second-tab');
 const store=legacySeedStore();
 store.users.push({...store.users.find(u=>u.id==='S001'),id:'S101',name:'同班同学',phone:'19900000101'});
 store.personal.S101=structuredClone(store.personal.S001);
 store.classes.find(c=>c.id==='C01').studentIds=['S001','S101'];
 for(const id of ['S001','S101']){
  store.personal[id].courseChats=[];
  store.personal[id].ledger=[];
 }
 store.serviceUsage=[{id:'turn',buyerId:'S001',courseId:1,time:'2026-06-01T09:00:00+08:00'}];
 await page.addInitScript(({store,key,session})=>{
  localStorage.setItem(key,JSON.stringify(store));
  sessionStorage.setItem(session,'T001');
 },{store,key:STORE_KEY,session:SESSION_KEY});
 await page.clock.install({time:new Date('2026-06-07T23:30:00+08:00')});
 // Count real calls with Chromium's profiler, independent of machine speed.
 const cdp=await context.newCDPSession(page);
 await cdp.send('Profiler.enable');
 await cdp.send('Profiler.startPreciseCoverage',{callCount:true,detailed:false});
 async function reportCalls(){
  const {result}=await cdp.send('Profiler.takePreciseCoverage');
  return result.flatMap(s=>s.functions).filter(f=>f.functionName==='classStudyReport')
   .reduce((sum,f)=>sum+f.ranges[0].count,0);
 }
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('学情分析'));
 // Profile application work after the initial migration and render.
 await waitForProject(page,90000);
 // v6 course usage could have a buyer and course but no seller. It must
 // contribute to the service totals without creating a fictitious account.
 assert.deepEqual(await page.evaluate(async key=>{
  const {space}=JSON.parse(localStorage.getItem(key)).__learning;
  const {useTable}=await import('/src/history-storage.ts');
  const {timeline,ops}=await import('/src/operations-projection.ts');
  const {promisifyRequest:read}=await import('/node_modules/idb-keyval/dist/index.js');
  return useTable('readonly',async table=>[
   (await read(table.get([...timeline(space,'service'),'sum'])))?.count,
   await read(table.count([space,ops,'gross','']))
  ]);
 },STORE_KEY),[1,0]);
 await page.getByRole('button',{name:'班级学习情况',exact:true}).click();
 const classRow=page.getByRole('row').filter({hasText:'人工智能实验班甲'});
 await classRow.getByRole('button',{name:'班级明细',exact:true}).click();
 await page.getByRole('button',{name:/打开 AI 学情分析/}).click();
 const panel=page.locator('.teach-workspace'),input=panel.getByLabel('教学问题');
 const refresh=panel.getByRole('button',{name:'重新生成匿名摘要'});
 const report=async()=>JSON.parse((await input.inputValue()).split('匿名课程学情数据：')[1]);
 const regenerate=async()=>{
  page.once('dialog',dialog=>dialog.accept());
  await refresh.click();
  await refresh.waitFor({state:'hidden'});
 };
 await page.waitForFunction(()=>document.querySelector('.teach-workspace textarea[aria-label="教学问题"]')?.value.includes('匿名课程学情数据：'));
 const initial=(await report()).activity;
 assert.ok(initial.questions>=1);
 assert.equal((await report()).studentCount,2);
 assert.ok(await reportCalls()>0);
 const original=await input.inputValue();
 await input.press('Control+End');
 await input.pressSequentially('abc');
 assert.equal(await input.inputValue(),original+'abc');
 await refresh.waitFor();
 await input.press('Backspace');await input.press('Backspace');await input.press('Backspace');
 assert.equal(await input.inputValue(),original);
 await refresh.waitFor({state:'hidden'});
 assert.equal(await reportCalls(),0,'ordinary editor changes must not recompute a class report');
 await page.clock.fastForward(31*60*1000);
 await refresh.waitFor();
 assert.ok(await reportCalls()>0);
 await regenerate();
 const next=(await report()).activity;
 assert.notEqual(next.to,initial.to);
 assert.equal(next.questions,initial.questions-1);
 const before=(await report()).studentCount;
 await editPersistedStore(other,s=>{
  const c=s.classes.find(c=>c.id==='C01');
  c.studentIds=c.studentIds.filter(id=>id!=='S101');
 });
 await refresh.waitFor();
 await regenerate();
 assert.equal((await report()).studentCount,before-1);
 await cdp.send('Profiler.stopPreciseCoverage');
});
