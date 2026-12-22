import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:4301';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4301','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage();
 await page.route('**/api/skill-gateway',async route=>{
  const body=route.request().postDataJSON();
  if(body?.action==='provider-status')return route.fulfill({json:{saved:[]}});
  if(route.request().method()==='GET')return route.fulfill({json:{canManage:true,balance:100,config:{
   revision:1,kind:'cloud-compatible',endpoint:'https://model.example/v1',model:'test-model',hasKey:true,inputRate:'2',outputRate:'4',
   policy:{enabled:true,roles:['教师端','学生端'],instructions:'生成技能草稿',examples:[]}
  }}});
  return route.fulfill({json:{}});
 });
 await page.goto(origin);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 await page.reload();
 await page.getByRole('heading',{name:'模型目录'}).waitFor();
 assert.equal(await page.getByText('学生课程 AI 答疑服务',{exact:true}).count(),0);
 assert.equal(await page.getByText('技能生成服务',{exact:true}).count(),0);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能库'));
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.reload();
 await page.getByRole('button',{name:'创建技能'}).click();
 assert.equal(await page.locator('.personal-skill-studio').getByRole('button',{name:'AI 生成草稿'}).count(),1);
 console.log('Automatic platform skill configuration UI passed');
}finally{await browser?.close();server.kill()}
