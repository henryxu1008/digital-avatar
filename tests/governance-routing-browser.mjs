import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedPublishedProduct} from './product-fixture.mjs';
const origin='http://127.0.0.1:4200',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4200','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();p.setDefaultTimeout(10000);p.on('dialog',d=>d.accept());
 const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
 await p.goto(origin);await seedPublishedProduct(p);await btn(p,'管理端').click();await btn(p,'校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill('A001');await p.getByPlaceholder('请输入密码').fill('Admin@2026');await btn(p,'登录').click();await btn(p,'退出登录').waitFor();
 const route=page=>p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent(page));
 await route('商品管理');const product=p.getByRole('article').filter({hasText:'测试学习商品'});await btn(product,'下架').click();await product.getByText(/草稿或已下架/).waitFor();
 await p.goto(origin+'/#/visitor');await p.getByRole('heading',{name:'资源广场'}).waitFor();assert.equal(await p.locator('.directory-card').filter({hasText:'测试学习商品'}).count(),0);
 await p.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));const m=s.models.find(m=>m.enabled);m.name='test-model';m.connection={kind:'cloud-compatible',endpoint:'https://example.com/v1'};localStorage.setItem(key,JSON.stringify(s))});
 await p.reload();
 await route('场景路由');await p.getByLabel('全自动选模').uncheck();await p.getByLabel('文本默认模型').selectOption({index:1});await btn(p,'保存配置').click();await btn(p,'路由与回答测试').click();const preview=p.getByRole('dialog',{name:'路由与回答测试'});await preview.waitFor();assert.equal(await preview.getByLabel('模拟身份').inputValue(),'T001');await preview.getByLabel('测试问题').waitFor();
 console.log('Product governance and model routing passed');
}finally{await browser?.close();server.kill()}
