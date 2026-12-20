import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {saveStudentGroup} from '../src/class-groups.ts';

let store=seedStore();
store=saveStudentGroup(store,activeUser(store,'T001'),{classId:'C01',name:'实验讨论第一组',studentIds:['S001']});
assert.equal(store.studentGroups.length,1);
const origin='http://127.0.0.1:4291',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4291','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.addInitScript(s=>{if(!localStorage.getItem('digital-avatar-demo-v2')){localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')}},store);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));
 const workspace=page.locator('.conversation-home'),button=(name)=>workspace.getByRole('button',{name,exact:true});
 await button('小组讨论').click();let dialog=page.getByRole('dialog',{name:'小组讨论'});
 await dialog.getByLabel('搜索教学分组').fill('不存在的分组');await dialog.getByText('没有匹配的分组').waitFor();
 await dialog.getByRole('button',{name:'清除搜索'}).click();assert.equal(await dialog.getByRole('button',{name:'管理教学分组'}).count(),0);
 await dialog.getByRole('button',{name:/实验讨论第一组/}).click();await workspace.getByRole('heading',{name:'实验讨论第一组'}).waitFor();
 await workspace.locator('.chat-group-label').getByText('小组讨论',{exact:true}).waitFor();
 await button('查看成员').click();let members=page.getByRole('dialog',{name:'小组成员'});
 await members.getByText(/组员 · 本人/).waitFor();assert.equal(await members.getByRole('button',{name:'设置分工'}).count(),0);
 await members.getByRole('button',{name:'关闭',exact:true}).click();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('教学驾驶舱'));await page.reload();
 await button('小组讨论').click();await page.getByRole('dialog',{name:'创建小组讨论'}).getByRole('button',{name:'已有小组'}).click();dialog=page.getByRole('dialog',{name:'小组讨论'});
 await dialog.getByRole('button',{name:/实验讨论第一组/}).click();await button('查看成员').click();
 members=page.getByRole('dialog',{name:'小组成员'});
 const studentName=store.users.find(u=>u.id==='S001').name;
 await members.locator('.teaching-member').filter({hasText:studentName}).getByRole('button',{name:'设置分工'}).click();
 await members.getByLabel('角色分工').fill('记录员');await members.getByRole('button',{name:'保存',exact:true}).click();
 await members.getByText('角色分工已保存。').waitFor();await members.getByRole('button',{name:'关闭',exact:true}).click();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));await page.reload();
 await button('小组讨论').click();await page.getByRole('dialog',{name:'小组讨论'}).getByRole('button',{name:/实验讨论第一组/}).click();
 await button('查看成员').click();members=page.getByRole('dialog',{name:'小组成员'});await members.getByText(/记录员 · 本人/).waitFor();
 await members.getByRole('button',{name:'关闭',exact:true}).click();
 await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('digital-avatar-demo-v2'));s.studentGroups=[];localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s))});await page.reload();
 await button('小组讨论').click();await page.getByRole('dialog',{name:'小组讨论'}).getByText('暂无授权教学分组').waitFor();
 await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).click();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('教学驾驶舱'));await page.reload();
 await button('小组讨论').click();await page.getByRole('dialog',{name:'创建小组讨论'}).getByRole('button',{name:'已有小组'}).click();dialog=page.getByRole('dialog',{name:'小组讨论'});
 await dialog.getByRole('button',{name:'管理教学分组'}).click();await page.getByRole('heading',{name:'班级分组',exact:true}).waitFor();
 console.log('Teaching group conversation browser flow passed');
}finally{await browser?.close();server.kill()}
