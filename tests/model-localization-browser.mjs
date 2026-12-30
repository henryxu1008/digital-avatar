import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {legacySeedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4238';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4238','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(store=>{
  localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));
  sessionStorage.setItem('digital-avatar-session-v2','A001');
 },legacySeedStore());
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('场景路由'));
 await page.reload();
 await page.getByRole('button',{name:'English'}).click();
 await page.getByRole('heading',{name:'Model Allocation'}).waitFor();
 assert.equal(await page.locator('html').getAttribute('lang'),'en');
 const panel=page.locator('.model-allocation');
 const noChinese=async locator=>{
  const text=await locator.innerText();
  assert.doesNotMatch(text,/[\u3400-\u9fff]/,'Untranslated interface text: '+text);
 };
 await noChinese(panel);
 for(const name of ['Intelligent selection','Courses and Services','Security']){
  await page.getByRole('tab',{name,exact:true}).click();
  // Course and service names are user-managed content and may be in Chinese.
  const active=page.getByRole('tabpanel');
  if(name==='Courses and Services'){
   const ui=await active.locator('h3, button, th, label, .muted').allTextContents();
   assert.doesNotMatch(ui.join(' '),/[\u3400-\u9fff]/);
  }else await noChinese(active);
 }
 await page.getByRole('tab',{name:'Basic settings'}).click();
 await panel.getByRole('checkbox',{name:'Automatic model selection'}).uncheck();
 await noChinese(panel);
 await page.getByRole('tab',{name:'Intelligent selection'}).click();
 await panel.getByRole('checkbox',{name:'Select models based on conversation content'}).check();
 await noChinese(panel);
 await page.getByRole('tab',{name:'Security'}).click();
 await panel.getByRole('checkbox',{name:'Enable the model access allowlist'}).check();
 const securityLabels=await panel.locator('h3, .routing-user-filters label, button, .routing-user-summary').allTextContents();
 assert.doesNotMatch(securityLabels.join(' '),/[\u3400-\u9fff]/);
 await page.getByRole('button',{name:'Routing and response test'}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByText('Advanced scenario settings (account / course / scenario)',{exact:true}).click();
 // User and course option values remain in their original language.
 const labels=await dialog.locator('h2, p, button, summary, small, .routing-preview-source').allTextContents();
 assert.doesNotMatch(labels.join(' '),/[\u3400-\u9fff]/);
 assert.equal(await dialog.getByLabel('Test question').count(),1);
 assert.equal(await dialog.getByLabel('Test identity').count(),1);
 assert.equal(await dialog.getByLabel('Test course').count(),1);
 await dialog.getByRole('button',{name:'Close'}).click();
 await page.getByRole('button',{name:'中文',exact:true}).click();
 await page.getByRole('heading',{name:'模型分配'}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Model allocation language switching passed');
}finally{await browser?.close();server.kill()}

