import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readPersistedStore} from './persisted-store.mjs';
const origin='http://127.0.0.1:4214';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4214','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(async origin=>{
  const i=await import('/src/identity.ts'),a=await import('/src/personal-avatar.ts'),k=await import('/src/student-skills.ts'),c=await import('/src/training-commerce.ts');
  let s=i.seedStore();const u=i.activeUser(s,'S001'),id=s.personal[u.id].avatars[0].id;
  s=a.saveSoul(s,u,id,{identity:'经济学教师',values:'尊重证据',style:'案例讲解',boundaries:'拒绝代考'});
  s=k.bindSkill(s,u,'builtin-outline',id,true);
  s=c.saveTrainingProduct(s,u,{name:'测试商品',description:'整理提纲',avatarId:id,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
  s.models=[{id:1,name:'test-model',provider:'本地',enabled:true,pointRates:{inputRate:'2',outputRate:'4'},connection:{kind:'local-compatible',endpoint:origin+'/mock/v1'}}];
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2',u.id);
 },origin);
 let sent;
 await page.route('**/mock/v1/chat/completions',async route=>{sent=route.request().postDataJSON();await route.fulfill({json:{choices:[{message:{content:'测试回复'}}],usage:{prompt_tokens:1000,completion_tokens:500}}})});
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能商品'));await page.reload();
 await page.locator('tr').filter({hasText:'测试商品'}).getByRole('button',{name:'编辑'}).click();
 const dialog=page.getByRole('dialog',{name:'编辑智能服务'});
 await dialog.getByText('查看继承人格与测试对话').click();
 await dialog.getByLabel('测试问题').fill('解释税收');
 await dialog.getByRole('button',{name:'发送测试'}).click();await dialog.getByText('测试回复').waitFor();
 for(const text of ['经济学教师','尊重证据','案例讲解','拒绝代考'])assert.ok(sent.messages[0].content.includes(text));
 await dialog.getByLabel('测试问题').fill('继续举例');await dialog.getByRole('button',{name:'发送测试'}).click();
 await dialog.getByText('测试回复').last().waitFor();
 assert.ok(sent.messages.some(m=>m.role==='assistant'&&m.content==='测试回复'));
 await dialog.getByRole('button',{name:'清空测试会话'}).click();
 const usage=(await readPersistedStore(page)).tokenUsage.filter(x=>x.scene==='服务人格测试');
 assert.equal(usage.length,2);assert.equal(usage[0].points,4);
 assert.deepEqual(errors,[]);console.log('Product personality preview passed');
}finally{await browser?.close();server.kill()}
