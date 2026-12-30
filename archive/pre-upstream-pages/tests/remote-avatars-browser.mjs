import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';
import {makeAvatarTransfer} from '../src/avatar-transfer.ts';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const dialog=p=>p.getByRole('dialog',{name:'我的分身',exact:true});
const input=(p,name='分身名称')=>dialog(p).getByLabel(name,{exact:true});
const click=(p,name)=>button(dialog(p),name).click();
const heading=(p,name)=>dialog(p).getByRole('heading',{name,exact:true}).waitFor();
const status=(p,text)=>dialog(p).getByText(text,{exact:false}).first().waitFor();
const open=async p=>{
 await button(p,'我的分身').click();
 await dialog(p).waitFor();
};
const reload=async p=>{await p.reload({waitUntil:'domcontentloaded'});await open(p)};
const draft=async p=>status(p,'仅本机草稿');
function transfer(space,name){
 const data=makeAvatarTransfer([name,'未选择'].map((n,i)=>({
  source:{space:space.repeat(64),legacyId:17+i},fields:{name:n,intro:'简介',identity:'自习伙伴',style:'简短',values:'真实',boundaries:'不代交'},
  omitted:['音色绑定','技能包','知识库','授权待核实'],
 })));
 return {name:'private.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))};
}

test('independent campus and remote devices keep private drafts, reconcile writes and reject stale edits',async t=>{
 const {origin,login,restart,request}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[];
 async function page(context,campus=true){
  const p=await context.newPage();
  p.setDefaultTimeout(18000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(origin+(campus?'/student/assignments?teaching=campus':'/?teaching=remote'),{waitUntil:'domcontentloaded'});
  await open(p);
  return p;
 }
 async function device(width){
  const context=await browser.newContext({viewport:{width,height:840}});
  await login(context,'S001');
  return page(context,width>500);
 }
 const active=async()=> (await request('S001','/avatars')).data.items;
 const laptop=await device(1320),phone=await device(390);
 try{
  await click(laptop,'新建分身');
  await input(laptop).fill('甲的伙伴');
  await input(laptop,'行为边界').fill('只做学习提示');
  await click(laptop,'保存分身');
  await heading(laptop,'甲的伙伴');
  await click(phone,'刷新列表');
  await heading(phone,'甲的伙伴');
  await dialog(phone).getByText('查看私人文本',{exact:true}).click();
  const [copy]=await Promise.all([phone.waitForEvent('download'),click(phone,'下载文本副本')]);
  const plain=await readFile(await copy.path(),'utf8');
  assert.match(plain,/只做学习提示/);
  assert.doesNotMatch(plain,/S001|avatarId|revision/);
  await Promise.all([click(phone,'编辑'),click(laptop,'编辑')]);
  assert.equal(await input(phone,'行为边界').inputValue(),'只做学习提示');
  assert.ok(await dialog(phone).evaluate(d=>d.scrollWidth<=d.clientWidth));
  await input(laptop).fill('甲的草稿');
  await draft(laptop);
  await laptop.context().setOffline(true);
  await input(phone).fill('乙的版本');
  await click(phone,'保存分身');
  await heading(phone,'乙的版本');
  await laptop.context().setOffline(false);
  await reload(laptop);
  await draft(laptop);
  assert.equal(await input(laptop).inputValue(),'甲的草稿');
  await click(laptop,'保存分身');
  await status(laptop,'服务器版本已变化');
  await status(laptop,'乙的版本');
  assert.equal(await input(laptop).inputValue(),'甲的草稿');
  assert.equal(await button(dialog(laptop),'保存分身').isDisabled(),true);
  assert.equal((await active())[0].name,'乙的版本');
  await click(laptop,'已对比，基于最新版本继续编辑');
  await input(laptop).fill('两端核对后');
  await click(laptop,'保存分身');
  await heading(laptop,'两端核对后');
  assert.equal((await active())[0].revision,3);

  // The HTTP process commits then disappears before the reply reaches the page.
  const path='**/api/teaching/v1/avatars';
  const sent=[];
  await laptop.route(path,async route=>{
   sent.push(route.request().headers()['idempotency-key']);
   const response=await route.fetch();
   assert.equal(response.ok(),true);
   await route.abort('connectionreset');
  },{times:1});
  await click(laptop,'新建分身');
  await input(laptop).fill('回包丢失');
  await click(laptop,'保存分身');
  await status(laptop,'提交结果待核对');
  const context=laptop.context();
  await laptop.close();
  await restart();
  await click(phone,'刷新列表');
  await heading(phone,'回包丢失');
  const reopened=await page(context);
  await status(reopened,sent[0]);
  await click(reopened,'核对回执');
  await heading(reopened,'回包丢失');
  assert.equal((await active()).length,2);

  // This time nothing arrived. Only permit a replay of the original bytes and ID.
  const writes=[];
  await reopened.route(path,async route=>{
   const req=route.request();
   writes.push([req.headers()['idempotency-key'],req.postData()]);
   if(writes.length===1)await route.abort('internetdisconnected');
   else await route.continue();
  },{times:2});
  await click(reopened,'新建分身');
  await input(reopened).fill('原号恢复');
  await click(reopened,'保存分身');
  await status(reopened,'提交结果待核对');
  await reload(reopened);
  await click(reopened,'核对回执');
  await click(reopened,'用原编号重试');
  await heading(reopened,'原号恢复');
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1],writes[0]);
  assert.equal((await active()).length,3);

  // Account switching in one browser must not reveal another account's unsent text.
  await click(reopened,'新建分身');
  await input(reopened).fill('私人草稿');
  await draft(reopened);
  await login(context,'S002');
  await reload(reopened);
  await status(reopened,'暂无分身');
  assert.equal(await input(reopened).count(),0);
  assert.equal(await dialog(reopened).getByText('回包丢失').count(),0);
  await login(context,'S001');
  await reload(reopened);
  await draft(reopened);
  assert.equal(await input(reopened).inputValue(),'私人草稿');
  const secondTab=await page(context);
  await draft(secondTab);
  await input(reopened).fill('第一标签页的内容');
  await draft(reopened);
  await input(secondTab).fill('陈旧的第二标签页');
  await status(secondTab,'写入已停止');
  assert.ok(await button(dialog(secondTab),'保存分身').isDisabled());
  await secondTab.close();
  await reload(reopened);
  assert.equal(await input(reopened).inputValue(),'第一标签页的内容');
  await click(reopened,'放弃草稿');

  async function imported(space,name){
   await click(reopened,'导入本机分身');
   await input(reopened,'分身迁移文件').setInputFiles(transfer(space,name));
   await status(reopened,'音色绑定、技能包、知识库、授权待核实');
   assert.ok(await button(dialog(reopened),'确认导入').isDisabled());
   await dialog(reopened).getByRole('checkbox').check();
   const posted=reopened.waitForRequest(r=>r.url().endsWith('/avatars')&&r.method()==='POST');
   await click(reopened,'确认导入');
   const data=(await posted).postDataJSON();
   assert.deepEqual(Object.keys(data).sort(),['boundaries','expectedRevision','identity','intro','name','source','style','values']);
   assert.equal(data.name,name);
   await status(reopened,'导入已核对');
   await heading(reopened,name);
  }
  await imported('a','旧分身');
  await imported('a','旧分身');
  await imported('b','另一台设备');
  assert.equal((await active()).length,5);
  const row=dialog(reopened).locator('.av-row').filter({hasText:'旧分身'});
  await button(row,'归档').click();
  await heading(reopened,'旧分身');
  await click(reopened,'恢复');
  await status(reopened,'已提交 · 恢复');
  await heading(reopened,'旧分身');
  assert.equal((await active()).find(item=>item.name==='旧分身').revision,3);
  assert.deepEqual(errors,[]);
 }catch(e){
  for(const c of browser.contexts())for(const p of c.pages())
   t.diagnostic((await p.locator('body').innerText().catch(()=>'' )).slice(0,500));
  t.diagnostic(JSON.stringify(errors));throw e;
 }
});
