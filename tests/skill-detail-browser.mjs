import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:5397';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5397','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:2560,height:960}});
 await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts'),k=await import('/src/student-skills.ts'),p=await import('/src/skill-package.ts');
  let s=i.seedStore();
  for(const id of ['S001','T001']){
   const u=i.activeUser(s,id),pkg=p.makeSkillPackage('现代技能','课程资料整理','先整理资料再输出摘要',[{path:'references/guide.md',encoding:'utf8',content:'参考内容'}]);
   s=k.saveSkill(s,u,{name:'现代技能',description:'课程资料整理',kind:'prompt',config:'先整理资料再输出摘要',fields:[],outputSchema:'{"type":"object"}',avatarIds:[],enabled:true,skillPackage:pkg});
  }
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });
 for(const [id,role] of [['S001','学生端'],['T001','教师端']]){
  await page.evaluate(id=>sessionStorage.setItem('digital-avatar-session-v2',id),id);
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('技能库'));await page.reload();
  await page.getByRole('button',{name:'查看技能 现代技能'}).click();
  const d=page.getByRole('dialog',{name:'技能详情'});
  await d.getByText('先整理资料再输出摘要',{exact:true}).waitFor();
  const bounds=await d.boundingBox();assert.ok(bounds&&bounds.width<=760&&bounds.x>800);
  await d.getByRole('button',{name:'技能包',exact:true}).click();
  await d.getByRole('button',{name:'references/guide.md'}).click();await d.getByText('参考内容',{exact:true}).waitFor();
  await d.getByRole('button',{name:'使用情况',exact:true}).click();await d.getByText('使用分身',{exact:true}).waitFor();
  await d.getByRole('button',{name:'编辑配置'}).click();
  await page.getByRole('heading',{name:'编辑技能'}).waitFor();
  await page.getByRole('button',{name:'技能包',exact:true}).click();
  await page.getByRole('button',{name:'references/guide.md'}).waitFor();
  await page.getByRole('button',{name:'技能配置',exact:true}).click();
  await page.getByLabel(/用途说明/).fill('更新后的课程资料整理');
  await page.getByRole('button',{name:'保存技能'}).click();
  await d.getByText('更新后的课程资料整理',{exact:true}).waitFor();
  await d.getByRole('button',{name:'技能包',exact:true}).click();
  await d.getByRole('button',{name:'references/guide.md'}).click();await d.getByText('参考内容',{exact:true}).waitFor();
  await page.keyboard.press('Escape');assert.equal(await d.count(),0);
  await page.setViewportSize({width:390,height:760});await page.getByRole('button',{name:'查看技能 现代技能'}).click();
  const mobile=await d.boundingBox();assert.ok(mobile&&mobile.width<=390&&mobile.x>=0);
  await d.getByRole('button',{name:'关闭技能详情'}).click();await page.setViewportSize({width:2560,height:960});
 }
 console.log('Student and teacher skill detail layout and package preview passed');
}finally{await browser?.close();server.kill()}
