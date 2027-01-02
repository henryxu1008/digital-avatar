import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {createCreditCode} from '../src/credit-governance.ts';
const origin='http://127.0.0.1:4197';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4197','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const route=page=>p.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent(page));
 await p.goto(origin);let store=seedStore();store=createCreditCode(store,activeUser(store,'A001'),{code:'WALLET-GIFT-20',amount:20,kind:'赠送',limit:5,expiresAt:new Date(Date.now()+86400000).toISOString()});await p.evaluate(value=>localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(value)),store);await p.reload();await button(p,'教师端').click();await button(p,'校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('T001');await p.getByPlaceholder('请输入密码').fill('Teacher@2026');await button(p,'登录').click();
 const sidebar=p.getByRole('navigation',{name:'教师端导航'});
 for(const name of ['教学工作台','资源广场','我的分身','我的资源','我的账户','运营实训'])await button(sidebar,name).waitFor();
 await button(sidebar,'我的资源').click();await button(sidebar,'知识库').click();await p.getByRole('heading',{name:'知识库',exact:true}).first().waitFor();
 const avatarNav=button(sidebar,'我的分身');
 if(await avatarNav.getAttribute('aria-expanded')!==null){if(await avatarNav.getAttribute('aria-expanded')!=='true')await avatarNav.click();await button(sidebar,'分身列表').click()}else await avatarNav.click();
 await route('我的分身');await button(p,'＋ 创建分身').click();
 const dialog=p.locator('.avatar-config');
 
 await p.getByLabel(/分身名称/).fill('教师备课助手');
 await button(p,'创建分身').click();
 await p.getByText('教师备课助手',{exact:true}).first().waitFor();
 await button(p,'← 返回分身列表').click();
 const card=p.locator('.personal-avatar-card').filter({hasText:'教师备课助手'});
 assert.deepEqual(await card.getByRole('button').allTextContents(),['对话测试','配置','提交审核']);
 await button(card,'对话测试').click();
 const testDialog=p.getByRole('dialog',{name:'分身对话测试'});await testDialog.waitFor();
 await button(testDialog,'关闭对话测试').click();await card.waitFor();
 await route('个人积分');const initial=Number(await p.locator('.wallet-total strong').innerText());await p.getByRole('tab',{name:'兑换码'}).click();await p.getByRole('textbox',{name:'兑换码',exact:true}).fill('WALLET-GIFT-20');
 await button(p,'核对兑换').click();await button(p.getByRole('dialog',{name:'确认兑换'}),'确认到账').click();
 assert.equal(Number(await p.locator('.wallet-total strong').innerText()),initial+20);
 await route('AI学习工作台');await p.locator('.teach-workspace').getByRole('heading',{name:'教学工作台'}).waitFor();
 assert.equal(await p.getByText('个人备课检索',{exact:true}).count(),0);
 await route('知识库');await p.getByRole('heading',{name:'知识库',exact:true}).first().waitFor();
 assert.deepEqual(errors,[]);console.log('Teacher personal browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
