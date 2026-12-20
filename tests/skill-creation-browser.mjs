import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const origin='http://127.0.0.1:4297';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4297','--strictPort'],{stdio:'ignore',env:{...process.env,VITE_CACHE_DIR:join(tmpdir(),'skill-creator-vite-'+process.pid)}});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 const url=origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('技能库');
 await page.goto(url);
 await page.waitForFunction(()=>!!localStorage.getItem('digital-avatar-demo-v2'));
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));
  s.models.push({id:999,provider:'测试',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://model.example/v1'},pointRates:{inputRate:'2',outputRate:'4'}});
  s.modelRouting={scenes:{'通用对话':999},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false};
  localStorage.setItem(key,JSON.stringify(s));
 });
 await page.reload();
 const headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*','content-type':'application/json'};
 let omitUsage=false;
 await page.route('**/api/skill-gateway',async route=>{
  if(route.request().method()==='GET'){
   await route.fulfill({json:{canManage:false,balance:100,config:{revision:1,model:'test-model',inputRate:'2',outputRate:'4',policy:{enabled:true,roles:['教师端','学生端'],examples:[]}}}});return;
  }
  if(route.request().postDataJSON().action==='quote'){await route.fulfill({json:{estimate:5,balance:100,revision:1}});return}
  if(route.request().postDataJSON().action==='usage'){await route.fulfill({json:{usage:[],total:0,page:1,pages:1}});return}
  await route.fulfill(omitUsage?{status:502,json:{error:'模型未返回有效文本和实际 Token 用量，无法结算。'}}:
   {json:{text:JSON.stringify({name:'案例分析助手',description:'分析案例',instruction:'参考 references/guide.md 区分事实与推论，给出建议。',files:[{path:'references/guide.md',content:'先核对事实。'}]}),inputTokens:1000,outputTokens:500,points:4,model:'test-model'}});
 });
 await page.getByRole('button',{name:'技能创建助手'}).click();
 let dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByLabel('技能创建指令').fill('创建一个案例分析技能');
 assert.equal(await dialog.getByLabel(/API Key/).count(),0);
 await dialog.getByRole('button',{name:'AI 生成草稿'}).click();
 await dialog.getByLabel('技能名称').waitFor();
 await dialog.getByText(/已扣 4.0000 积分/).waitFor();
 assert.equal(await dialog.getByLabel('技能名称').inputValue(),'案例分析助手');
 await dialog.getByText('辅助文件 · 1 个').click();
 assert.equal(await dialog.getByLabel('辅助文件 references/guide.md',{exact:true}).inputValue(),'先核对事实。');
 await dialog.getByLabel('技能名称').fill('案例分析助手修改版');
 await dialog.getByRole('button',{name:'返回修改描述'}).click();
 const description=dialog.getByLabel('技能创建指令');
 const originalDescription=await description.inputValue();
 await description.fill(originalDescription+' 请增加案例比较。');
 assert.equal(await dialog.getByRole('button',{name:'继续编辑草稿'}).isDisabled(),true);
 await description.fill(originalDescription);
 await dialog.getByRole('button',{name:'继续编辑草稿'}).click();
 assert.equal(await dialog.getByLabel('技能名称').inputValue(),'案例分析助手修改版');
 await dialog.getByLabel('技能名称').fill('案例分析助手');
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 案例分析助手'}).waitFor();
 const savedPackage=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).personal.T001.skills.find(s=>s.name==='案例分析助手')?.skillPackage);
 assert.ok(savedPackage?.files.some(f=>f.path==='references/guide.md'&&f.content==='先核对事实。'));
 await page.getByRole('button',{name:'技能创建助手'}).click();
 dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByLabel('技能创建指令').fill('整理课堂笔记。保留核心概念。');
 omitUsage=true;
 await dialog.getByRole('button',{name:'AI 生成草稿'}).click();
 await dialog.getByRole('status').getByText(/Token 用量/).waitFor();
 await dialog.getByRole('button',{name:'按原指令创建'}).click();
 await dialog.getByLabel('技能名称').fill('课堂笔记整理');
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 课堂笔记整理'}).waitFor();
 const usage=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).skillCreationUsage);
 assert.equal(usage,undefined);
 await page.getByRole('button',{name:'技能创建助手'}).click();
 await page.getByRole('dialog',{name:'技能创建助手'}).getByRole('button',{name:'查看创建用量'}).click();
 await page.getByText('AI 技能创建用量',{exact:true}).waitFor();
 assert.ok(page.url().includes(encodeURIComponent('订单管理')));
 await page.goto(url);
 await page.getByRole('button',{name:'技能创建助手'}).click();
 dialog=page.getByRole('dialog',{name:'技能创建助手'});
 let started,release,lowBalance=true;
 const entered=new Promise(r=>started=r),wait=new Promise(r=>release=r);
 await page.route('**/api/skill-gateway',async route=>{
  if(route.request().method()==='GET'){await route.fallback();return}
  const body=route.request().postDataJSON();
  if(body.action==='quote'){await route.fulfill({json:{estimate:5,balance:lowBalance?0:100,revision:1}});return}
  if(body.action==='generate'){started();await wait;try{await route.abort()}catch{}return}
  if(body.action==='receipt'){
   await route.fulfill({json:{state:'complete',result:{text:JSON.stringify({name:'找回的技能',description:'用途',instruction:'执行'}),points:4,inputTokens:1000,outputTokens:500,model:'test-model'}}});return
  }
  await route.fallback();
 });
 await dialog.getByLabel('技能创建指令').fill('整理知识点');
 await dialog.getByText(/共享积分不足/).waitFor();
 assert.equal(await dialog.getByRole('button',{name:'AI 生成草稿'}).isDisabled(),true);
 lowBalance=false;await dialog.getByRole('button',{name:'刷新余额'}).click();
 await dialog.getByRole('button',{name:'AI 生成草稿'}).click();await entered;
 await dialog.getByRole('button',{name:'停止等待'}).click();
 page.once('dialog',d=>d.accept());
 await dialog.getByRole('button',{name:'关闭技能创建助手'}).click();
 await page.getByRole('button',{name:'技能创建助手'}).click();
 dialog=page.getByRole('dialog',{name:'技能创建助手'});
 await dialog.getByRole('button',{name:'查询本次结果'}).click();
 await dialog.getByLabel('技能名称').waitFor();
 assert.equal(await dialog.getByLabel('技能名称').inputValue(),'找回的技能');
 release();
 await dialog.getByRole('button',{name:'保存技能'}).click();
 assert.deepEqual(errors,[]);
 console.log('Skill creation AI and direct flows passed');
}finally{await browser?.close();server.kill()}
