import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {learningDB} from '../src/history-storage.ts';

const server=await startDemoServer('account-pages'),{origin}=server;
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const store=legacySeedStore();
// S002 is retired during migration. Provision a separate active identity.
store.users.push({...store.users.find(u=>u.id==='S002'),id:'S101',name:'另班学员'});
store.personal.S101=structuredClone(store.personal.S002);
store.classes.find(c=>c.id==='C02').studentIds.push('S101');
const now=Date.now()-10000;
const numbers=Array.from({length:86},(_,i)=>i);
for(const [id,prefix,classId] of [['S001','我的流水','C01'],['S101','其他学生流水','C02'],['T001','教师个人流水','C01']]){
 const owner=store.personal[id];
 owner.points=numbers.length;
 owner.ledger=numbers.map(i=>({id:now-i,amount:1,reason:prefix+'#'+i,classId}));
}
store.tokenUsage=numbers.map(i=>({
 id:'usage-'+i,userId:i%2?'S001':'S101',modelId:1,scene:'计量场景#'+i,
 modelName:i%2?'个人测试模型':'平台测试模型',account:i%2?'个人':'平台',inputTokens:10+i,outputTokens:1,
 inputRate:'1',outputRate:'1',points:1,time:new Date(now-i*1000).toISOString()
}));
store.personal.S001.generalChats=[{id:'archive',title:'历史对话归档',updatedAt:new Date(now).toISOString(),messages:[
 {id:'question',role:'user',text:'上次核对的结果是什么？'},
 {id:'answer',role:'assistant',text:'本次答复包含独立复核。',usageId:'usage-85',reviewUsageId:'usage-83'}
]}];
store.mediaUsage=[{id:'media-1',userId:'S001',modelId:1,modelName:'图片测试模型',provider:'fixture',
 task:'image-generation',units:1,rate:'1',points:1,time:new Date(now-9500).toISOString()}];

