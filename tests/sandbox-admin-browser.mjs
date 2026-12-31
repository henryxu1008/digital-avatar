import {legacySeedStore} from './legacy-demo-store.ts';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createServer as vite} from 'vite';
import {chromium} from 'playwright';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createSkillExecutionHandler} from '../server/skill-execution-service.mjs';

const tokens={A001:'a'.repeat(40),T001:'t'.repeat(40)};
const upgradeScript='print("retained-standalone-request")';
const cache=await mkdtemp(join(tmpdir(),'avatar-sandbox-ui-'));
let time=Date.now(),upgradeRuns=0;
const handler=createSkillExecutionHandler({tokens,admins:['A001'],now:()=>time,runner(input,done){
 if(input.script===upgradeScript)upgradeRuns++;
 if(input.script==='pass')return done({status:'已完成'});
 done({status:'已完成',outputs:[{name:'report.txt',bytes:Buffer.from('预览内容校验')}]});
}});
const server=createServer(handler);
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const api='http://127.0.0.1:'+server.address().port;
const root='/api/learning-execution';
let web,browser,origin;
const pages=[];
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function open(id,path,prior){
 const page=await browser.newPage();pages.push(page);page.setDefaultTimeout(15000);
 page.on('pageerror',error=>console.error('Sandbox page error:',error.message));
 page.on('requestfailed',request=>{
  if(request.resourceType()==='script')console.error('Sandbox module failed:',new URL(request.url()).pathname,request.failure()?.errorText);
 });
 await page.addInitScript(({id,store,prior})=>{
  if(prior)for(const [key,value] of Object.entries(prior))sessionStorage.setItem(key,value);
  localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));
  sessionStorage.setItem('digital-avatar-session-v2',id);
 },{id,store:legacySeedStore(),prior});
 await page.goto(origin+'/#/'+path,{waitUntil:'commit'});
 const connection=page.locator('summary').filter({hasText:'执行服务连接'});
 const ready=id==='T001'?connection:page.getByRole('heading',{name:'沙盒与产物',exact:true});
 await ready.waitFor({timeout:60000});
 if(id==='T001')await connection.click();
 await page.getByLabel(id==='T001'?'执行服务令牌':'管理执行令牌').fill(tokens[id]);
 await button(page,'连接服务').click();
 await button(page,'断开连接').waitFor();
 return page;
}
try{
 const res=await fetch(api+root+'/tasks',{method:'POST',headers:{Authorization:'Bearer '+tokens.T001,'Idempotency-Key':'test'},
 body:JSON.stringify({script:'print(1)',backend:'Python',workspace:'临时实例'})});
 assert.equal(res.status,200);
 // Move the retained report beyond the most recent 100 receipts.
 time+=86400000;
 for(let i=0;i<100;i++){
  const r=await fetch(api+root+'/tasks',{method:'POST',headers:{Authorization:'Bearer '+tokens.T001,'Idempotency-Key':'old-'+i},
   body:JSON.stringify({script:'pass',backend:'Python',workspace:'临时实例'})});
  assert.equal(r.status,200);await r.arrayBuffer();
 }
 web=await vite({cacheDir:cache,server:{
  host:'127.0.0.1',port:5497,strictPort:false,hmr:false,proxy:{[root]:{target:api,changeOrigin:false}},
 }});
 await web.listen();
 origin='http://127.0.0.1:'+web.httpServer.address().port;
 // The demo entry imports main asynchronously after the document starts loading.
 await web.warmupRequest('/src/main.tsx');
 await web.waitForRequestsIdle();
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const admin=await open('A001','管理端/沙盒与产物');
 await button(admin,'产物管理').click();
 await button(admin,'详情').click();
 await admin.getByLabel('申请用途').fill('核对报告');
 await button(admin,'申请查看').click();
 await admin.getByText('待审批',{exact:true}).waitFor();
 const owner=await open('T001','教师端/沙盒工作区');
 const files=owner.locator('details').filter({hasText:'我的文件与有效期'});
 await files.locator('summary').click();
 await button(files,'预览文本').click();
 await files.getByText('预览内容校验',{exact:true}).waitFor();
 await button(owner,'允许预览与下载').click();
 await button(owner,'撤销授权').waitFor();
 await button(admin,'刷新').click();
 await admin.getByText('可查看',{exact:true}).waitFor();
 await button(admin,'详情').click();
 await button(admin,'预览文本').click();
 await admin.getByText('预览内容校验',{exact:true}).waitFor();
 const download=admin.waitForEvent('download');
 await button(admin,'下载文件').click();
 assert.equal(await readFile(await (await download).path(),'utf8'),'预览内容校验');
 await button(owner,'撤销授权').click();
 await owner.getByText('暂无查看申请').waitFor();
 await button(admin,'关闭').click();
 await button(admin,'刷新').click();
 await admin.getByText('未授权',{exact:true}).waitFor();await button(admin,'详情').click();
 await button(admin,'申请查看').waitFor();
 assert.equal(await button(admin,'下载文件').count(),0);
 await button(admin,'关闭').click();
 await button(admin,'执行环境').click();
 await button(admin,'配置').first().click();
 await admin.getByLabel('执行超时（秒）').fill('35');
 await button(admin,'保存配置').click();
 await admin.getByText('35 s',{exact:true}).waitFor();
 await button(admin,'安全与策略').click();
 await admin.getByLabel('新文件保留天数').fill('8');
 const saved=admin.waitForResponse(r=>r.url().endsWith('/admin/config'));
 await button(admin,'保存策略').click();
 assert.equal((await saved).status(),200);
 await button(admin,'运行测试').click();
 await button(admin,'开始测试').click();
 await admin.getByRole('table').getByText('已完成',{exact:true}).waitFor();
 // Simulate an old standalone tab that posted a task but lost its response.
 // Literal v0 keys and raw JSON order intentionally do not call current storage helpers.
 time+=86400000; // New fixture day after the earlier 100-receipt pagination case.
 const input={backend:'Python',workspace:'临时实例',script:upgradeScript},key='upgrade-prior-standalone-task';
 const digest=createHash('sha256').update(JSON.stringify(input)).digest('hex');
 const initial=await fetch(api+root+'/tasks',{method:'POST',headers:{Authorization:'Bearer '+tokens.T001,'Idempotency-Key':key},body:JSON.stringify(input)});
 assert.equal(initial.status,200);const first=(await initial.json()).submittedTaskId;assert.ok(first);assert.equal(upgradeRuns,1);
 const pending='digital-avatar:sandbox-pending:T001:personal:'+digest;
 const upgraded=await open('T001','教师端/沙盒工作区',{'digital-avatar:sandbox-draft:T001:personal':JSON.stringify({Python:upgradeScript}),[pending]:key});
 assert.equal(await upgraded.getByLabel('脚本编辑器').inputValue(),upgradeScript);
 const retry=upgraded.waitForResponse(r=>r.url().endsWith(root+'/tasks')&&r.request().method()==='POST');
 await button(upgraded,'运行').click();const replay=await retry;
 assert.equal(replay.request().headers()['idempotency-key'],key);assert.equal(replay.status(),200);
 assert.equal((await replay.json()).submittedTaskId,first);assert.equal(upgradeRuns,1);
 console.log('Standalone upgrade: old draft and pending receipt reused; one dispatch.');
} catch(error){
 for(const p of pages)console.error((await p.locator('body').innerText()).slice(-650));
 throw error;
}finally{await browser?.close();await web?.close();server.close();handler.close();await rm(cache,{recursive:true,force:true})}
