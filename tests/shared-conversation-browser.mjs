import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5198','--strictPort'],{stdio:'ignore'});
let browser,page;
try{
 const origin='http://127.0.0.1:5198';for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();page=await browser.newPage();await page.goto(origin);
 const key=await page.evaluate(async()=>{
  const {seedStore}=await import('/src/identity.ts');const {activeUser}=await import('/src/identity.ts');
  const {bindSkill}=await import('/src/student-skills.ts');const {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor}=await import('/src/training-commerce.ts');
  let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001'),avatar=s.personal[seller.id].avatars[0].id;
  s=bindSkill(s,seller,'builtin-outline',avatar,true);s=saveTrainingProduct(s,seller,{name:'测试服务',description:'教学服务',avatarId:avatar,skillId:'builtin-outline',price:'1',consultationEnabled:true,policy:{category:'经济学与管理学',inputRate:'1',outputRate:'1',freeCourseIds:[]}});
  const id=productsFor(s,seller)[0].id;s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
  localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));return 'service:'+seller.id+':'+id;
 });
 await page.goto(origin+'/#/service/'+encodeURIComponent(key));await page.reload();
 await page.getByRole('button',{name:'开始对话'}).click({timeout:10000});
 await page.getByRole('textbox',{name:'会话消息'}).fill('请解释税收原则');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await page.getByRole('heading',{name:'访客登录'}).waitFor();
 await page.getByRole('button',{name:'注册账号'}).click();
 await page.getByRole('heading',{name:'注册访客账号'}).waitFor();
 console.log('分享预览、登录和注册切换通过');
}catch(e){console.error(e.message, (await page?.locator('body').innerText())?.slice(0,900));process.exitCode=1}finally{await browser?.close();server.kill()}
