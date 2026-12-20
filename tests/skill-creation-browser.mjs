import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4297';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4297','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 const url=origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('技能库');
 await page.goto(url);
 await page.getByRole('button',{name:'技能创建助手'}).waitFor();
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));
  s.models.push({id:999,provider:'测试',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'},pointRates:{inputRate:'2',outputRate:'4'}});
  s.modelRouting={scenes:{'通用对话':999},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false};
  localStorage.setItem(key,JSON.stringify(s));
 });
 await page.reload();
 const headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*','content-type':'application/json'};
 let omitUsage=false;
 await page.route('https://model.example/v1/chat/completions',async route=>{
  if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
  await route.fulfill({status:200,headers,body:JSON.stringify({choices:[{message:{content:JSON.stringify({name:'案例分析助手',description:'分析案例',instruction:'区分事实与推论，给出建议。'})}}],...(omitUsage?{}:{usage:{prompt_tokens:1000,completion_tokens:500}})})});
 });
 await page.getByRole('button',{name:'技能创建助手'}).click();
 let dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByLabel('技能创建指令').fill('创建一个案例分析技能');
 await dialog.getByLabel('演示环境临时 API Key').fill('test-key');
 await dialog.getByRole('button',{name:'AI 生成草稿'}).click();
 await dialog.getByLabel('技能名称').waitFor();
 await dialog.getByText(/已扣 4.0000 积分/).waitFor();
 assert.equal(await dialog.getByLabel('技能名称').inputValue(),'案例分析助手');
 await dialog.getByLabel('技能名称').fill('案例分析助手修改版');
 await dialog.getByRole('button',{name:'返回修改描述'}).click();
 const description=dialog.getByLabel('技能创建指令');
 const originalDescription=await description.inputValue();
 await description.fill(originalDescription+' 请增加案例比较。');
 assert.equal(await dialog.getByRole('button',{name:'继续编辑草稿'}).count(),0);
 await description.fill(originalDescription);
 await dialog.getByRole('button',{name:'继续编辑草稿'}).click();
 assert.equal(await dialog.getByLabel('技能名称').inputValue(),'案例分析助手修改版');
 await dialog.getByLabel('技能名称').fill('案例分析助手');
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 案例分析助手'}).waitFor();
 await page.getByRole('button',{name:'技能创建助手'}).click();
 dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByLabel('技能创建指令').fill('整理课堂笔记。保留核心概念。');
 omitUsage=true;
 await dialog.getByLabel('演示环境临时 API Key').fill('test-key');
 await dialog.getByRole('button',{name:'AI 生成草稿'}).click();
 await dialog.getByRole('alert').getByText(/Token 用量/).waitFor();
 await dialog.getByRole('button',{name:'按原指令创建'}).click();
 await dialog.getByLabel('技能名称').fill('课堂笔记整理');
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 课堂笔记整理'}).waitFor();
 const usage=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).skillCreationUsage);
 assert.equal(usage.length,1);assert.equal(usage[0].points,4);
 await page.getByRole('button',{name:'技能创建助手'}).click();
 dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByText('费用与创建用量').click();
 await dialog.getByRole('button',{name:'查看创建用量'}).click();
 await page.getByText('AI 技能创建用量',{exact:true}).waitFor();
 assert.ok(page.url().includes(encodeURIComponent('订单管理')));
 assert.deepEqual(errors,[]);
 console.log('Skill creation AI and direct flows passed');
}finally{await browser?.close();server.kill()}
