import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {seedStore,STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {workspaceHref} from '../src/app-routes.ts';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {readPersistedStore} from './persisted-store.mjs';

const {origin,close}=await startDemoServer('homework-tutor');
let browser;
try{
 const store=seedStore(),work={...store.works[0],id:8080,title:'辅导与草稿',studentId:'S001',courseId:1,
  status:'待提交',dueAt:'2099-12-31T23:00:00.000Z',answer:'',
  items:Array.from({length:6},(_,index)=>({id:'item-'+index,type:'简答题',question:'课程问题 '+index,
   max:index===5?25:15,referenceAnswer:'PRIVATE_KEY',explanation:'PRIVATE_EXPLANATION'}))};
 store.works=[work];
 browser=await chromium.launch();
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(key=>sessionStorage.setItem(key,'S001'),SESSION_KEY);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 const button=name=>page.getByRole('button',{name,exact:true});
 await openDemoPage(page,new URL(workspaceHref('学生端','作业与测验'),origin).href,button('去作答'),{key:STORE_KEY,store});
 await button('去作答').click();
 const first=page.getByLabel('第1题答案',{exact:true});
 await first.fill('第一题未提交文本');
 await button('下一题').click();
 const second=page.getByLabel('第2题答案',{exact:true});
 await second.fill('第二题未提交文本');
 await button('AI 辅导这题').click();
 const item=page.getByLabel('选择要辅导的作业题目');
 await item.waitFor();
 assert.equal(await item.inputValue(),'item-1');
 assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE_/);
 await item.selectOption('item-0');
 await button('去作答').click();
 await first.waitFor();
 assert.equal(await first.inputValue(),'第一题未提交文本');
 await button('下一题').click();
 assert.equal(await second.inputValue(),'第二题未提交文本');
 const actual=(await readPersistedStore(page)).works.find(w=>w.id===work.id);
 assert.equal(actual.status,'待提交');
 assert.ok(actual.items.every(q=>!q.answer));
 assert.deepEqual(errors,[]);
 console.log('Tutoring preserves per-item answer drafts, returns to the selected question and does not submit');
}finally{await browser?.close();await close()}
