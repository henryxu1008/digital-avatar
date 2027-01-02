import {readPersistedStore} from './persisted-store.mjs';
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
  if(route.request().postDataJSON().action==='receipt'){await route.fulfill({json:{state:'unknown'}});return}
  await route.fulfill(omitUsage?{status:502,json:{error:'模型未返回有效文本和实际 Token 用量，无法结算。'}}:
   {json:{text:JSON.stringify({name:'案例分析助手',description:'分析案例',instruction:'参考 references/guide.md 区分事实与推论，给出建议。',files:[{path:'references/guide.md',content:'先核对事实。'}]}),inputTokens:1000,outputTokens:500,points:4,model:'test-model'}});
 });
 await page.getByRole('button',{name:'创建技能'}).click();
 let studio=page.locator('.personal-skill-studio');
 await studio.getByRole('heading',{name:'创建技能',exact:true}).waitFor();
 assert.equal(await studio.getByRole('button',{name:/课程测评设计/}).count(),1);
 assert.equal(await studio.getByRole('button',{name:/学术文献精读/}).count(),1);
 assert.equal(await studio.getByRole('button',{name:/公共政策案例研判/}).count(),1);
 assert.equal(await page.getByRole('button',{name:'手动创建'}).count(),0);
 assert.equal(await studio.getByRole('button',{name:'保存技能'}).count(),1);
 await studio.getByRole('button',{name:'保存技能'}).click();
 await studio.getByRole('alert').waitFor();
 await studio.getByRole('button',{name:'调试',exact:true}).click();
 await studio.getByRole('button',{name:'填入默认参数'}).click();
 await studio.getByRole('button',{name:'校验输入'}).click();
 await studio.getByText(/校验未通过/).waitFor();
 await studio.getByRole('button',{name:'技能配置',exact:true}).click();
 await studio.getByLabel('描述技能需求').fill('创建一个案例分析技能');
 assert.equal(await studio.getByLabel(/API Key/).count(),0);
 await studio.getByRole('button',{name:'AI 生成草稿'}).click();
 await page.waitForFunction(()=>document.querySelector('.personal-skill-studio input[maxlength="80"]')?.value==='案例分析助手');
 assert.equal(await studio.getByLabel('技能名称').inputValue(),'案例分析助手');
 await studio.getByRole('button',{name:'技能包',exact:true}).click();
 await studio.getByRole('button',{name:'references/guide.md'}).click();
 assert.equal(await studio.getByLabel('文件内容').inputValue(),'先核对事实。');
 await studio.locator('input[type=file]').setInputFiles({name:'example.txt',mimeType:'text/plain',buffer:Buffer.from('测试参考资料')});
 await studio.getByRole('button',{name:'references/example.txt'}).waitFor();
 await studio.getByRole('button',{name:'移除文件'}).click();
 assert.equal(await studio.getByRole('button',{name:'references/example.txt'}).count(),0);
 await studio.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 案例分析助手'}).waitFor();
 const savedPackage=(await readPersistedStore(page)).personal.T001.skills.find(s=>s.name==='案例分析助手')?.skillPackage;
 assert.ok(savedPackage?.files.some(f=>f.path==='references/guide.md'&&f.content==='先核对事实。'));
 await page.getByRole('button',{name:'创建技能'}).click();
 studio=page.locator('.personal-skill-studio');
 await studio.getByLabel('描述技能需求').fill('整理课堂笔记。保留核心概念。');
 omitUsage=true;
 await studio.getByRole('button',{name:'AI 生成草稿'}).click();
 await studio.getByText(/Token 用量/).waitFor();
 // A 502 cannot establish that an operation was never settled. Query the
 // existing operation without resubmitting, then explicitly end recovery.
 const direct=studio.getByRole('button',{name:'填入执行指令'});
 assert.equal(await direct.isDisabled(),true);
 await studio.getByRole('button',{name:'查询本次结果'}).click();
 await studio.getByText(/暂未找到本次结果/).waitFor();
 page.once('dialog',d=>d.accept());
 await studio.getByRole('button',{name:'结束查询'}).click();
 await direct.click();
 await studio.getByLabel('技能名称').fill('课堂笔记整理');
 await studio.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 课堂笔记整理'}).waitFor();
 await page.getByRole('button',{name:'创建技能'}).click();
 studio=page.locator('.personal-skill-studio');
 let started,release,lowBalance=true;
 const entered=new Promise(r=>started=r),wait=new Promise(r=>release=r);
 await page.route('**/api/skill-gateway',async route=>{
  if(route.request().method()==='GET'){await route.fallback();return}
  const body=route.request().postDataJSON();
  if(body.action==='quote'){await route.fulfill({json:{estimate:5,balance:lowBalance?0:100,revision:1}});return}
  if(body.action==='generate'){started();await wait;try{await route.abort()}catch{}return}
  if(body.action==='receipt'){await route.fulfill({json:{state:'complete',result:{text:JSON.stringify({name:'找回的技能',description:'用途',instruction:'执行'}),points:4,inputTokens:1000,outputTokens:500,model:'test-model'}}});return}
  await route.fallback();
 });
 await studio.getByLabel('描述技能需求').fill('整理知识点');
 await studio.getByText(/积分不足/).waitFor();
 assert.equal(await studio.getByRole('button',{name:'AI 生成草稿'}).isDisabled(),true);
 lowBalance=false;await studio.getByRole('button',{name:'刷新余额'}).click();
 await studio.getByRole('button',{name:'AI 生成草稿'}).click();await entered;
 await studio.getByRole('button',{name:'停止等待'}).click();
 page.once('dialog',d=>d.accept());
 await studio.getByRole('button',{name:'返回技能库'}).click();
 await page.getByRole('button',{name:'创建技能'}).click();
 studio=page.locator('.personal-skill-studio');
 await studio.getByRole('button',{name:'查询本次结果'}).click();
 await page.waitForFunction(()=>document.querySelector('.personal-skill-studio input[maxlength="80"]')?.value==='找回的技能');
 assert.equal(await studio.getByLabel('技能名称').inputValue(),'找回的技能');
 release();await studio.getByRole('button',{name:'保存技能'}).click();
 await page.setViewportSize({width:390,height:760});
 await page.getByRole('button',{name:'创建技能'}).click();
 studio=page.locator('.personal-skill-studio');
 await studio.getByRole('button',{name:'技能编辑'}).waitFor();
 assert.equal(await studio.getByLabel('技能名称').isVisible(),false);
 await studio.getByRole('button',{name:'保存技能'}).click();
 await studio.getByRole('alert').waitFor();
 assert.equal(await studio.getByLabel('技能名称').isVisible(),true);
 await studio.getByLabel('技能名称').fill('移动端技能');
 await studio.getByLabel('用途说明').fill('整理课堂内容');
 await studio.getByLabel('执行指令').fill('整理并归纳重点');
 await studio.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 移动端技能'}).waitFor();
 await page.getByRole('button',{name:'创建技能'}).click();
 studio=page.locator('.personal-skill-studio');
 await studio.getByRole('button',{name:/学术文献精读/}).click();
 assert.equal(await studio.getByLabel('技能名称').inputValue(),'学术文献精读');
 assert.match(await studio.getByLabel('执行指令').inputValue(),/不编造引文/);
 await studio.getByRole('button',{name:'创作对话',exact:true}).click();
 page.once('dialog',d=>d.dismiss());
 await studio.getByRole('button',{name:/公共政策案例研判/}).click();
 await studio.getByRole('button',{name:'技能编辑',exact:true}).click();
 assert.equal(await studio.getByLabel('技能名称').inputValue(),'学术文献精读');
 await studio.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 学术文献精读'}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Personal skill studio AI, direct and recovery flows passed');
}finally{await browser?.close();server.kill()}
