import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {legacySeedStore} from './legacy-demo-store.ts';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';

test('teacher selects questions across filters: nested keyboard focus, Escape, preserved draft and 100 points',async t=>{
 const site=await startDemoServer('assignment-bank-keyboard');t.after(()=>site.close());
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin===site.origin?r.continue():r.abort());
 const s=legacySeedStore(),base=s.quizQuestions.find(q=>q.courseId===1);
 assert.ok(base);s.quizQuestions=['春山','秋月','冬雪'].map((word,i)=>({...base,id:'kbd-bank-'+i,question:'隔离题目'+word,point:word,enabled:true,assignment:true,usage:'作业专用'}));
 await page.addInitScript(key=>sessionStorage.setItem(key,'T001'),SESSION_KEY);
 const b=(r,n)=>r.getByRole('button',{name:n,exact:true}),launch=b(page,'＋ 发布作业与测验');
 await openDemoPage(page,site.origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('作业与测验'),launch,{key:STORE_KEY,store:s});await launch.click();
 const editor=page.getByRole('dialog',{name:'发布作业与测验'}),opener=b(editor,'＋ 从题库添加题目'),picker=editor.getByRole('dialog',{name:'选择作业题目'});
 await editor.getByLabel('作业标题').fill('隔离中的未发布草稿');await opener.click();
 const search=picker.getByRole('searchbox'),close=b(picker,'关闭题库选题');
 await search.waitFor();assert.ok(await search.evaluate(n=>n===document.activeElement));
 await close.focus();await page.keyboard.press('Shift+Tab');assert.ok(await b(picker,'取消').evaluate(n=>n===document.activeElement));
 await page.keyboard.press('Tab');assert.ok(await close.evaluate(n=>n===document.activeElement));
 await page.keyboard.press('Escape');await picker.waitFor({state:'hidden'});assert.ok(await opener.evaluate(n=>n===document.activeElement));assert.equal(await editor.getByLabel('作业标题').inputValue(),'隔离中的未发布草稿');
 await opener.click();for(const word of ['春山','秋月','冬雪']){await search.fill(word);const row=picker.getByRole('checkbox',{name:new RegExp(word)});await row.check()}
 await b(picker,'添加所选题目（3）').click();await picker.waitFor({state:'hidden'});assert.equal(await editor.locator('.assignment-selected-question').count(),3);
 const scores=await editor.getByRole('spinbutton',{name:/题分值/}).evaluateAll(rows=>rows.map(r=>Number(r.value)));assert.deepEqual(scores,[33.34,33.33,33.33]);assert.equal(scores.reduce((n,x)=>n+Math.round(x*100),0),10000);
 assert.deepEqual(errors,[]);
});
