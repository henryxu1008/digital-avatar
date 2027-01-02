import {workspaceHref} from '../src/app-routes.ts';
import {readPersistedStore} from './persisted-store.mjs';
import {openDemoPage,startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore,STORE_KEY,SESSION_KEY} from '../src/identity.ts';

const {origin,close}=await startDemoServer('unified-avatar');
let browser;
try{
 browser=await chromium.launch();const errors=[];
 const route=(role,name)=>new URL(workspaceHref(role,name),origin).href;
 for(const [role,id] of [['教师端','T001'],['学生端','S001']]){
  const page=await browser.newPage({viewport:{width:1360,height:850}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({id,session})=>sessionStorage.setItem(session,id),{id,session:SESSION_KEY});
  await openDemoPage(page,route(role,'我的分身'),page.getByRole('button',{name:'＋ 创建分身'}),{key:STORE_KEY,store:seedStore()});
  await page.getByRole('button',{name:'＋ 创建分身'}).click();
  const config=page.locator('.avatar-config'),tabs=config.locator('.avatar-config-tabs');
  await config.getByLabel('分身名称').fill(role+'测试分身');
  await config.getByLabel('分身简介').fill('测试用途');
  page.once('dialog',d=>d.dismiss());
  await config.getByRole('button',{name:'← 返回分身列表'}).click();
  const originalUrl=page.url();
  page.once('dialog',d=>d.dismiss());
  await page.evaluate(({role})=>{location.hash='#/'+encodeURIComponent(role)+'/'+encodeURIComponent(role==='教师端'?'教学驾驶舱':'学习驾驶仓')},{role});
  await page.waitForURL(originalUrl);
  assert.equal(await config.isVisible(),true);
  assert.equal(await config.getByLabel('分身名称').inputValue(),role+'测试分身');
  page.once('dialog',d=>d.dismiss());
  await page.evaluate(()=>{location.hash='#/unknown/unknown'});
  await page.waitForURL(originalUrl);
  assert.equal(await config.isVisible(),true);
  await tabs.getByRole('button',{name:'人格',exact:true}).click();
  await config.getByLabel('身份设定').waitFor();
  assert.equal(await config.getByLabel('分身名称').count(),0);
  await config.getByRole('button',{name:'← 返回分身列表'}).click();
  const card=page.locator('.personal-avatar-card').filter({hasText:role+'测试分身'});
  await card.getByRole('button',{name:'配置'}).click();
  await tabs.getByRole('button',{name:'人格',exact:true}).click();
  await config.getByLabel('身份设定').waitFor();
 await page.locator('.avatar-config-tabs').getByRole('button',{name:'能力配置',exact:true}).click();
 assert.equal(await page.getByRole('switch',{name:'启用记忆',exact:true}).count(),0,'memory recall setting is managed from the memory page');
 await page.getByRole('button',{name:'管理个人记忆',exact:true}).click();
 await page.getByRole('heading',{name:'个人记忆',exact:true}).waitFor();
 await page.getByRole('button',{name:'我的分身',exact:true}).click();
  const saved=(await readPersistedStore(page)).personal[id].avatars.find(a=>a.name===role+'测试分身');
  assert.equal(saved.visibility,'仅自己');
  await page.close();
 }
 assert.deepEqual(errors,[]);console.log('Shared teacher and student avatar editor flow passed');
}finally{await browser?.close();await close()}
