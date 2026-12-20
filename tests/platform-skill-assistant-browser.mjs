import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:5408';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5408','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage(),errors=[];
 let accept=true;
 page.on('dialog',d=>accept?d.accept():d.dismiss());
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('技能管理'));
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));
  s.models.push({id:999,provider:'测试',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'}});
  s.modelRouting={scenes:{'通用对话':999},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false};
  localStorage.setItem(key,JSON.stringify(s));
 });
 await page.reload();
 const headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*','content-type':'application/json'};
 await page.route('https://model.example/v1/chat/completions',async route=>{
  if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
  await route.fulfill({status:200,headers,body:JSON.stringify({choices:[{message:{content:JSON.stringify({name:'案例分析平台技能',description:'分析案例',instruction:'区分事实与推论。'})}}],usage:{prompt_tokens:100,completion_tokens:50}})});
 });
 await page.getByRole('button',{name:/新增内置技能/}).click();
 let dialog=page.getByRole('dialog',{name:'新增内置技能'});
 assert.equal(await dialog.getByLabel('技能名称').count(),0);
 await dialog.getByLabel('技能创建指令').fill('根据案例分析事实与推论');
 await dialog.getByLabel('模型 API Key（仅本次使用）').fill('test-key');
 await dialog.getByRole('button',{name:'AI 生成草稿'}).click();
 await dialog.getByRole('button',{name:'填入技能表单'}).click();
 dialog=page.getByRole('dialog',{name:'检查内置技能草稿'});
 assert.equal(await dialog.getByLabel('技能名称').inputValue(),'案例分析平台技能');
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByText('案例分析平台技能',{exact:true}).waitFor();
 const s=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.ok(s.audits.some(a=>a.action.includes('平台技能草稿生成')));
 assert.equal(JSON.stringify(s).includes('test-key'),false);
 await page.getByRole('button',{name:/新增内置技能/}).click();
 dialog=page.getByRole('dialog',{name:'新增内置技能'});
 await dialog.getByLabel('技能创建指令').fill('整理课堂知识点');
 await dialog.getByRole('button',{name:'按原指令生成草稿'}).click();
 await dialog.getByRole('button',{name:'填入技能表单'}).click();
 dialog=page.getByRole('dialog',{name:'检查内置技能草稿'});
 assert.equal(await dialog.getByLabel('执行说明').inputValue(),'整理课堂知识点');
 await dialog.getByRole('button',{name:'返回创建助手'}).click();
 dialog=page.getByRole('dialog',{name:'新增内置技能'});
 await dialog.getByLabel('技能创建指令').fill('补充课堂案例');
 accept=false;
 await dialog.getByRole('button',{name:'取消'}).click();
 assert.equal(await dialog.isVisible(),true);
 accept=true;
 await dialog.getByRole('button',{name:'取消'}).click();
 await dialog.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 console.log('Platform skill assistant AI and direct flows passed');
}finally{await browser?.close();server.kill()}
