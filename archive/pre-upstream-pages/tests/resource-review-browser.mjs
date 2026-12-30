import assert from 'node:assert/strict';
import test from 'node:test';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const panel=p=>p.getByRole('dialog',{name:'教务资料复核'});
const edit=p=>panel(p).getByLabel('我的修订',{exact:true});
const save=p=>button(panel(p),'保存个人修订').click();
const wait=(p,text)=>panel(p).getByText(text,{exact:false}).first().waitFor();

test('a teacher compares a new school copy, recovers a lost reply and keeps a conflicting edit',async t=>{
 const {pool,origin,login,request,courseId}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[];
 async function open(p){
  await button(p,'教务资料复核').click();
  try{await edit(p).waitFor()}catch(error){
   t.diagnostic((await p.locator('body').innerText()).slice(0,900));
   t.diagnostic(JSON.stringify(errors));throw error;
  }
 }
 async function device(width){
  const context=await browser.newContext({viewport:{width,height:860}});
  await login(context,'T001');
  const p=await context.newPage();
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(20000);
  await p.goto(origin+'/teacher/assignments?teaching=campus&course='+courseId,{waitUntil:'domcontentloaded'});
  await open(p);
  return p;
 }
 const laptop=await device(1320);
 const path='/courses/'+courseId+'/resource-reviews';
 const server=async()=> (await request('T001',path)).data;
 await laptop.route('**/api/teaching/v1'+path,async route=>{
  if(route.request().method()!=='POST')return route.fallback();
  assert.equal((await route.fetch()).status(),200);
  await route.abort('connectionreset');
 },{times:1});
 await edit(laptop).fill('私有修订第一版');
 await save(laptop);
 await wait(laptop,'提交结果待核对');
 await laptop.reload({waitUntil:'domcontentloaded'});
 await open(laptop);
 await button(panel(laptop),'核对修订回执').click();
 await wait(laptop,'个人修订已保存 · 版本 1');
 assert.equal((await server()).review.revision,1);

 const phone=await device(390);
 assert.equal(await edit(phone).inputValue(),'私有修订第一版');
 assert.ok(await panel(phone).evaluate(d=>d.scrollWidth<=d.clientWidth+1));
 await edit(phone).fill('手机修订');
 await wait(phone,'本机修订草稿');
 await edit(laptop).fill('电脑修订');
 await save(laptop);
 await wait(laptop,'个人修订已保存 · 版本 2');
 await save(phone);
 await wait(phone,'另一台设备保存的版本');
 assert.equal(await edit(phone).inputValue(),'手机修订');
 assert.equal((await server()).review.body,'电脑修订');
 assert.ok(await button(panel(phone),'保存个人修订').isDisabled());
 await panel(phone).getByRole('checkbox').check();
 await save(phone);
 await wait(phone,'个人修订已保存 · 版本 3');

 const snapshot=teachingSnapshot(2);
 Object.assign(snapshot.courses[0].resources[0],{version:2,content:'教务新版资料'});
 await replaceRoster(pool,snapshot);
 await phone.reload({waitUntil:'domcontentloaded'});
 await open(phone);
 await wait(phone,'教务新版资料');
 assert.equal(await edit(phone).inputValue(),'手机修订');
 assert.ok(await button(panel(phone),'保存个人修订').isDisabled());
 await edit(phone).fill('已对照版本二');
 await panel(phone).getByRole('checkbox').check();
 await save(phone);
 await wait(phone,'个人修订已保存 · 版本 4');
 const revised=await server();
 assert.equal(revised.current.content,'教务新版资料');
 assert.equal(revised.review.baseVersion,2);

 await edit(phone).fill('撤权后不可见');
 await wait(phone,'本机修订草稿');
 snapshot.revision=3;snapshot.courses[0].resources[0].enabled=false;
 await replaceRoster(pool,snapshot);
 await phone.reload({waitUntil:'domcontentloaded'});
 await button(phone,'教务资料复核').click();
 await panel(phone).getByRole('alert').first().waitFor();
 assert.equal(await edit(phone).count(),0);
 assert.equal(await panel(phone).getByText('撤权后不可见').count(),0);
 await button(panel(phone),'放弃失效资料的本机草稿').click();
 await wait(phone,'当前教学班暂无可复核资料');
 assert.deepEqual(errors,[]);
});
