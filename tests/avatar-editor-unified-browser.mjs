import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';

const origin='http://127.0.0.1:4330';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4330','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1360,height:850}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},seedStore());
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('我的分身'));await page.reload();
 await page.getByRole('button',{name:'＋ 创建分身'}).click();
 const config=page.locator('.avatar-config'),tabs=config.locator('.avatar-config-tabs');
 await config.getByLabel('分身名称').fill('教师配置测试分身');
 await tabs.getByRole('button',{name:'人格',exact:true}).click();
 await config.getByLabel('身份设定').waitFor();
 assert.equal(await config.getByLabel('分身名称').count(),0,'personality is independently editable after draft creation');
 await page.getByRole('button',{name:'← 返回分身列表'}).click();
 const card=page.locator('.personal-avatar-card').filter({hasText:'教师配置测试分身'});await card.waitFor();
 await card.getByRole('button',{name:'配置'}).click();
 await page.locator('.avatar-config-tabs').getByRole('button',{name:'能力配置',exact:true}).click();
 assert.equal(await page.getByRole('switch',{name:'启用记忆',exact:true}).count(),0,'memory recall setting is managed from the memory page');
 await page.getByRole('button',{name:'管理个人记忆',exact:true}).click();
 await page.getByRole('heading',{name:'个人记忆',exact:true}).waitFor();
 await page.getByRole('button',{name:'我的分身',exact:true}).click();
 const refreshedCard=page.locator('.personal-avatar-card').filter({hasText:'教师配置测试分身'});await refreshedCard.getByRole('button',{name:'配置'}).click();
 await page.locator('.avatar-config-tabs').getByRole('button',{name:'人格',exact:true}).click();
 assert.equal(await page.getByLabel('身份设定').count(),1);
 assert.deepEqual(errors,[]);console.log('Personal avatar full-page create and configuration tabs passed');
}finally{await browser?.close();server.kill()}
