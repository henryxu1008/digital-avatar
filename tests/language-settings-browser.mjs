import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {activeUser} from '../src/identity.ts';

const origin='http://127.0.0.1:4215',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4215','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 for(const id of ['S001','T001']){
  const store=seedStore(),user=activeUser(store,id),context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);
  await page.evaluate(({store,id})=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store,id});
  await page.goto(origin+'/#/'+encodeURIComponent(user.role)+'/'+encodeURIComponent('个人设置'));await page.reload();
  await page.getByRole('heading',{name:'个人设置'}).waitFor();
  assert.equal(await page.locator('.personal-settings select').count(),0);
  await page.getByRole('button',{name:'English'}).click();
  await page.getByRole('heading',{name:'Personal Settings'}).waitFor();
  await page.getByRole('heading',{name:'Personal Information'}).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await page.locator('.identity-chip').click();
  assert.equal(await page.getByRole('dialog').locator('select').count(),0);
  await page.getByRole('dialog').getByRole('button',{name:'Close'}).click();
  const switchBox=await page.locator('.language-switch').boundingBox(),logoutBox=await page.locator('.logout-btn').boundingBox();
  assert.ok(switchBox&&logoutBox&&switchBox.x+switchBox.width<=logoutBox.x,'Language switch must not overlap sign out');
  await page.goto(origin+'/#/'+encodeURIComponent(user.role)+'/'+encodeURIComponent(id==='S001'?'学习驾驶仓':'教学驾驶舱'));
  await page.getByRole('button',{name:'New Conversation'}).waitFor();
  await page.goto(origin+'/#/'+encodeURIComponent(user.role)+'/'+encodeURIComponent('个人设置'));
  await page.reload();await page.getByRole('heading',{name:'Personal Settings'}).waitFor();
  await page.getByRole('button',{name:'中文',exact:true}).click();
  await page.getByRole('heading',{name:'个人设置'}).waitFor();
  assert.deepEqual(errors,[]);
  await context.close();
 }
 console.log('Language switch and personal settings browser flow passed');
}finally{await browser?.close();server.kill()}
