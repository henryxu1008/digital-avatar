import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4330';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4330','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1360,height:850}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 for(const [role,id] of [['教师端','T001'],['学生端','S001']]){
  await page.goto(origin);
  await page.evaluate(async id=>{const i=await import('/src/identity.ts');if(!localStorage.getItem(i.STORE_KEY))localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2',id)},id);
  await page.goto(route(role,'我的分身'));await page.reload();
  await page.getByRole('button',{name:'＋ 创建分身'}).click();
  const dialog=page.getByRole('dialog',{name:'创建分身'}),nav=dialog.getByRole('navigation',{name:'分身配置分区'});
  const box=await dialog.boundingBox();assert.ok(box.width>box.height);
  await dialog.getByLabel('分身名称').fill(role+'测试分身');await dialog.getByLabel('分身简介').fill('测试用途');
  page.once('dialog',d=>d.dismiss());
  await dialog.getByRole('button',{name:'取消'}).click();
  assert.equal(await dialog.getByLabel('分身名称').inputValue(),role+'测试分身');
  const originalUrl=page.url();
  page.once('dialog',d=>d.dismiss());
  await page.evaluate(({role})=>{location.hash='#/'+encodeURIComponent(role)+'/'+encodeURIComponent(role==='教师端'?'教学驾驶舱':'学习驾驶仓')},{role});
  await page.waitForURL(originalUrl);
  assert.equal(await dialog.isVisible(),true);
  assert.equal(await dialog.getByLabel('分身名称').inputValue(),role+'测试分身');
  page.once('dialog',d=>d.dismiss());
  await page.evaluate(()=>{location.hash='#/unknown/unknown'});
  await page.waitForURL(originalUrl);
  assert.equal(await dialog.isVisible(),true);
  await nav.getByRole('button',{name:'人格工程'}).click();await dialog.getByLabel('身份设定').fill(role+'专属身份');
  await nav.getByRole('button',{name:'基本信息'}).click();assert.equal(await dialog.getByLabel('分身名称').inputValue(),role+'测试分身');
  await dialog.getByRole('button',{name:'创建并配置'}).click();await dialog.waitFor({state:'hidden'});
  const saved=await page.evaluate(async({id,name})=>{const i=await import('/src/identity.ts');return JSON.parse(localStorage.getItem(i.STORE_KEY)).personal[id].avatars.find(a=>a.name===name)},{id,name:role+'测试分身'});
  assert.equal(saved.identity,role+'专属身份');assert.equal(saved.visibility,'仅自己');
  await page.getByRole('button',{name:'保存配置',exact:true}).waitFor();
  assert.equal(await page.locator('.avatar-config .tabs').getByText('能力配置',{exact:true}).count(),1);
  assert.equal(await page.locator('.avatar-config .tabs').getByText('能力配置',{exact:true}).evaluate(el=>el.classList.contains('selected')),true);
 }
 assert.deepEqual(errors,[]);console.log('Shared teacher and student avatar editor flow passed');
}finally{await browser?.close();server.kill()}
