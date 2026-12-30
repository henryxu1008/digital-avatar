import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {graphPath} from '../shared/knowledge-api.ts';
import {textId} from '../shared/text-id.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {openClassroom,teachingTestServer} from './teaching-test-server.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const changed={json:{changed:true}};

// The fixture runs the real teaching HTTP service, course grants and database.
// The OIDC probe, change hints and available model list are scripted.
test('school notifications recheck an open graph without focus and discard stale reads',{timeout:150000},async t=>{
 const {origin,pool,login,request,courseId}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const path=graphPath(courseId);
 async function graph(user,body){
  const response=await request(user,path,{body});
  assert.equal(response.status,200,response.data.error);
  return response.data;
 }
 const teacher='T001',peer='T002';
 const {materialsDigest}=await graph(teacher);
 const draft={expectedRevision:0,entities:[],relations:[],questionVersions:[]};
 const focus='仅受权班级可见的教材内容。';
 const catalogue=[{material:'第一章.pdf',section:'训练集',focus,digest:textId(focus)}];
 const review={courseId,revision:0,points:[],declined:[]};
 async function propose(){
  await graph(teacher,{...draft,studio:{action:'propose',materialsDigest,data:{catalogue,review},note:'待核对的教师提案'}});
  return (await graph(peer)).pending.id;
 }
 const id=await propose();
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const context=await browser.newContext();
 await login(context,peer);
 const page=await context.newPage();
 await page.clock.install();
 const errors=[],polls=[],events=new EventEmitter();
 let tag='teacher-test',active=true,probes=0,graphReads=0;
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{if(request.url().endsWith(path))graphReads++});
 await page.route(origin+'/**',async route=>{
  if(route.request().resourceType()!=='document')return route.fallback();
  const response=await route.fetch();
  await route.fulfill({response,body:(await response.text()).replace('<head>','<head><meta name="school-login" content="oidc">')});
 });
 await page.route('**/api/school/session',route=>{
  probes++;
  return route.fulfill({json:active?{authenticated:true,sessionTag:tag,expiresAt:Math.floor(Date.now()/1000)+3600}:{authenticated:false}});
 });
 await page.route('**/api/school/changes',route=>{
  if(route.request().headers()['x-school-session']!==tag)errors.push('Unbound change request');
  polls.push(route);events.emit('change');
 });
 await page.route('**/api/skill-gateway',route=>{
  const {action,op}=route.request().postDataJSON();
  if(action==='course-ai-available')return route.fulfill({json:{
   managed:true,studioBatch:true,studioLibrary:true,studioOutlineBatch:true,
   configs:[1,2].map(modelId=>({modelId,model:'模拟模型'+modelId,revision:1,enabled:true,inputRate:'1',outputRate:'2'}))
  }});
  if(action==='course-ai-studio-batch'&&op!=='restore')errors.push('An identity recheck must not start model work');
  return route.fulfill({status:404,json:{error:'无生成记录'}});
 });
 async function pending(){
  if(!polls.length)await once(events,'change',{signal:AbortSignal.timeout(10000)}).catch(()=>{
   assert.fail('No pending school notification after '+probes+' identity checks');
  });
  assert.equal(polls.length,1,'only one change request at a time');
 }
 async function notify(response=changed,delay=1200){
  await pending();
  if(delay)await page.clock.fastForward(delay);
  // A 401 retires the entire request lifetime immediately, including the
  // stream delivering that response. A completed body isn't guaranteed.
  const settled=response.status===401?undefined:
   page.waitForEvent('requestfinished',request=>request.url().endsWith('/api/school/changes'));
  await polls.shift().fulfill(response);
  await settled;
 }
 async function holdGraph(){
  const ready=Promise.withResolvers();
  await page.route('**'+path,async route=>ready.resolve({route,response:await route.fetch()}),{times:1});
  return async()=>{
   const {route,response}=await ready.promise;
   return ()=>route.fulfill({response});
  };
 }
 await openClassroom(page,origin);
 const nav=page.getByRole('navigation');
 const dialog=page.getByRole('dialog',{name:'知识图谱',exact:true});
 await button(nav,'知识图谱').click();
 await button(dialog,'查看待审提案').click();
 const note=dialog.getByLabel('审核意见',{exact:true});
 await note.fill('尚未提交的本机审核意见');
 const held=await holdGraph();
 await notify();
 const release=await held();
 assert.ok(!await note.isVisible(),'old proposal remains hidden until the new graph is verified');
 await release();
 await note.waitFor();
 assert.equal(await note.inputValue(),'尚未提交的本机审核意见');
 // A legitimate heartbeat must replace, not duplicate, the periodic read.
 // A graph response taking longer than the heartbeat must not starve.
 const slow=await holdGraph();
 const initial=probes;
 await notify({status:204,body:''},15100);
 const unblock=await slow(),before=graphReads;
 await notify({status:204,body:''},15100);
 await pending();
 assert.equal(probes,initial+2);
 assert.equal(graphReads,before);
 const queued=page.waitForRequest(request=>request.url().endsWith(path));
 await unblock();
 await queued;
 assert.equal(await note.inputValue(),'尚未提交的本机审核意见');
 await graph(teacher,{...draft,studio:{action:'withdraw',id,note:'需要修订'}});
 await notify();
 await button(dialog,'协同复核').waitFor();
 assert.ok(!(await dialog.textContent()).includes(focus));
 const next=await propose();
 await graph(peer,{...draft,studio:{action:'approve',id:next,note:'已核对'}});
 await notify();
 await button(dialog,'已发布教材').click();
 const reader=page.locator('.published-reader');
 await reader.waitFor();
 const model=reader.getByLabel('生成模型'),goal=reader.locator('.ps-goal input');
 await model.selectOption('2');
 await goal.fill('保留本次的学习目标');
 const resumed=page.waitForResponse(res=>res.url().endsWith('/api/skill-gateway')&&
  res.request().postDataJSON().action==='course-ai-available');
 await notify();
 await resumed;
 await reader.waitFor();
 await reader.locator('.ps-goal input:enabled').waitFor();
 assert.equal(await goal.inputValue(),'保留本次的学习目标');
 assert.equal(await model.inputValue(),'2');
 const downloads=[];
 page.on('download',file=>downloads.push(file.suggestedFilename()));
 await reader.locator('.studio-course-outline > summary').click();
 const outline=button(reader,'下载全课程大纲 Markdown');
 const authorized=page.waitForEvent('download');
 await outline.click();
 await authorized;
 assert.deepEqual(downloads,['全课程大纲.md']);
 // An export starts while authorized. Its successful check is in transit
 // when the school withdraws the book and re-identification has to wait.
 const exportRead=await holdGraph();
 const completed=Promise.withResolvers();
 const settle=request=>{if(request.url().endsWith(path))completed.resolve(request.failure())};
 page.on('requestfailed',settle);
 page.on('requestfinished',settle);
 await outline.click();
 const releaseExport=await exportRead();
 const checking=Promise.withResolvers();
 await page.route('**/api/school/session',route=>checking.resolve(route),{times:1});
 const roster=teachingSnapshot(2);
 Object.assign(roster.courses[0].resources[0],{version:2,content:'校方已替换原件。'});
 await replaceRoster(pool,roster);
 await notify();
 const session=await checking.promise;
 await reader.waitFor({state:'hidden'});
 await releaseExport();
 const cancelled=await completed.promise;
 page.off('requestfailed',settle);
 page.off('requestfinished',settle);
 await session.fallback();
 await reader.waitFor({state:'detached'});
 assert.deepEqual(downloads,['全课程大纲.md'],'a pre-revocation response must never start another download');
 assert.ok(cancelled,'the browser must cancel the old authorization read before the identity check returns');
 await button(dialog,'协同复核').waitFor();
 assert.equal(await button(dialog,'已发布教材').count(),0);
 const previous=await holdGraph();
 await notify();
 const late=await previous();
 roster.revision++;roster.courses[0].teacherIds=[teacher];
 await replaceRoster(pool,roster);
 await notify();
 await page.getByText('暂无授权课程',{exact:true}).waitFor();
 await late();
 assert.equal(await page.locator('.kg-remote').count(),0);
 assert.equal(await button(nav,'知识图谱').count(),0);
 await pending();
 await login(context,'S001');tag='student-test';
 await notify();
 await button(nav,'自主测验').waitFor();
 assert.equal(await page.locator('.kg-remote').count(),0);
 assert.equal(await page.getByText('尚未提交的本机审核意见').count(),0);
 // Missing routes, invalid replies and early empty responses fall back to
 // the original cadence. They must not trigger a loop of immediate probes.
 await pending();
 await page.clock.pauseAt((await page.evaluate(()=>Date.now()))+500);
 for(const response of [{status:404,body:''},{status:204,body:''},{json:{}},{status:503,body:''}]){
  const count=probes;
  await notify(response,0);
  await page.evaluate(()=>document.visibilityState);
  assert.equal(probes,count);
  await page.clock.fastForward(15100);
  await pending();
  assert.equal(probes,count+1);
 }
 await notify({status:503,body:''},0);
 await context.setOffline(true);
 await page.getByText(/网络未连接/).waitFor();
 assert.equal(await page.locator('[data-teaching-board]').count(),0);
 await context.setOffline(false);
 await button(nav,'自主测验').waitFor();
 await pending();
 active=false;
 await notify({status:401,body:''});
 await page.getByRole('link',{name:'使用学校账号登录'}).waitFor();
 assert.equal(await page.locator('[data-teaching-board]').count(),0);
 assert.ok(probes>=6);
 assert.deepEqual(errors,[]);
});
