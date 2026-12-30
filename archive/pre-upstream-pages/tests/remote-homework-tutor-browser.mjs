import assert from 'node:assert/strict';
import test from 'node:test';
import {teachingModelFixture} from './teaching-model-fixture.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const field=(root,name)=>root.getByLabel(name,{exact:true});
const student='S001',teacher='T001',title='模型诊断课后作业',quiz='独立测验';
const material='训练误差下降，验证误差上升。',item='材料中哪两个指标需要比较？';
const draft='我的初步想法是只比较训练误差。',otherDraft='另题草稿不参与辅导';
const prompts=['请提示我先关注哪一处变化。','我的初步思路还缺少什么？'];
const replies=['先找出两个数据集分别对应的指标。','试着把验证误差的变化也列出来。'];

test('campus tutoring uses one authorized homework item and private course history without submitting the draft',async t=>{
 const calls=[],writes=[],errors=[],turns=[];
 let holdReply,replyArrived;
 const firstReply=new Promise(resolve=>{replyArrived=resolve}),releaseFirst=new Promise(resolve=>{holdReply=resolve});
 const {request,origin,courseId,login,browser,url,redis}=await teachingModelFixture(t,{actor:student,fetcher:async(_provider,options)=>{
  const {messages}=JSON.parse(options.body);
  const answer=replies[calls.length];
  calls.push(JSON.parse(messages.at(-1).content));
  return Response.json({choices:[{message:{content:JSON.stringify({answer,basis:'general',citations:[],insufficient:false})}}],
   usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 async function api(actor,path,body){
  const res=await request(actor,path,{body,headers:{'x-teaching-format':'2'}});
  assert.equal(res.status,200,JSON.stringify(res.data).slice(0,200));
  return res.data;
 }
 const targets=[{courseId,rosterVersion:1,bankVersion:1}];
 await api(teacher,'/assignment-batches',{title,kind:'作业',paperVersion:2,targets,questions:[
  {type:'材料分析题',question:item,materialText:material,max:60,referenceAnswer:'教师私有参考要点',explanation:'教师私有解析'},
  {type:'简答题',question:'另题题面不参与辅导',max:40,referenceAnswer:'另题参考答案'},
 ]});
 await api(teacher,'/assignment-batches',{title:quiz,kind:'测验',paperVersion:2,targets,
  questions:[{type:'简答题',question:'测验保密题面',max:100}]});
 const root='/courses/'+courseId;
 const list=await api(student,root+'/works');
 const path='/works/'+list.items.find(w=>w.title===title).id;
 const before=await api(teacher,path);
 async function device(actor,campus=false){
  const context=await browser.newContext({viewport:{width:campus?390:1200,height:860}});
  await login(context,actor);
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{
   if(req.method()==='POST'&&req.url().includes('/api/teaching/v1/'))writes.push(req.url());
  });
  await page.route('**/api/skill-gateway',async route=>{
   const payload=route.request().postDataJSON();
   const response=await route.fetch({url,timeout:30000});
   if(!response.ok())errors.push([response.status(),await response.text()]);
   if(payload.action==='course-ai-chat'){
    turns.push(payload);
    if(turns.length===1&&response.ok()){replyArrived();await releaseFirst}
    // Commit the second turn, then lose only the browser response.
    if(turns.length===2&&response.ok())return route.abort('failed');
   }
   await route.fulfill({response});
  });
  await page.goto(origin+(campus?'/student/assignments?teaching=campus':'/teaching'),{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:campus?'作业与测验':'作业列表',exact:true}).waitFor({timeout:30000});
  return page;
 }
 const first=await device(student,true);
 const open=async name=>{
  await button(first.locator('.assignment-table tr').filter({hasText:name}),'去作答').click();
  await field(first,'第 1 题答案').waitFor();
 };
 await open(quiz);
 assert.equal(await first.getByRole('button',{name:/^辅导第/}).count(),0);
 await button(first,'返回作业列表').click();
 await open(title);
 await field(first,'第 1 题答案').fill(draft);
 await field(first,'第 2 题答案').fill(otherDraft);
 for(const [i,question] of prompts.entries()){
  if(i){
   await first.reload({waitUntil:'domcontentloaded'});
   await open(title);
  }
  await button(first,'辅导第 1 题').click();
  const attach=field(first,'附上本题作答');
  assert.equal(await attach.isChecked(),false);
  await field(first,'辅导问题').fill(question);
  // A focus-triggered identity read must leave the unsubmitted tutor
  // input mounted. No model request is needed for this check.
  await first.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await first.waitForTimeout(500);
  assert.equal(await field(first,'辅导问题').inputValue(),question);
  if(i)await attach.check();
  const send=button(first,'发送辅导问题');
  if(!i){
   first.once('dialog',dialog=>dialog.dismiss());
   await send.click();
   assert.equal(calls.length,0);
  }
  first.once('dialog',dialog=>dialog.accept());
  await send.click();
  if(!i){
   await firstReply;
   await first.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await first.waitForTimeout(500);
   assert.equal(await field(first,'辅导问题').inputValue(),question);
   assert.equal(await field(first,'辅导问题').isDisabled(),true);
   holdReply();
  }
  if(i){
   await first.getByText(/连接中断或超时/).waitFor({timeout:30000});
   assert.equal(await field(first,'辅导问题').inputValue(),question);
   first.once('dialog',dialog=>dialog.accept());
   await send.click();
  }
  await first.getByText(replies[i],{exact:false}).waitFor({timeout:30000});
  assert.equal(calls.length,i+1);
  const input=calls[i];
  assert.equal(input.question,question);
  assert.equal(input.homework.question,item);
  assert.equal(input.homework.materialText,material);
  assert.equal(input.homework.studentAnswer,i?draft:undefined);
  if(!i)assert.ok(!JSON.stringify(input).includes(draft));
  else assert.deepEqual(input.recentConversation.map(v=>[v.question,v.answer]),[[prompts[0],replies[0]]]);
  assert.doesNotMatch(JSON.stringify(input),/另题|教师私有|测验保密|referenceAnswer|explanation|S001|学生甲/);
  assert.equal(await field(first,'第 1 题答案').inputValue(),draft);
  assert.equal(await field(first,'第 2 题答案').inputValue(),otherDraft);
 }
 assert.deepEqual(await api(teacher,path),before);
 assert.equal(turns.length,3);
 assert.notEqual(turns[0].id,turns[1].id);
 assert.deepEqual(turns[1],turns[2]);
 assert.equal(JSON.parse(turns[0].input).tutoring.answer,undefined);
 assert.equal(JSON.parse(turns[1].input).tutoring.answer,draft);
 assert.equal(await redis(['LLEN','skill:usage:'+student]),2);
 const history=await api(student,root+'/learning?section=questions');
 assert.equal(history.total,2);
 assert.doesNotMatch(JSON.stringify(history),/另题|我的初步想法|教师私有/);

 // A new device receives private replies, never the first device's local draft.
 const second=await device(student);
 await second.locator('button.rt-item').filter({hasText:title}).click();
 assert.equal(await field(second,'第 1 题答案').inputValue(),'');
 await button(second,'课程答疑').click();
 for(const text of [...prompts,...replies])await second.getByText(text,{exact:true}).waitFor();
 assert.equal(await second.getByText('AI · 仅本人可见',{exact:true}).count(),2);
 const reviewer=await device(teacher);
 await button(reviewer,'课程答疑').click();
 await reviewer.getByText('暂无提问。',{exact:true}).waitFor();
 for(const who of [teacher,'S002'])assert.equal((await api(who,root+'/learning?section=questions')).total,0);
 assert.deepEqual(writes,[]);
 assert.deepEqual(errors,[]);
});
