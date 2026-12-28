import {readPersistedStore} from './persisted-store.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4261';
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4261','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 const seed=legacySeedStore(),base=seed.courses.find(c=>c.id===1),cls=seed.classes.find(c=>c.id===base.classId);
 const avatar={id:991,name:'测试教师分身',intro:'教学辅导',identity:'教师',style:'清晰',visibility:'仅自己'};
 const store={...seed,classes:[...seed.classes,{...cls,id:'C99',name:'测试二班'}],
  courses:[...seed.courses.map(c=>c.id===1?{...c,courseGroupId:'batch-group'}:c),{...base,id:999,classId:'C99',courseGroupId:'batch-group'}],
  personal:{...seed.personal,T001:{...seed.personal.T001,avatars:[avatar]}}};
 browser=await chromium.launch();const page=await browser.newPage();
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},store);
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('课程管理'));await page.reload();
 const card=page.locator('.teacher-course-card').filter({hasText:base.name}).first();
 await card.getByRole('button',{name:'关联分身'}).click();
 const dialog=page.getByRole('dialog',{name:'关联课程分身'});
 await dialog.getByLabel('教师分身').selectOption('991');
 await dialog.getByLabel(/全选/).check();
 await dialog.getByRole('button',{name:/保存关联|保存默认分身/}).click();
 await dialog.waitFor({state:'hidden'});
 const saved=await readPersistedStore(page);
 for(const id of [1,999])assert.equal(saved.courses.find(c=>c.id===id).courseAvatar.avatarId,991);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));await page.reload();
 await page.locator('.course-avatar-badge').getByText('测试教师分身').waitFor();
 console.log('Course avatar multi-class selection passed');
}finally{await browser?.close();vite.kill()}