let browser,page;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 page=await browser.newPage({acceptDownloads:true});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 // Verify real per-account queries. Neither a full in-memory list nor
 // post-filtering another student's ledger should pass these checks.
 await page.addInitScript(name=>{
  const getAll=IDBObjectStore.prototype.getAll;
  window.reads=[];
  window.tokenReads=[];
  const get=IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get=function(key){
   if(this.transaction.db.name===name&&key?.[1]===1&&key?.[2]==='token')window.tokenReads.push(key[3]);
   return get.apply(this,arguments);
  };
  IDBObjectStore.prototype.getAll=function(...args){
   const req=getAll.apply(this,args);
   if(this.transaction.db.name===name)req.addEventListener('success',()=>{
    for(const row of req.result)if(row.kind==='ledger'||row.kind==='token')window.reads.push(row.kind+':'+row.owner);
   });
   return req;
  };
 },learningDB);
 const reset=()=>page.evaluate(()=>{window.reads=[];window.tokenReads=[]});
 const route=(role,name)=>page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));
 const logout=()=>button(page,'退出登录').click();
 async function login(role,id,password){
  await button(page,role).click();
  if(role!=='管理端')await button(page,'校园账号').click();
  await page.getByLabel('校园账号',{exact:true}).fill(id);
  await page.getByPlaceholder('请输入密码').fill(password);
  await button(page,'登录').click();
  await button(page,'退出登录').waitFor();
 }
 await openDemoPage(page,origin,button(page,'学生端'),{key:STORE_KEY,store});
 await login('学生端','S001','Student@2026');
 await route('学生端','学习驾驶仓');
 const chat=page.getByRole('log',{name:'聊天记录'});
 await chat.getByText('输入 188 / 输出 2 Token · 2.0000 积分 · 已独立复核',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>[...new Set(tokenReads)]),['S001']);
 assert.deepEqual(await page.evaluate(()=>reads.filter(x=>x.startsWith('token:'))),[]);
 await reset();
 await route('学生端','实验积分');
 const wallet=page.locator('.student-wallet'),personal=wallet.locator('tbody tr');
 await wallet.getByText('我的流水#0',{exact:true}).waitFor();
 assert.equal(await personal.count(),15);
 const first=await page.evaluate(()=>reads);
 assert.ok(first.length>0&&first.length<numbers.length);
 assert.deepEqual([...new Set(first)],['ledger:S001']);
 await button(wallet,'下一页').click();
 await wallet.getByText('我的流水#15',{exact:true}).waitFor();
 const search=wallet.getByLabel('搜索业务');
 await search.fill('我的流水#85');
 await wallet.getByText('我的流水#85',{exact:true}).waitFor();
 assert.equal(await personal.count(),1);
 await button(personal.first(),'详情').click();
 await page.getByRole('dialog',{name:'流水详情'}).getByText('记录编号 '+(now-85),{exact:true}).waitFor();
 await page.keyboard.press('Escape');
 await search.fill('其他学生流水');
 await wallet.getByText('暂无匹配流水。',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>[...new Set(reads)]),['ledger:S001']);
 // Simulate another tab upgrading while the user leaves. Even an immediate
 // reload must be signed out, and the next activation must win the race.
 await page.evaluate(name=>new Promise(ready=>{
  navigator.locks.request(name+':migration',()=>new Promise(release=>{
   window.releaseMigration=release;
   ready();
  }));
 }),learningDB);
 try{
  await logout();
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),SESSION_KEY),null);
  await button(page,'校园账号').waitFor();
 }finally{await page.evaluate(()=>window.releaseMigration())}

 await login('教师端','T001','Teacher@2026');
 await reset();
 await route('教师端','个人积分');
 await wallet.getByText('教师个人流水#0',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>[...new Set(reads)]),['ledger:T001']);
 await logout();
 console.log('Wallet paging, account isolation and historical search passed');

 await login('管理端','A001','Admin@2026');
 await route('管理端','积分与账务');
 const accounts=page.locator('.credit-workspace');
 await button(accounts,'积分流水').click();
 const input=accounts.getByPlaceholder('姓名、账号或业务');
 await input.fill('其他学生流水');
 await accounts.getByText('其他学生流水#0',{exact:true}).waitFor();
 await button(accounts,'下一页').click();
 await accounts.getByText('其他学生流水#15',{exact:true}).waitFor();
 await input.fill('其他学生流水#85');
 await accounts.getByText('其他学生流水#85',{exact:true}).waitFor();
 await button(accounts,'查看详情').click();
 await page.getByRole('dialog',{name:'积分流水详情'}).getByText('其他学生流水#85',{exact:true}).waitFor();
 await page.keyboard.press('Escape');
 await route('管理端','服务结算');
 const panel=page.locator('.settlement-workbench'),rows=panel.locator('.sw-table tbody tr');
 await reset();
 await panel.getByRole('tab',{name:'模型用量'}).click();
 await panel.locator('.sw-period select').selectOption('全部时间');
 await panel.getByText('计量场景#0',{exact:true}).waitFor();
 assert.equal(await rows.count(),15);
 await panel.locator('.sw-pages').getByText(/共 87 条/).waitFor();
 assert.match(await rows.nth(10).innerText(),/图片生成/);
 assert.deepEqual(await page.evaluate(()=>[...new Set([...reads.filter(x=>x.startsWith('token:')),...tokenReads.map(id=>'token:'+id)])].sort()),['token:S001','token:S101']);
 await button(panel,'下一页').click();
 await panel.getByText('计量场景#14',{exact:true}).waitFor();

 // Export walks the entire active query including rows outside this page.
 const download=page.waitForEvent('download');
 await button(panel,'导出表内记录').click();
 const chunks=[];
 for await(const chunk of await (await download).createReadStream())chunks.push(chunk);
 const csv=Buffer.concat(chunks).toString('utf8').split(/\r?\n/);
 assert.equal(csv.length,88);
 assert.match(csv[11],/media:media-1/);
 assert.match(csv.at(-1),/token:usage-85/);
 await panel.getByLabel('搜索结算记录').fill('计量场景#85');
 await panel.getByText('计量场景#85',{exact:true}).waitFor();
 assert.equal(await rows.count(),1);
 await button(rows.first(),'查看详情').click();
 await page.getByRole('dialog',{name:'结算详情'}).getByText('usage-85',{exact:true}).waitFor();
 await page.keyboard.press('Escape');
 await logout();

 await login('学生端','S001','Student@2026');
 await reset();
 await route('学生端','服务结算');
 await panel.getByRole('tab',{name:'收益分账'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>tokenReads),[]);
 assert.equal(await panel.getByRole('tab',{name:'模型用量'}).count(),0);
 assert.equal(await panel.getByText('计量场景#85',{exact:true}).count(),0);
 assert.deepEqual(await page.evaluate(()=>reads.filter(x=>x.startsWith('token:'))),[]);
 assert.deepEqual(errors,[]);
 console.log('Admin ledger, token and media pagination, filtered detail, full CSV and logout passed');
}catch(error){
 if(page&&!page.isClosed())console.error((await page.locator('body').innerText()).slice(-1200),await page.evaluate(()=>[...new Set(reads)]));
 throw error;
}finally{await browser?.close();await server.close()}
