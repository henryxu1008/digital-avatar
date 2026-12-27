import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {readPersistedStore,seedPersistedStore} from './persisted-store.mjs';
const origin='http://127.0.0.1:4192';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4192','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();let confirmations=0;p.on('dialog',async d=>{confirmations++;await d.accept()});
 const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 async function login(_role,id){await p.evaluate(id=>sessionStorage.setItem('digital-avatar-session-v2',id),id);await p.reload();await btn(p,'退出登录').waitFor()}
 const logout=()=>btn(p,'退出登录').click();
 await p.goto(origin,{waitUntil:'commit'});
 await p.waitForFunction(()=>!!JSON.parse(localStorage.getItem('digital-avatar-demo-v2'))?.personal?.S001,undefined,{timeout:60000});
 const fixture=await readPersistedStore(p);
 fixture.personal.S001.learningArtifacts=[{id:'community-fixture',kind:'学习笔记快照',sourceId:'fixture-note',title:'测试成果',content:'公开测试内容',courseId:1,materials:[],createdAt:new Date().toISOString()}];
 await seedPersistedStore(p,fixture);
 await login('学生端','S001');
 await route('学生端','我的作品');await btn(p,'＋ 创建作品').click();let dialog=p.getByRole('dialog',{name:'作品编辑'});
 assert.equal(await btn(dialog,'保存草稿').isEnabled(),false);await dialog.getByLabel('作品名称').fill('未保存');await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal(confirmations,1);
 await btn(p,'＋ 创建作品').click();dialog=p.getByRole('dialog',{name:'作品编辑'});await dialog.getByRole('button',{name:/测试成果/}).click();await dialog.getByLabel('作品名称').fill('临时草稿');await dialog.getByLabel('作品简介').fill('删除测试');await btn(dialog,'保存草稿').click();
 await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});await btn(dialog,'删除草稿').click();await dialog.waitFor({state:'hidden'});assert.equal(confirmations,2);
 await btn(p,'＋ 创建作品').click();dialog=p.getByRole('dialog',{name:'作品编辑'});
 await dialog.getByRole('button',{name:/测试成果/}).click();await dialog.getByLabel('作品名称').fill('课程作品测试');await dialog.getByLabel('作品简介').fill('课程案例');await btn(dialog,'保存草稿').click();
 await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});await dialog.getByRole('checkbox').check();await btn(dialog,'提交公开审核').click();
 await logout();await login('管理端','A001');await route('管理端','内容审核');await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});assert.equal(await btn(dialog,'确认审核').isEnabled(),false);await dialog.getByLabel('审核决定').selectOption('通过');await dialog.getByLabel('审核理由').fill('内容符合要求');await btn(dialog,'确认审核').click();
 await logout();await login('学生端','S001');await route('学生端','社区动态');await p.getByRole('heading',{name:'社区动态'}).waitFor();await p.getByLabel('搜索作品').fill('不存在');await btn(p,'清除筛选').click();await btn(p,'收藏').click();assert.ok(await btn(p,'已收藏').isVisible());await btn(p,'我的收藏').click();await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});await dialog.getByLabel('写下你的评价').fill('值得学习');await btn(dialog,'发表评论').click();await dialog.getByText(/值得学习/).waitFor();await dialog.locator('.community-feedback-delete').click();await dialog.getByText('还没有评价').waitFor();await btn(dialog,'关闭作品详情').click();await dialog.waitFor({state:'hidden'});
 console.log('Community publication, review and interaction passed');
}finally{if(browser)await browser.close();server.kill()}
