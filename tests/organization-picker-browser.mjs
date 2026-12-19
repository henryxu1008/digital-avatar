import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
const origin='http://127.0.0.1:4231';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4231','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 const s=seedStore();s.orgs=[{id:'O00',name:'湖北经济学院'},{id:'O01',name:'财政与公共管理学院',parentId:'O00'},{id:'O02',name:'2026级',parentId:'O01'}];
 s.users=s.users.map(u=>u.id==='S001'?{...u,orgId:'O02'}:u);
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1000,height:800}});
 await p.goto(origin);await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},s);
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('用户管理'));await p.reload();
 await p.getByRole('heading',{name:'用户管理'}).waitFor();
 if(process.env.DIRECTORY_SCREENSHOT)await p.screenshot({path:process.env.DIRECTORY_SCREENSHOT,fullPage:true});
 for(const [tab,header] of [['管理员','管理角色'],['教师','授课信息'],['学生','学籍与班级'],['访客','账户信息']]){
  await p.locator('.user-directory-tabs button').filter({hasText:tab}).click();
  await p.getByRole('columnheader',{name:header,exact:true}).waitFor();
  assert.equal(await p.getByRole('columnheader',{name:'所属组织',exact:true}).count(),tab==='访客'?0:1);
  if(process.env.DIRECTORY_SCREENSHOT)await p.screenshot({path:process.env.DIRECTORY_SCREENSHOT.replace('.png','-'+tab+'.png'),fullPage:true});
 }
 await p.locator('.user-directory-tabs button').filter({hasText:'全部用户'}).click();
 const picker=p.getByRole('button',{name:'所属组织',exact:true});await picker.click();
 await p.getByLabel('搜索组织').fill('2026级');await p.getByRole('button',{name:'2026级',exact:true}).click();
 assert.equal(await p.locator('.user-directory-table tbody tr').count(),1);
 await p.getByLabel('包含下级组织').check();
 await p.getByRole('button',{name:'重置'}).click();
 await p.getByRole('row').filter({hasText:'S001'}).getByRole('button',{name:'编辑'}).click();
 const dialog=p.getByRole('dialog',{name:'编辑用户'});await dialog.getByRole('button',{name:'所属组织'}).click();
 await p.keyboard.press('Escape');assert.equal(await dialog.count(),1);
 await dialog.getByRole('button',{name:'所属组织'}).click();await dialog.getByLabel('搜索组织').fill('财政与公共管理学院');
 await dialog.getByRole('button',{name:'财政与公共管理学院',exact:true}).click();await dialog.getByRole('button',{name:'保存'}).click();
 await dialog.waitFor({state:'hidden'});await p.getByRole('row').filter({hasText:'S001'}).filter({hasText:'财政与公共管理学院'}).waitFor();
 await p.setViewportSize({width:600,height:800});
 assert.equal(await p.locator('.user-directory-table th').count(),6);
 assert.equal(await p.locator('.user-directory-table').evaluate(el=>el.scrollWidth>=el.clientWidth),true);
 console.log('Organization picker browser flow passed');
}finally{await browser?.close();server.kill()}
