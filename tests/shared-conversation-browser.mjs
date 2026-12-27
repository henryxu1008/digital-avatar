import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {seedStore,activeUser,STORE_KEY} from '../src/identity.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5198','--strictPort'],{stdio:'ignore'});
let browser,page;
try{
 const origin='http://127.0.0.1:5198';for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001'),avatar=s.personal[seller.id].avatars[0].id;
 s=bindSkill(s,seller,'builtin-outline',avatar,true);s=saveTrainingProduct(s,seller,{name:'测试服务',description:'教学服务',avatarId:avatar,skillId:'builtin-outline',price:'1',consultationEnabled:true,policy:{category:'经济学与管理学',inputRate:'1',outputRate:'1',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id;s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 const key=encodeURIComponent('service:'+seller.id+':'+id);
 // Seed before boot so the legacy link is the first navigation. Refresh
 // only once the service is visible at its canonical address.
 browser=await chromium.launch();
 page=await browser.newPage({storageState:{cookies:[],origins:[{origin,localStorage:[{name:STORE_KEY,value:JSON.stringify(s)}]}]}});
 const start=page.getByRole('button',{name:'开始对话'});
 await page.goto(origin+'/#/service/'+key);
 await page.waitForURL(origin+'/service/'+key);
 await start.waitFor();
 await page.reload();
 await page.waitForURL(origin+'/service/'+key);
 await start.click({timeout:10000});
 await page.getByRole('textbox',{name:'会话消息'}).fill('请解释税收原则');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await page.getByRole('heading',{name:'访客登录'}).waitFor();
 await page.getByRole('button',{name:'注册账号'}).click();
 await page.getByRole('heading',{name:'注册访客账号'}).waitFor();
 console.log('分享预览、登录和注册切换通过');
}catch(e){console.error(e.message, (await page?.locator('body').innerText())?.slice(0,900));process.exitCode=1}finally{await browser?.close();server.kill()}
