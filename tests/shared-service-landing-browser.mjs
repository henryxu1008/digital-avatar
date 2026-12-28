import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4198';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4198','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const item={name:'财政学智能教授',intro:'完整服务介绍。'.repeat(70),providerName:'张盈',providerKind:'教师分身',category:'经济学与管理学 / 财政学',organization:'湖北经济学院 / 财政学院',title:'教授',consultationEnabled:true};
 let submitted;
 await page.route('**/api/service-sharing*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()==='POST'){const body=req.postDataJSON();if(body.action==='lead')submitted=body;return route.fulfill({json:body.action==='lead'?{id:'L-test'}:{ok:true}})}
  return route.fulfill({json:url.searchParams.get('view')==='status'?{configured:true}:{item}});
 });
 await page.goto(origin+'/#/service/'+encodeURIComponent('service:T001:test'));
 await page.getByRole('heading',{name:item.name}).waitFor();
 await page.waitForURL(origin+'/service/'+encodeURIComponent('service:T001:test'));
 await page.reload();
 await page.getByRole('heading',{name:item.name}).waitFor();
 assert.equal(await page.getByText(item.organization).count(),1);
 assert.equal(await page.getByText('教师分身',{exact:true}).count(),1);
 assert.equal(await page.getByText(item.intro).count(),1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
 await page.getByRole('button',{name:'咨询服务'}).click();
 await page.getByLabel('称呼').fill('测试用户');
 await page.getByLabel('联系方式',{exact:true}).fill('test@example.com');
 await page.getByLabel('咨询需求').fill('了解课程服务');
 await page.getByRole('checkbox').check();
 await page.getByRole('button',{name:'提交咨询'}).click();
 await page.getByText('咨询已登记，编号 L-test').waitFor();
 assert.equal(submitted.contact,'test@example.com');
 await page.getByRole('button',{name:'开始对话'}).click();
 await page.getByRole('heading',{name:'访客登录'}).waitFor();
 await page.getByRole('button',{name:'注册账号'}).click();
 await page.getByRole('heading',{name:'注册访客账号'}).waitFor();
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('visitor-market-return')),'service:T001:test');
 console.log('Shared service landing, inquiry and registration passed');
}finally{await browser?.close();server.kill()}

