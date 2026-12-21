import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
const origin='http://127.0.0.1:4267';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4267','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin+'/#/visitor');
 await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-visitor','V001')},seedStore());
 await p.reload();const btn=n=>p.getByRole('button',{name:n,exact:true});
 await btn('我的账户').click();await btn('充值积分').click();
 await p.getByRole('dialog',{name:'充值积分'}).waitFor();
 await p.getByRole('button',{name:/自定义金额/}).click();
 await p.getByLabel('充值金额（元）').fill('0');assert.equal(await btn('确认充值').isDisabled(),true);
 await p.getByLabel('充值金额（元）').fill('12.34');await p.getByText('预计到账 1,234 积分').waitFor();
 await btn('微信支付').click();await btn('确认充值').click();await btn('模拟支付成功').click();
 await p.getByRole('heading',{name:'已到账'}).waitFor();await btn('关闭充值').click();
 await p.getByText('模拟充值',{exact:true}).waitFor();
 const points=await p.locator('.visitor-balance strong').innerText();assert.equal(points,'1334.0000');
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('支付与充值'));
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));await p.reload();
 await p.getByRole('heading',{name:'支付与充值'}).waitFor();
 await btn('配置收款方式').first().click();await p.getByRole('dialog',{name:'配置支付宝'}).waitFor();
 await p.getByText('PAY_ALIPAY_APP_ID',{exact:true}).waitFor();await btn('完成').click();
 await btn('充值设置').click();await btn('添加套餐').click();await btn('保存配置').click();await p.getByText('配置已保存。').waitFor();
 await btn('充值订单').click();
 await p.getByRole('cell',{name:'已到账',exact:true}).waitFor();assert.deepEqual(errors,[]);
 console.log('Payment browser flow passed');
}finally{await browser?.close();server.kill()}
