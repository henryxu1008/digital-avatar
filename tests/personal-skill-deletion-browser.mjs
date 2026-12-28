import {readPersistedStore} from './persisted-store.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:5398';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5398','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:2560,height:960}});
 await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts'),a=await import('/src/personal-avatar.ts'),k=await import('/src/student-skills.ts');
  let s=i.seedStore();
  for(const id of ['S001','T001']){
   const user=i.activeUser(s,id);
   if(!s.personal[id].avatars.length)s=a.saveAvatarProfile(s,user,{name:'测试分身',intro:'测试',visibility:'仅自己'});
   s=k.saveSkill(s,user,{name:'关联测试技能',description:'测试',kind:'prompt',config:'整理提纲',fields:[],outputSchema:'{"type":"object"}',avatarIds:[],enabled:true});
   const skill=k.skillsFor(s,user).find(x=>x.name==='关联测试技能');
   s=k.bindSkill(s,user,skill.id,s.personal[id].avatars[0].id,true);
  }
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });
 for(const [id,role] of [['S001','学生端'],['T001','教师端']]){
  await page.evaluate(id=>sessionStorage.setItem('digital-avatar-session-v2',id),id);
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('技能库'));
  await page.reload();
  await page.getByRole('button',{name:'查看技能 关联测试技能'}).click();
  await page.getByRole('dialog',{name:'技能详情'}).getByRole('button',{name:'删除',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'删除技能确认'});
  const bounds=await dialog.boundingBox();
  assert.ok(bounds&&bounds.width<=440&&bounds.x>900,'Delete confirmation should remain compact and centered on wide screens');
  assert.equal(await dialog.getByRole('button',{name:'取消'}).evaluate(el=>el===document.activeElement),true);
  await dialog.getByText(/同时解除与 1 个分身/).waitFor();
  await dialog.getByRole('button',{name:'取消'}).click();
  await page.getByRole('dialog',{name:'技能详情'}).getByRole('button',{name:'删除',exact:true}).click();
  await dialog.getByRole('button',{name:'确认删除'}).click();
  await page.reload();
  await page.getByRole('heading',{name:'技能库'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'查看技能 关联测试技能'}).count(),0);
  const avatars=(await readPersistedStore(page)).personal[id].avatars.length;
  assert.ok(avatars>0);
 }
 console.log('Student and teacher linked skill deletion passed');
}finally{await browser?.close();server.kill()}
