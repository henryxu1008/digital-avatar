import {readPersistedStore,editPersistedStore} from './persisted-store.mjs';
import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {seedStore,publishAssignment,STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {draftKey} from '../src/assignment-drafts.ts';

const origin='http://127.0.0.1:47913';
const route=origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('作业与测验');
const title='提交持久化回归';
const answer='保留这份学生答案';
let browser,server;
before(async()=>{
 server=await createServer({cacheDir:'node_modules/.vite-store-recovery',logLevel:'error',server:{host:'127.0.0.1',port:47913,strictPort:true,hmr:false}});
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
});
after(async()=>{await browser?.close();await server?.close()});

function brokenStore(){
 const s=seedStore();s.users[0].name='保留原记录';delete s.classes[0].studentIds;
 return JSON.stringify(s);
}
async function open(t,raw,url=origin){
 const context=await browser.newContext();
 t.after(()=>context.close());
 const page=await context.newPage();
 page.setDefaultTimeout(12000);
 page.setDefaultNavigationTimeout(120000);
 page.on('pageerror',err=>console.error(err.message));
 await page.addInitScript(({raw,key,session})=>{
  if(localStorage.getItem(key)===null)localStorage.setItem(key,raw);
  if(location.hash)sessionStorage.setItem(session,'S001');
  const original=Storage.prototype.setItem;
  Storage.prototype.setItem=function(k,v){
   if(window.failWrites&&k===key)throw new DOMException('quota','QuotaExceededError');
   return original.call(this,k,v);
  };
 },{raw,key:STORE_KEY,session:SESSION_KEY});
 // bootstrap.tsx dynamically imports the local app after document load.
 // Include the first React commit in the existing navigation budget. Keep
 // the short assertion deadline for recovery controls and actual saves.
 const deadline=Date.now()+120000;
 await page.goto(url);
 await page.locator('#root > *').first().waitFor({state:'attached',timeout:Math.max(1,deadline-Date.now())});
 return page;
}
const read=(page,key=STORE_KEY)=>page.evaluate(k=>localStorage.getItem(k),key);
test('migration failure blocks startup writes, rejects broken restore, permits valid restore',async t=>{
 const raw=brokenStore(),page=await open(t,raw);
 await page.getByRole('button',{name:'校园账号',exact:true}).waitFor();
 assert.ok((await read(page))===raw,'startup must preserve the original store');
 const banner=page.getByRole('alert').filter({hasText:'数据无法读取'});
 await banner.waitFor();
 const download=page.waitForEvent('download');
 await banner.getByRole('button',{name:'备份浏览器中的数据'}).click();
 assert.ok(await readFile(await (await download).path(),'utf8')===raw,'backup must contain the original record');
 const restore=raw=>banner.locator('input[type=file]').setInputFiles({name:'restore.json',mimeType:'application/json',buffer:Buffer.from(raw)});
 const broken=seedStore();broken.communityWorks={};
 await restore(JSON.stringify(broken));
 await banner.getByText('备份格式无效，未恢复。').waitFor();
 assert.equal(await read(page),raw);
 const valid=seedStore();valid.users[0].name='恢复后的学生';
 page.once('dialog',d=>d.accept());
 await restore(JSON.stringify(valid));
 await banner.waitFor({state:'hidden'});
 assert.equal((await readPersistedStore(page)).users[0].name,'恢复后的学生');
});

test('another tab cannot replace a broken record with demo data',async t=>{
 const page=await open(t,JSON.stringify(seedStore()));
 await page.getByRole('button',{name:'校园账号',exact:true}).waitFor();
 const writer=await page.context().newPage();
 writer.setDefaultNavigationTimeout(120000);
 await writer.goto(origin+'/index.html');
 await writer.getByRole('button',{name:'校园账号',exact:true}).waitFor();
 const raw=brokenStore();
 await writer.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:STORE_KEY,raw});
 await page.getByRole('alert').filter({hasText:'其他标签页'}).waitFor();
 assert.equal(await read(page),raw);
 // A failed confirmed recovery must not silently turn into unconfirmed overwrite.
 await page.evaluate(()=>window.failWrites=true);
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'确认后覆盖保存'}).click();
 await page.getByText('保存失败，请检查浏览器存储空间。').waitFor();
 await page.evaluate(()=>window.failWrites=false);
 page.once('dialog',d=>d.dismiss());
 await page.getByRole('button',{name:'确认后覆盖保存'}).click();
 assert.equal(await read(page),raw);
});

