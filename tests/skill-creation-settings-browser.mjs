import {openAssistantSettings,openSkillManagement} from './skill-management-navigation.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4301';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4301','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 let config={revision:1,kind:'cloud-compatible',endpoint:'https://model.example/v1',model:'test-model',hasKey:true,inputRate:'2',outputRate:'4',
  policy:{enabled:true,roles:['教师端','学生端'],instructions:'编写技能草稿。',examples:[]}};
 await page.route('**/api/skill-gateway',async route=>{
  const role=await page.evaluate(()=>sessionStorage.getItem('digital-avatar-session-v2'));
  if(route.request().method()==='GET'){await route.fulfill({json:{config,canManage:role==='A001',balance:100}});return}
  const body=route.request().postDataJSON();
  if(body.action==='configure'){config={...config,...body.config,revision:config.revision+1};await route.fulfill({json:{config}});return}
  if(body.action==='quote'){await route.fulfill({json:{estimate:1,balance:100,revision:config.revision}});return}
  await route.fulfill({json:{}});
 });
 const btn=name=>page.getByRole('button',{name,exact:true});
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await page.goto(origin);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(route('管理端','技能管理'));await page.reload();
 await openAssistantSettings(page);
 await btn('配置服务').click();let dialog=page.getByRole('dialog',{name:'技能生成服务配置'});
 await dialog.getByLabel('助手指令').fill('按课程要求编写技能草稿。');
 await dialog.getByLabel('示例（每行一条）').fill('整理教学案例\n设计练习');
 await dialog.getByLabel('学生端').uncheck();await dialog.getByRole('button',{name:'保存平台配置'}).click();
 await dialog.waitFor({state:'hidden'});
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(route('学生端','技能库'));await page.reload();
 await page.getByRole('heading',{name:'技能库'}).waitFor();await btn('技能创建助手').click();
 let studentDialog=page.getByRole('dialog',{name:'技能创建助手'});
 await studentDialog.getByText(/当前账号未开放 AI 生成/).waitFor();
 assert.equal(await studentDialog.getByRole('button',{name:'AI 生成草稿'}).isDisabled(),true);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','技能库'));await page.reload();
 await btn('技能创建助手').click();dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByRole('button',{name:'示例 1'}).click();
 assert.equal(await dialog.getByLabel('技能创建指令').inputValue(),'整理教学案例');
 await dialog.getByRole('button',{name:'按原指令创建'}).click();
 await dialog.getByLabel('技能名称').waitFor();
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByText('整理教学案例',{exact:true}).first().waitFor();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(route('管理端','技能管理'));await page.reload();
 await openAssistantSettings(page);
 await btn('配置服务').click();dialog=page.getByRole('dialog',{name:'技能生成服务配置'});
 await dialog.getByLabel('启用师生技能创建').uncheck();await dialog.getByRole('button',{name:'保存平台配置'}).click();
 await dialog.waitFor({state:'hidden'});
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','技能库'));await page.reload();
 await page.getByRole('heading',{name:'技能库'}).waitFor();await btn('技能创建助手').click();
 await page.getByRole('dialog',{name:'技能创建助手'}).getByText(/当前账号未开放 AI 生成/).waitFor();
 console.log('Skill creation administration and role access passed');
}finally{await browser?.close();server.kill()}

