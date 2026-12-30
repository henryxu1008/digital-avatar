import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';
import {marketOperations} from '../server/teaching/market-operations.ts';

const button=(scope,name)=>scope.getByRole('button',{name,exact:true});

test('original experiment submission and feedback pages recover a lost write on separate devices',{timeout:180000},async t=>{
 const backend=await teachingTestServer(t,{browser:false,experiments:true});
 const {pool,courseId}=backend;
 const session='ops-test',iss=backend.env.SKILL_SESSION_ISSUER;
 const {data:me}=await backend.request('T001','/me');
 const path='/courses/'+courseId+'/experiments';
 const job=await backend.request('T001',path+'/assignments',{key:randomUUID(),body:{
  assignmentId:randomUUID(),templateId:'E01',templateVersion:1,rosterVersion:me.courses.find(c=>c.id===courseId).rosterVersion,
  dueAt:new Date(Date.now()+86400000*3).toISOString(),studentIds:['S001']
 }});
 assert.equal(job.status,200);
 const site=await createServer({cacheDir:'node_modules/.vite-school-ops',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],devices=[],cases=[],traffic=[];
 let drop=true,dropCase=true;
 async function workspace(sub,action){
  const role=sub==='T001'?'教师端':sub==='A001'?'管理端':'学生端';
  const page=await browser.newPage({serviceWorkers:'block'});
  devices.push(page);
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:session,expiresAt:Math.floor(Date.now()/1000)+300}});
   const headers=r.headers();
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/market'){
    const {actorId,...input}=r.postDataJSON();
    assert.equal(actorId,sub);
    const json=await marketOperations(pool,{iss,role,sub,permissions:role==='管理端'?['products:operate']:[],courseIds:[]},input,
     {checkText:async()=>{},visible:()=>{throw Error('unexpected product')}});
    traffic.push([input.action,json]);
    if(input.action==='ops-open'){
     cases.push(input.requestId);
     if(dropCase){dropCase=false;return route.abort()}
    }
    return route.fulfill({json});
   }
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(k)));
   const response=await fetch(backend.origin+path+url.search,{method:r.method(),body:r.postDataBuffer()??undefined,
    headers:{...forwarded,origin:backend.env.PLATFORM_ORIGIN,authorization:backend.authorization(sub)}});
   const body=await response.json();
   if(path.endsWith('/me')&&role==='管理端')body.permissions=['products:operate'];
   if(!response.ok)errors.push([path,response.status,body.error]);
   if(drop&&path.endsWith('/submissions')&&response.ok){drop=false;return route.abort()}
   return route.fulfill({status:response.status,json:body});
  });
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(action),{timeout:60000});
  await page.getByRole('navigation',{name:role+'导航'}).waitFor({timeout:45000});
  return page;
 }
 try{
  const student=await workspace('S001','实验项目');
  await button(student,'开始实验').first().click();
  await button(student,'提交审核').first().click();
  const dialog=student.getByRole('dialog',{name:'提交实验成果'});
  await dialog.getByLabel('操作记录与成果说明').fill('已验证五种学习模式');
  await button(dialog,'提交审核').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(drop,false);
  const teacher=await workspace('T001','实验成果');
  await button(teacher,'教师初验').first().click();
  await teacher.getByLabel('验收意见').fill('验收已复核');
  await button(teacher,'初验通过并提交终验').click();
  await teacher.getByText('初验通过，已提交平台终验',{exact:true}).first().waitFor();
  const {data:results}=await backend.request('S001',path);
  assert.equal(results.items[0].submissionVersion,1);
  assert.equal(results.items[0].status,'待平台终验');
  const reporter=await workspace('S001','我的反馈与申诉');
  await reporter.getByLabel('标题',{exact:true}).fill('跨班课程问题');
  await reporter.getByLabel('说明',{exact:true}).fill('请核对实验反馈');
  await button(reporter,'提交反馈').click();
  await reporter.getByText('反馈 · 跨班课程问题',{exact:true}).waitFor();
  assert.equal(cases.length,2);assert.equal(cases[0],cases[1]);
  const reviewer=await workspace('A001','申诉管理');
  await button(reviewer,'查看详情').click();
  await reviewer.getByLabel('处理说明').fill('已经核实');
  await reviewer.locator('.modal-actions .primary').click();
  await reviewer.getByText('处理结果已保存',{exact:true}).first().waitFor();
  await reporter.reload();
  await button(reporter,'查看详情').click();
  await reporter.getByText('处理答复：已经核实',{exact:true}).first().waitFor();
  assert.deepEqual(errors,[]);
 }catch(e){
  for(const page of devices)t.diagnostic((await page.locator('body').innerText()).slice(-390));
  t.diagnostic(JSON.stringify({errors,traffic}));
  throw e;
 }finally{
  try{await Promise.all(devices.map(p=>p.unrouteAll({behavior:'wait'})))}finally{await browser.close()}
 }
});