async function prepared(t,structured){
 const s=seedStore(),teacher=s.users.find(u=>u.id==='T001');
 const store=publishAssignment(s,teacher,1,title,'简答题',structured?{questions:[{question:'题目',type:'简答题',max:100}]}:undefined);
 const w=store.works.at(-1);
 const page=await open(t,JSON.stringify(store),route);
 const row=page.getByRole('row').filter({hasText:title});
 await row.getByRole('button',{name:'去作答'}).click();
 await page.getByLabel('我的答案',{exact:true}).fill(answer);
 const key=draftKey('S001',w);
 assert.ok((await read(page,key))?.includes(answer));
 const status=async()=>JSON.parse(await read(page)).works.find(x=>x.id===w.id).status;
 const submit=async({keyboard=false}={})=>{
  const activate=button=>keyboard?button.press('Enter'):button.click();
  await activate(page.getByRole('button',{name:'提交作答',exact:true}));
  await activate(page.getByRole('dialog',{name:'确认提交作业'}).getByRole('button',{name:'确认提交',exact:true}));
 };
 return {page,row,key,status,submit};
}
test('same-tab change between drafting and submit never overwrites newer state',async t=>{
 const {page,key,submit}=await prepared(t,true);
 await editPersistedStore(page,s=>{s.users[0].name='其他编辑器的变更'});
 const other=await read(page);
 await submit();
 await page.getByRole('alert').filter({hasText:'其他标签页'}).waitFor();
 assert.ok((await read(page))===other);
 assert.ok((await read(page,key))?.includes(answer));
 await page.reload();
 await page.getByRole('row').filter({hasText:title}).getByRole('button',{name:'去作答'}).click();
 assert.equal(await page.getByLabel('我的答案',{exact:true}).inputValue(),answer);
});
test('submission stays blocked after a storage conflict even when the previous record returns',async t=>{
 const {page,key,submit,status}=await prepared(t,false);
 const raw=await read(page);
 const writer=await page.context().newPage();
 await writer.route(origin+'/writer',route=>route.fulfill({contentType:'text/html',body:'<title>storage writer</title>'}));
 await writer.goto(origin+'/writer');
 await writer.evaluate(key=>localStorage.removeItem(key),STORE_KEY);
 await page.getByRole('alert').filter({hasText:'其他标签页'}).waitFor();
 await writer.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:STORE_KEY,raw});
 assert.equal(await page.getByRole('alert').getByRole('button',{name:/备份/}).count(),0,'a learner cannot download or import the whole project');
 // The recovery banner intercepts pointer clicks, but the form still accepts keyboard input.
 await submit({keyboard:true});
 assert.equal(await status(),'待提交');
 assert.ok((await read(page,key))?.includes(answer));
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'确认后覆盖保存'}).click();
 await submit();
 assert.equal(await status(),'待批阅');
 assert.equal(await read(page,key),null);
});
for(const structured of [true,false]){
 test((structured?'structured':'legacy')+' assignment retains draft after quota failure and permits retry',async t=>{
  const {page,row,key,status,submit}=await prepared(t,structured);
  await page.evaluate(()=>window.failWrites=true);
  await submit();
  assert.equal(await status(),'待提交');
  assert.ok((await read(page,key))?.includes(answer),'failed submission must keep the saved draft');
  assert.equal(await page.getByLabel('我的答案',{exact:true}).inputValue(),answer);
  assert.equal(await page.getByText('操作成功 · 数据已保存',{exact:true}).count(),0);
  await page.evaluate(()=>window.failWrites=false);
  await submit();
  await row.getByText('待批阅',{exact:true}).waitFor();
  assert.equal(await status(),'待批阅');
  assert.equal(await read(page,key),null);
 });
}
