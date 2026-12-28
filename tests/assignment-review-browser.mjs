import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';
import {GenericContainer,Wait} from 'testcontainers';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const title='逐题批阅练习';
const teacher='T001',student='S001';
const privateNote='复核用私有依据';
const production=process.argv.includes('--production');
const preview=production&&!process.argv.includes('--campus-build');
if(!production)process.env.VITE_TEACHING_MODE='campus';

for(const structured of [false,true])test((structured?'structured assessment':'legacy assignment')+
 ': one paid suggestion survives a lost response across teaching entries and never saves or publishes a grade',async t=>{
 let container,server,browser,gateway;
 t.after(async()=>{
  await browser?.close();
  if(server?.listening){server.close();await server.teachingClosed}
  await gateway?.close();
  await container?.stop();
 });
 const {env,login,request,courseId,origin,pool}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 async function api(user,path,body){
  const res=await request(user,path,{body,headers:structured?{'x-teaching-format':'2'}:{}});
  assert.equal(res.status,200,JSON.stringify(res.data).slice(0,200));
  return res.data;
 }
 const version=structured?{paperVersion:2}:{};
 await api(teacher,'/assignment-batches',{title,...version,...(structured?{kind:'测验'}:{}),
  targets:[{courseId,rosterVersion:1,bankVersion:1}],questions:structured?[
  {question:'计算误差变化并说明原因',type:'计算题',max:40,referenceAnswer:'0.5',tolerance:0.01,explanation:'内部解析'},
  {question:'说明判断依据',type:'材料分析题',max:60,materialText:'学生甲的两次记录显示趋势相反。',referenceAnswer:'验证集依据'},
 ]:[
  {question:'说明判断依据',type:'简答题',max:40,referenceAnswer:'训练集依据',explanation:'内部解析'},
  {question:'说明判断依据',type:'简答题',max:60,referenceAnswer:'验证集依据'},
 ]});
 const {id}= (await api(student,'/courses/'+courseId+'/works')).items[0];
 const path='/works/'+id,initial=await api(student,path);
 const [one,two]=initial.items.map(i=>i.id);
 await api(student,path+'/submissions',{...version,expectedRevision:initial.revision,answers:{
  [one]:'学生甲 S001 训练误差下降。'+(structured?'下降值为 0.5。':''),[two]:'验证误差上升。校外昵称小松鼠',
 }});
 const work=await api(teacher,path);
 const unchanged=async()=>{
  const latest=await api(teacher,path);
  assert.equal(latest.status,'待批阅');
  assert.equal(latest.revision,work.revision);
  assert.equal(latest.score,undefined);
  assert.equal((await api(student,path)).items.some(item=>item.comment!==undefined),false);
 };

 // Use the production gateway, real school cookies, PostgreSQL and Redis.
 // Only provider output is simulated. Return two matching question texts out of order.
 container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 async function redis(command){
  const {output,exitCode}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 }
 const managedIssuer=createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex');
 const config={model:'fixture',revision:1,enabled:true,inputRate:'2',outputRate:'4'};
 await redis(['SET','platform-models:v1:'+managedIssuer,JSON.stringify({ids:[9]})]);
 await redis(['SET','course-ai:config:9',JSON.stringify({...config,managedIssuer,kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1'})]);
 await redis(['SET','wallet:units:'+teacher,1000000]);
 const messages=[];
 const advice={items:[
  {itemId:two,score:44.5,reason:privateNote,evidence:'验证误差上升',feedback:'比较两个指标'},
  {itemId:one,score:40,reason:privateNote,evidence:'训练误差下降',feedback:'正确'},
 ]};
 gateway=createSkillGateway({env:{...env,SKILL_ALLOWED_ORIGIN:origin},redis,fetcher:async(_url,options)=>{
  messages.push(JSON.parse(options.body).messages.at(-1).content);
  return Response.json({choices:[{message:{content:JSON.stringify(advice)}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 server=createProductionServer({env,redis,gateway});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/api/skill-gateway';
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const pages=[],errors=[],actions=[],writes=[];
 let lose=true,beforeLookup;
 async function device(actor,campus,width=1200){
  const context=await browser.newContext({viewport:{width,height:900}});
  await login(context,actor);
  const page=await context.newPage();
  pages.push(page);
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.route('**/api/skill-gateway',async route=>{
   const payload=route.request().postDataJSON();
   actions.push(payload);
   if(payload.action==='course-ai-teaching-receipt'&&beforeLookup)await beforeLookup();
   const response=await route.fetch({url});
   if(!response.ok())errors.push([response.status(),await response.text()]);
   if(lose&&payload.action==='course-ai-teaching'){lose=false;await route.abort('failed');return}
   await route.fulfill({response});
  });
  page.on('request',req=>{
   if(/\/(grades|publication)$/.test(req.url()))writes.push({id:req.headers()['idempotency-key'],body:req.postDataJSON()});
  });
  await page.goto(origin+(campus?'/teacher/assignments'+(preview?'?teaching=campus':''):'/teaching'),{waitUntil:'domcontentloaded'});
  const row=page.locator(campus?'.assignment-table tr':'button.rt-item').filter({hasText:title}).filter({hasText:student});
  await (campus?button(row,'教师批阅'):row).click({timeout:30000});
  return page;
 }
 try{
  const first=await device(teacher,true);
  if(!structured){
   // A score of zero and a comment alone must both count as manual review,
   // including edits made before opening the assistant for the first time.
   await field(first,'第 1 题得分').fill('0');
   await field(first,'第 2 题评语').fill('手工意见');
  }
  await button(first,'AI 辅助批阅').click();
  const panel=first.getByRole('region',{name:'AI 辅助批阅'});
  if(structured){
   const calculation=panel.getByRole('checkbox',{name:/第 1 题 · 计算题/});
   assert.equal(await calculation.isChecked(),false);
   assert.equal(await panel.getByRole('checkbox',{name:/第 2 题 · 材料分析题/}).isChecked(),true);
   await panel.getByText(/两次记录显示趋势相反/).waitFor();
   await calculation.check();
   await panel.getByText(/允许的绝对误差.*0\.01/).waitFor();
  }else{
   const choices=panel.getByRole('checkbox');
   assert.equal(await choices.nth(0).isChecked(),false);
   assert.equal(await choices.nth(1).isChecked(),false);
   assert.ok(await button(panel,'生成批阅建议').isDisabled());
   await choices.nth(0).check();
   await field(first,'第 1 题得分').fill('12');
   await field(first,'第 2 题评语').fill('');
   assert.ok(await choices.nth(0).isChecked()); // explicit inclusion wins
   assert.ok(await choices.nth(1).isChecked());
   await choices.nth(1).uncheck();
   await field(first,'第 1 题得分').fill('');
   await button(first,'AI 辅助批阅').click();
   await button(first,'AI 辅助批阅').click();
   assert.equal(await choices.nth(1).isChecked(),false); // explicit exclusion survives reopening
   await choices.nth(1).check();
   assert.equal(messages.length,0);
  }
  const previewOne=field(panel,'第 1 题发送给 AI 的作答');
  assert.doesNotMatch(await previewOne.inputValue(),/学生甲|S001/);
  const previewTwo=field(panel,'第 2 题发送给 AI 的作答');
  await previewTwo.focus();
  await previewTwo.evaluate(node=>node.setSelectionRange(node.value.indexOf('校外'),node.value.length));
  await button(panel,'隐去选中文字').last().click();
  assert.doesNotMatch(await previewTwo.inputValue(),/小松鼠/);
  // Switching windows for a second opinion must not silently undo redactions.
  const refreshed=first.waitForResponse(r=>r.url().endsWith(path)&&r.ok());
  await first.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await refreshed;
  assert.doesNotMatch(await previewTwo.inputValue(),/小松鼠/);
  first.once('dialog',dialog=>dialog.dismiss());
  await button(first,'生成批阅建议').click();
  assert.equal(messages.length,0);
  assert.deepEqual((await api(teacher,path+'/review-requests')).items,[]);
  let confirmation;
  first.once('dialog',dialog=>{confirmation=dialog.message();return dialog.accept()});
  await button(first,'生成批阅建议').click();
  await first.getByText(/连接中断或超时/).waitFor();
  assert.match(confirmation,/fixture.*2 题.*1 次请求.*积分/);
  assert.equal(messages.length,1);
  assert.doesNotMatch(messages[0],/学生甲|S001|小松鼠|人工智能一班|内部解析/);
  if(structured)assert.match(messages[0],/两次记录显示趋势相反/);
  const [record]=(await api(teacher,path+'/review-requests')).items;
  assert.deepEqual(record.itemIds,[one,two]);
  assert.deepEqual((await api('T002',path+'/review-requests')).items,[]);
  await unchanged();

  // A repeat with the same preview resolves to the existing receipt.
  first.once('dialog',dialog=>dialog.accept());
  await button(first,'生成批阅建议').click();
  await button(first,'采纳第 2 题建议').waitFor();
  assert.equal(messages.length,1);
  await field(first,'总评').fill('一份将被删除的草稿');
  await first.getByText('已连接教学服务',{exact:true}).waitFor();

  // A sibling tab deletes this draft. A stale adoption must not recreate it.
  const peer=await first.context().newPage();
  await peer.goto(origin+'/teaching',{waitUntil:'domcontentloaded'});
  await peer.locator('button.rt-item').filter({hasText:title}).filter({hasText:student}).click();
  await peer.locator('.rt-drafts summary').first().click();
  peer.once('dialog',dialog=>dialog.accept());
  await button(peer,'删除本机草稿').click();
  await peer.locator('.rt-drafts').waitFor({state:'detached'});
  await button(first,'采纳第 2 题建议').click();
  await first.getByRole('alert').filter({hasText:'其他页面已更新此草稿'}).waitFor();
  assert.equal(await field(first,'第 2 题得分').inputValue(),'');
  await first.reload();
  await button(first.locator('.assignment-table tr').filter({hasText:title}).filter({hasText:student}),'教师批阅').click();
  assert.equal(await field(first,'总评').inputValue(),'');
  await peer.close();

  const second=await device(teacher,false,390);
  await button(second,'AI 辅助批阅').click();
  await button(second,'核对建议').click();
  await button(second,'采纳第 2 题建议').waitFor();
  assert.equal(await field(second,'第 1 题得分').inputValue(),'');
  assert.equal(await field(second,'第 2 题得分').inputValue(),'');
  assert.ok(await second.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));

  // A teacher editing during revalidation wins, including an explicit zero.
  let release,started;
  const ready=new Promise(resolve=>{started=resolve});
  const wait=new Promise(resolve=>{release=resolve});
  beforeLookup=async()=>{started();await wait};
  await button(second,'采纳第 1 题建议').click();
  await ready;
  await field(second,'第 1 题得分').fill('0');
  await field(second,'第 1 题评语').fill('请复查训练集');
  release();beforeLookup=undefined;
  await second.getByText(/草稿已更改/).waitFor();
  assert.equal(await field(second,'第 1 题得分').inputValue(),'0');
  await button(second,'采纳第 2 题建议').click();
  await second.getByText(/第 2 题已填入本机草稿/).waitFor();
  assert.equal(await second.getByRole('region',{name:'AI 辅助批阅'}).getByRole('checkbox').nth(1).isChecked(),false);
  assert.equal(await field(second,'第 2 题得分').inputValue(),'44.5');
  assert.equal(await field(second,'第 2 题评语').inputValue(),'比较两个指标');
  assert.equal(await field(second,'发布成绩时公开第 2 题参考答案和解析').isChecked(),false);
  assert.equal(await field(second,'总评').inputValue(),'');
  assert.deepEqual(writes,[]);
  await unchanged();
  await field(second,'第 2 题得分').fill('45.25');
  await button(second,'保存批阅').click();
  await second.getByText('保存批阅已确认。',{exact:true}).waitFor();
  assert.equal(writes.length,1);
  assert.notEqual(writes[0].id,record.id);
  assert.deepEqual(writes[0].body,{expectedRevision:work.revision,comment:'',grades:{
   [one]:{awarded:0,comment:'请复查训练集',releaseAnswer:false},
   [two]:{awarded:45.25,comment:'比较两个指标',releaseAnswer:false},
  }});
  const hidden=await api(student,path);
  assert.equal(hidden.status,'待发布');
  assert.doesNotMatch(JSON.stringify(hidden),/45\.25|比较两个指标|复核用私有依据/);
  second.once('dialog',dialog=>dialog.accept());
  await button(second,'发布成绩').click();
  await second.getByText('发布成绩已确认。',{exact:true}).waitFor();
  const visible=await api(student,path);
  assert.equal(visible.score,45.25);
  if(structured){
   assert.equal(visible.kind,'测验');
   assert.equal(visible.items[0].tolerance,undefined);
   assert.equal(visible.items[0].referenceAnswer,undefined);
  }
  assert.equal(visible.items[1].comment,'比较两个指标');
  assert.doesNotMatch(JSON.stringify(visible),/复核用私有依据|训练集依据|验证集依据/);
  assert.equal(messages.length,1);
  assert.equal(actions.filter(a=>a.action==='course-ai-teaching').length,1);
  assert.ok(actions.filter(a=>a.action==='course-ai-teaching-receipt').every(a=>a.id===record.id&&!a.input));
  assert.equal(new Set([...writes.map(w=>w.id),record.id]).size,3);
  assert.equal((await pool.query('SELECT revision FROM teaching.works WHERE id=$1',[id])).rows[0].revision,work.revision+2);

  // The queue selects only waiting papers. It never carries a previous
  // selection, suggestion or consent into another student's form.
  const queued='逐卷核对';
  await api(teacher,'/assignment-batches',{title:queued,targets:[{courseId,rosterVersion:1,bankVersion:1}],
   questions:[{question:'',max:100,sourceQuestion:{id:'q1',version:1}}]});
  for(const user of [student,'S002']){
   const entry=(await api(user,'/courses/'+courseId+'/works')).items.find(w=>w.title===queued);
   const next=await api(user,'/works/'+entry.id);
   await api(user,'/works/'+entry.id+'/submissions',{expectedRevision:next.revision,answers:{[next.items[0].id]:'独立测试集'}});
  }
  await second.goto(origin+'/teaching',{waitUntil:'domcontentloaded'});
  await button(second,'逐份批阅本页 · 2 份').click();
  const firstStudent=await second.locator('.rt-panel').filter({hasText:queued}).getByText(/学生[甲乙] · S00/).innerText();
  await button(second,'AI 辅助批阅').click();
  const choice=second.getByRole('checkbox',{name:/第 1 题 · 单选题/});
  await choice.waitFor();
  assert.equal(await choice.isChecked(),false);
  assert.equal(await button(second,'生成批阅建议').isDisabled(),true);
  await choice.check();
  await field(second,'第 1 题发送给 AI 的作答').waitFor();
  await button(second,'下一份答卷').click();
  await second.getByText(/第 2 \/ 2 份/).waitFor();
  assert.notEqual(await second.locator('.rt-panel').filter({hasText:queued}).getByText(/学生[甲乙] · S00/).innerText(),firstStudent);
  assert.equal(await button(second,'AI 辅助批阅').getAttribute('aria-expanded'),'false');
  await button(second,'暂停并返回列表').click();
  await button(second,'逐份批阅本页 · 2 份').waitFor();
  assert.equal(messages.length,1);
  assert.equal(writes.length,2);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1250));
  t.diagnostic(JSON.stringify(errors));throw error;
 }
});
