import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4241';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4241','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},legacySeedStore());
 async function open(title){await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent(title));await page.reload()}
 await open('积分账户');
 await page.getByRole('heading',{name:'积分账户',exact:true}).waitFor();
 await page.getByRole('button',{name:'积分流水',exact:true}).click();
 await page.getByPlaceholder('姓名、账号或业务').waitFor();
 await page.getByRole('button',{name:'查看详情',exact:true}).first().click();
 await page.getByRole('dialog',{name:'积分流水详情'}).waitFor();
 await page.getByRole('dialog',{name:'积分流水详情'}).getByRole('button',{name:'关闭'}).click();
 await page.getByRole('button',{name:'对账核查',exact:true}).click();
 await page.getByRole('heading',{name:'账本差异核查'}).waitFor();
 await open('积分发放');
 await page.getByRole('heading',{name:'积分发放',exact:true}).waitFor();
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 await page.getByRole('heading',{name:'自动积分发放'}).waitFor();
 await open('服务结算');
 await page.getByRole('tab',{name:'结算规则'}).click();
 await page.getByRole('heading',{name:'平台抽成规则'}).waitFor();
 const rate=page.getByLabel('抽成比例（%）');
 await rate.fill('37');
 await page.getByRole('tab',{name:'调用记录'}).click();
 await page.getByRole('tab',{name:'结算规则'}).click();
 assert.equal(await rate.inputValue(),'37','switching tabs must preserve the draft');
 const prompt=page.waitForEvent('dialog');
 const logout=page.getByRole('button',{name:'退出登录'}).click();
 const confirmation=await prompt;
 assert.match(confirmation.message(),/结算规则尚未保存/);
 await confirmation.dismiss();await logout;
 await page.getByRole('heading',{name:'服务结算',exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('积分与账务导航检查通过');
}finally{await browser?.close();server.kill()}
