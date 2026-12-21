import {openNewPlatformForm,openAssistantSettings} from './skill-management-navigation.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const origin='http://127.0.0.1:5408';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5408','--strictPort'],{stdio:'ignore',env:{...process.env,VITE_CACHE_DIR:join(tmpdir(),'platform-skill-vite-'+process.pid)}});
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
 let calls=0,conflict=true;
 let config={revision:1,kind:'cloud-compatible',endpoint:'https://model.example/v1',hasKey:true,model:'test-model',inputRate:'2',outputRate:'4',
  policy:{enabled:true,roles:['教师端','学生端'],instructions:'生成技能草稿',examples:[]}};
 await page.route('**/api/skill-gateway',async route=>{
  if(route.request().method()==='GET'){
   await route.fulfill({json:{canManage:true,balance:null,config}});return;
  }
  const body=route.request().postDataJSON();
  if(body.action==='test'){await route.fulfill({json:{model:config.model,inputTokens:10,outputTokens:5}});return}
  if(body.action==='config-history'){await route.fulfill({json:{history:[]}});return}
  if(body.action==='configure'){
   if(conflict){conflict=false;config={...config,revision:2,model:'other-admin-model'};await route.fulfill({status:409,json:{error:'配置已被其他管理员更新，请重新连接后再编辑。'}});return}
   config={...config,...body.config,revision:config.revision+1};await route.fulfill({json:{config}});return;
  }
  if(body.action==='provider-status'){await route.fulfill({json:{saved:[]}});return}
  assert.equal(body.action,'generate');
  calls++;
  await route.fulfill({json:{text:JSON.stringify({name:'案例分析平台技能',description:'分析案例',instruction:'区分事实与推论。'}),inputTokens:100,outputTokens:50,points:0,model:'test-model'}});
 });
 await openAssistantSettings(page);
 await page.getByRole('button',{name:'测试已保存配置'}).click();
 await page.getByText(/连接成功 · test-model/).waitFor();
 await page.getByText('配置变更记录',{exact:true}).click();
 await page.getByText('暂无配置变更记录。').waitFor();
 await page.getByRole('button',{name:'配置助手'}).click();
 const settings=page.getByRole('dialog',{name:'技能创建助手配置'});
 await settings.getByLabel('模型标识').fill('my-model');
 await settings.getByRole('button',{name:'保存平台配置'}).click();
 await settings.getByRole('button',{name:'重新载入配置'}).click();
 await page.waitForFunction(()=>document.querySelector('[role="dialog"] input[placeholder="填写供应商提供的模型 ID"]')?.value==='other-admin-model');
 assert.equal(await settings.getByLabel('模型标识').inputValue(),'other-admin-model');
 await settings.getByLabel('模型标识').fill('test-model');
 await settings.getByRole('button',{name:'保存平台配置'}).click();
 await settings.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'关闭设置'}).click();
 await openNewPlatformForm(page);
 const dialog=page.getByRole('dialog',{name:'新增内置技能'});
 if(process.env.SKILL_EDITOR_SCREENSHOT){
  await page.setViewportSize({width:1440,height:900});
  await page.screenshot({path:process.env.SKILL_EDITOR_SCREENSHOT});
 }
 assert.equal(await dialog.getByLabel('输出 JSON Schema').isVisible(),false);
 assert.equal(await dialog.getByLabel('技能创建指令').isVisible(),true);
 await dialog.getByLabel('技能创建指令').fill('根据案例分析事实与推论');
 assert.equal(await dialog.getByLabel(/API Key/).count(),0);
 await dialog.getByRole('button',{name:'AI 生成草稿'}).click();
 await dialog.getByRole('button',{name:'填入技能表单'}).click();
 await dialog.getByText('高级设置',{exact:true}).click();
 assert.equal(await dialog.getByLabel('输出 JSON Schema').isVisible(),true);
 await dialog.getByText('高级设置',{exact:true}).click();
 assert.equal(await dialog.getByLabel('技能名称').inputValue(),'案例分析平台技能');
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByText('案例分析平台技能',{exact:true}).waitFor();
 const s=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.equal(calls,1);
 assert.equal(JSON.stringify(s).includes('test-key'),false);
 await openNewPlatformForm(page);
 assert.equal(await dialog.getByLabel('技能创建指令').isVisible(),true);
 await dialog.getByLabel('技能创建指令').fill('整理课堂知识点');
 await dialog.getByRole('button',{name:'按原指令生成草稿'}).click();
 await dialog.getByRole('button',{name:'填入技能表单'}).click();
 assert.equal(await dialog.getByLabel('执行说明').inputValue(),'整理课堂知识点');
 await dialog.getByRole('button',{name:'返回创建助手'}).click();
 await dialog.getByLabel('技能创建指令').fill('补充课堂案例');
 accept=false;
 await dialog.getByRole('button',{name:'取消'}).click();
 assert.equal(await dialog.isVisible(),true);
 accept=true;
 await dialog.getByRole('button',{name:'取消'}).click();
 await dialog.waitFor({state:'hidden'});
 await openNewPlatformForm(page);
 assert.equal(await dialog.getByLabel('选择平台模板').count(),0);
 assert.equal(await dialog.getByLabel('技能名称').count(),0);
 await dialog.getByLabel('技能创建指令').fill('整理课堂知识点');
 await dialog.getByRole('button',{name:'按原指令生成草稿'}).click();
 await dialog.getByRole('button',{name:'填入技能表单'}).click();
 await dialog.getByText('高级设置',{exact:true}).click();
 await dialog.getByRole('button',{name:/添加参数/}).click();
 assert.equal(await dialog.getByRole('button',{name:'保存技能'}).isDisabled(),true);
 await dialog.getByRole('button',{name:'查看高级设置'}).click();
 assert.equal(await dialog.getByLabel('参数名 1').isVisible(),true);
 await page.setViewportSize({width:390,height:844});
 const box=await dialog.boundingBox();
 assert.ok(box&&box.x>=0&&box.x+box.width<=391);
 const originalHash=await page.evaluate(()=>location.hash);
 accept=false;
 await page.keyboard.press('Escape');
 assert.equal(await dialog.isVisible(),true);
 await page.evaluate(()=>{location.hash='#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理')});
 await page.waitForFunction(hash=>location.hash===hash,originalHash);
 assert.equal(await dialog.isVisible(),true);
 accept=true;
 await dialog.getByRole('button',{name:'取消'}).click();
 await dialog.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 console.log('Platform skill assistant AI and direct flows passed');
}finally{await browser?.close();server.kill()}
