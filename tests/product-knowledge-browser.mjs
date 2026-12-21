import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveAvatarCapabilities} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveKnowledge,knowledgeFor,addKnowledgeEntry} from '../src/personal-knowledge.ts';

const origin='http://127.0.0.1:4296';
let s=seedStore();const owner=activeUser(s,'T001');
s=saveAvatarProfile(s,owner,{name:'知识分身',intro:'教学',visibility:'仅自己'});
const avatarId=s.personal[owner.id].avatars.at(-1).id;
s=bindSkill(s,owner,'builtin-outline',avatarId,true);
s=saveKnowledge(s,owner,{name:'税收知识库',intro:''});const base=knowledgeFor(s,owner)[0];
s=addKnowledgeEntry(s,owner,base.id,{sourceType:'手工文本',title:'税收原则',content:'税收原则包括公平与效率。'});
s=saveAvatarCapabilities(s,owner,avatarId,[base.id],[]);
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4296','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(store=>{
  sessionStorage.setItem('digital-avatar-session-v2','T001');
  if(!localStorage.getItem('digital-avatar-demo-v2'))localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));
 },s);
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('技能商品'));
 await page.getByRole('button',{name:/新建智能服务/}).click();
 const dialog=page.getByRole('dialog',{name:'新建智能服务'});
 await dialog.getByLabel('服务名称').fill('税收服务');
 await dialog.getByLabel('关联分身').selectOption(String(avatarId));
 await dialog.getByLabel('关联技能').selectOption('builtin-outline');
 const picker=dialog.getByRole('region',{name:'服务知识资料授权'});
 await picker.getByPlaceholder('资料名称或知识库').fill('税收');
 await picker.getByRole('checkbox',{name:/税收原则/}).check();
 assert.ok(await picker.getByText('已选 1 项').isVisible());
 await picker.getByRole('checkbox',{name:/税收原则/}).uncheck();
 assert.ok(await picker.getByText('已选 0 项').isVisible());
 await picker.getByRole('checkbox',{name:/税收原则/}).check();
 await dialog.getByLabel('服务与交付说明').fill('解释税收原则');
 await dialog.getByRole('button',{name:'保存草稿'}).click();
 await dialog.waitFor({state:'hidden'});
 await page.getByText('税收服务',{exact:true}).waitFor();
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',store=JSON.parse(localStorage.getItem(key)),personal=store.personal.T001;
  personal.trainingProducts.find(p=>p.name==='税收服务').status='已发布';
  const entry=personal.knowledgeBases[0].entries[0];entry.content='税收原则强调公平、效率与规范。';entry.updatedAt='2027-01-01T00:00:00.000Z';
  localStorage.setItem(key,JSON.stringify(store));
 });
 await page.reload();
 await page.getByText('暂停使用',{exact:true}).waitFor();
 page.once('dialog',d=>d.dismiss());
 await page.getByRole('button',{name:'下架并修改'}).click();
 assert.equal(await page.getByRole('dialog',{name:'编辑智能服务'}).count(),0);
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'下架并修改'}).click();
 const edit=page.getByRole('dialog',{name:'编辑智能服务'}),recovery=edit.getByRole('region',{name:'服务知识资料授权'});
 await recovery.getByText('查看当前版本',{exact:true}).click();
 await recovery.getByText('税收原则强调公平、效率与规范。',{exact:true}).waitFor();
 await recovery.getByRole('button',{name:'授权此版本'}).click();
 await edit.getByRole('button',{name:'保存草稿'}).click();
 await edit.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 console.log('Product knowledge authorization interaction passed');
}finally{await browser?.close();server.kill()}
