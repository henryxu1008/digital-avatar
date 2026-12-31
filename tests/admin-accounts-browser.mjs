import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {emptyPersonal} from '../src/identity.ts';
import {startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';

const server=await startDemoServer('upstream-admin-accounts'),{origin}=server;
let browser;
try{
 browser=await chromium.launch();const page=await browser.newPage(),store=seedStore(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 // A small legacy directory mounts everyone and hides missing page dependencies.
 for(let i=0;i<70;i++)store.orgs.push({id:'branch-'+i,name:'管理分支'+i,parentId:'O00'});
 store.users.push({...store.users.find(u=>u.id==='A001'),id:'A-PEER',phone:'19900009997',name:'分支管理员',orgId:'branch-69'});
 store.personal['A-PEER']=emptyPersonal();
 await page.addInitScript(store=>{if(!localStorage.getItem('digital-avatar-demo-v2')){localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2','A001')}},store);
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('管理员账号'));
 await page.getByRole('heading',{name:'管理员账号'}).waitFor({timeout:60000});
 await page.getByRole('row').filter({hasText:'A-PEER'}).waitFor();
 assert.equal(await page.getByRole('row').filter({hasText:'A-PEER'}).count(),1);
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('用户与权限'));
 await page.getByRole('button',{name:'＋ 添加角色'}).click();
 await page.getByLabel('角色名称').fill('测试角色');
 await page.getByRole('button',{name:'保存权限'}).click();
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('管理员账号'));
 await page.getByRole('button',{name:'新增管理员'}).click();const dialog=page.getByRole('dialog',{name:'管理员账号设置'});
 await dialog.getByRole('button',{name:'所属组织',exact:true}).click();
 const search=page.getByRole('textbox',{name:'搜索组织'});await search.waitFor();await search.focus();await page.keyboard.press('Tab');
 assert.ok(await page.locator('.org-picker-popover,.dm-options').evaluate(el=>el.contains(document.activeElement)));
 await page.keyboard.press('Escape');await search.waitFor({state:'hidden'});await dialog.waitFor();
 await dialog.getByRole('button',{name:'所属组织',exact:true}).click();
 await search.fill('branch-69');
 await page.getByRole('button',{name:/管理分支69/}).click();
 await dialog.getByLabel('管理员账号').fill('A-TEST');await dialog.getByLabel('姓名').fill('测试管理员');await dialog.getByLabel('手机号').fill('19900009998');
 await dialog.getByLabel('登录密码',{exact:true}).fill('StrongPassword123');await dialog.getByLabel('确认密码',{exact:true}).fill('StrongPassword123');
 await dialog.getByRole('button',{name:'保存'}).click();
 const row=page.getByRole('row').filter({hasText:'A-TEST'});await row.waitFor();
 assert.ok((await row.textContent()).includes('测试角色'));
 assert.ok((await row.textContent()).includes('branch-69'));
 await page.getByRole('button',{name:'退出登录'}).click();
 await page.getByRole('button',{name:'管理端',exact:true}).click();
 await page.getByLabel('校园账号').fill('A-TEST');await page.getByPlaceholder('请输入密码').fill('StrongPassword123');await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.locator('nav.menu-scroll').waitFor();
 assert.equal(await page.getByRole('button',{name:'管理员账号'}).count(),0);
 assert.deepEqual(errors,[]);console.log('Administrator account browser flow passed');
}finally{await browser?.close();await server.close()}
