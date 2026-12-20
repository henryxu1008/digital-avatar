import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4298';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4298','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 const url=origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('我的分身');
 await page.goto(url);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts'),a=await import('/src/personal-avatar.ts'),k=await import('/src/student-skills.ts'),c=await import('/src/training-commerce.ts');
  let s=i.seedStore();const u=i.activeUser(s,'T001');
  s=a.saveAvatarProfile(s,u,{name:'锁定测试分身',intro:'测试',visibility:'仅自己'});
  const avatarId=s.personal[u.id].avatars.at(-1).id;
  s=k.bindSkill(s,u,'builtin-outline',avatarId,true);
  s=c.saveTrainingProduct(s,u,{name:'锁定测试商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
  s=c.changeTrainingProduct(s,u,c.productsFor(s,u)[0].id,'submit');
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });
 await page.reload();
 await page.getByRole('button',{name:/配置/}).first().click();
 await page.getByRole('button',{name:'能力配置'}).click();
 await page.getByRole('button',{name:'选择技能'}).click();
 const dialog=page.getByRole('dialog',{name:'选择技能库'});
 const check=dialog.getByRole('checkbox',{name:/学习提纲整理/});
 assert.equal(await check.isChecked(),true);assert.equal(await check.isDisabled(),true);
 assert.equal(await dialog.getByRole('button',{name:'移除 学习提纲整理'}).isDisabled(),true);
 assert.equal(await dialog.getByRole('button',{name:'清空可移除项'}).isDisabled(),true);
 await dialog.getByRole('button',{name:'取消'}).click();
 console.log('Published skill association protection passed');
}finally{await browser?.close();server.kill()}
