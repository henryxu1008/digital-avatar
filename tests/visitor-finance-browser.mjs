import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {legacySeedStore} from './legacy-demo-store.ts';

const store=legacySeedStore();
const time='2026-12-20T08:00:00Z';
const ledger=Array.from({length:32},(_,i)=>({orderId:'allocation:'+i,amount:10,time}));
ledger.unshift({orderId:'usage-test',amount:-2,time});
store.visitorAccounts=[{id:'V001',name:'访客测试',status:'启用',points:318,ledger,createdAt:time}];
store.serviceUsage=[{id:'usage-test',sessionId:'missing-session',productId:'test',productName:'复习助手',version:'1',ownerId:'S001',buyerId:'visitor:V001',inputRate:'1',outputRate:'2',inputTokens:1000,outputTokens:500,points:2,time,estimated:true}];
const origin='http://127.0.0.1:4297';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4297','--strictPort'],{stdio:'ignore'});
let browser,remoteServer;
try{
  for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1920,height:1080}});
  await page.goto(origin+'/#/visitor');
  await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-visitor','V001')},store);
  await page.reload();
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('我的账户').click();
  await button('下一页').click();
  await page.getByText('第 2/3 页',{exact:false}).waitFor();
  await page.getByLabel('积分变动类型').selectOption('支出');
  await page.locator('.visitor-ledger tbody tr').waitFor();
  assert.equal(await page.locator('.visitor-ledger tbody tr').count(),1);
  await button('查看会话计量').click();
  await page.locator('tr.service-usage-focused').waitFor();
  assert.equal(await button('查看会话').count(),0);
  await page.getByLabel('搜索计量记录').fill('不存在');
  await page.locator('.customer-usage-search').getByRole('button',{name:'清除筛选',exact:true}).click();
  assert.equal(await page.getByLabel('搜索计量记录').inputValue(),'');
  await button('返回我的账户').click();
  await page.getByLabel('搜索积分流水').fill('复习助手');
  await page.locator('.visitor-ledger tbody tr').waitFor();
  assert.equal(await page.locator('.visitor-ledger tbody tr').count(),1);
  await page.locator('.visitor-language-select').selectOption('en');
  await page.getByRole('heading',{name:'My Account'}).waitFor();
  await page.getByLabel('Search Credit Ledger').waitFor();
  await page.getByRole('button',{name:'View Usage Details'}).click();
  await page.getByRole('heading',{name:'Conversation Usage'}).waitFor();
  await page.getByRole('button',{name:'Back to My Account'}).click();
  await page.locator('.visitor-language-select').selectOption('zh');
  await button('服务记录').click();
  await page.setViewportSize({width:375,height:812});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const remoteOrigin='http://127.0.0.1:4298';
  remoteServer=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4298','--strictPort'],{
    stdio:'ignore',env:{...process.env,VITE_PAYMENT_SERVICE:'true'}
  });
  for(let i=0;i<80;i++){try{if((await fetch(remoteOrigin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
  const remote=await browser.newPage();
  let requests=0;
  await remote.route('**/api/payments',route=>{
    requests++;
    return route.fulfill({status:requests===1?503:200,json:requests===1?{error:'余额暂不可用'}:
      {ready:true,owner:'visitor:V001',balance:321,orders:[],ledger:[]}});
  });
  await remote.goto(remoteOrigin+'/#/visitor');
  await remote.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-visitor','V001')},store);
  await remote.reload();
  await remote.getByRole('button',{name:'我的账户',exact:true}).click();
  await remote.getByRole('button',{name:'重新加载余额'}).click();
  await remote.getByText('321.0000',{exact:true}).waitFor();
  assert.equal(await remote.getByRole('button',{name:'重新加载余额'}).count(),0);
  console.log('Visitor finance interactions passed');
}finally{await browser?.close();server.kill();remoteServer?.kill()}
