import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {activeUser,seedStore,STORE_KEY} from '../src/identity.ts';
import {assignExperiment,reviewExperiment,saveExperimentTemplate,studentExperimentAction} from '../src/experiments.ts';
import {readPersistedStore} from './persisted-store.mjs';

const acceptance='提交分块数量与来源说明。',submission='本次分块数量为 8，来自第二章。';
const result='姓名栏待脱敏。'+submission,feedback='请补充一条带页码的样例。';
const titles=['课程资料分块','文档索引验证'];
let store=seedStore();
const teacher=activeUser(store,'T001'),student=activeUser(store,'S001'),model=store.models[0];
Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
for(const title of titles){
 store=saveExperimentTemplate(store,teacher,{courseId:1,title,references:'私有课程参考',guide:'实验指导原文',acceptance,enabled:true,rewardPoints:5});
 const template=store.experimentTemplates.find(t=>t.title===title);
 store=assignExperiment(store,teacher,1,template.id,'2099-12-31',[student.id]);
 const {id}=store.experimentRuns[0];
 store=studentExperimentAction(store,student,id,'start');
 store=studentExperimentAction(store,student,id,'submit','历史提交内容');
 store=reviewExperiment(store,teacher,id,false,'历史教师意见');
 store=studentExperimentAction(store,student,id,'submit',result,[{id:'private-file',name:'学生甲的报告.pdf',type:'application/pdf',size:32}]);
 assert.equal(store.experimentRuns[0].status,'待验收');
}

const requests=[],lookups=[],receipts=new Map(),errors=[],confirmations=[];
let approve=false,dropReply=false,browser;
const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
try{
 await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',dialog=>{
  confirmations.push(dialog.message());
  return approve?dialog.accept():dialog.dismiss();
 });
 // Keep model settlement separate from delivery and block external requests.
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(!url.pathname.startsWith('/api/')&&req.method()==='GET')return route.continue();
  if(url.pathname!=='/api/skill-gateway'||req.method()!=='POST')return route.abort();
  const b=req.postDataJSON();
  if(b.action==='course-ai-status')return route.fulfill({json:{config:{modelId:model.id,model:model.name,revision:1,enabled:true,...model.pointRates}}});
  if(b.action==='course-ai-teaching-receipt'){
   lookups.push(b);
   const saved=receipts.get(b.id);
   return route.fulfill({json:saved&&b.digest===saved.digest?{state:'complete',result:saved}:{state:'unknown'}});
  }
  if(b.action!=='course-ai-teaching')return route.abort();
  requests.push(b);
  const digest=createHash('sha256').update(JSON.stringify([b.action,b.modelId,b.revision,b.courseId,b.input])).digest('hex');
  const text=JSON.stringify({checks:[
   {criterion:'分块数量',status:'supported',evidence:'分块数量为 8',note:'数量与章节均已列明。'},
   {criterion:'来源说明',status:'verify',evidence:'',note:'请人工核对附件中的页码。'}
  ],feedback});
  receipts.set(b.id,{model:model.name,inputTokens:100,outputTokens:50,points:0.2,text,digest});
  return dropReply?route.abort():route.fulfill({json:receipts.get(b.id)});
 });
 await page.goto(origin);
 await page.evaluate(({store,key})=>{
  localStorage.setItem(key,JSON.stringify(store));
  sessionStorage.setItem('digital-avatar-session-v2','T001');
 },{store,key:STORE_KEY});
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('实验成果'));
 await page.reload();
 const review=page.getByRole('dialog',{name:'教师初验'}),button=name=>review.getByRole('button',{name,exact:true});
 const preview=review.getByLabel('发送给 AI 的成果文本',{exact:true}),opinion=review.getByLabel('验收意见',{exact:true});
 const decision=review.getByLabel('验收结论',{exact:true});
 const stored=()=>readPersistedStore(page);
 async function open(title){
  await page.getByRole('row').filter({hasText:title}).getByRole('button',{name:'教师初验'}).click();
  await button('AI 辅助验收').click();
 }
 async function assertUnreviewed(){
  const saved=await stored();
  assert.deepEqual(saved.experimentRuns,store.experimentRuns,'AI must leave the student submission and review history intact');
  assert.deepEqual(saved.personal.T001.courseChats||[],store.personal.T001.courseChats||[],'no experiment text in course chats');
  assert.equal(saved.personal.S001.points,store.personal.S001.points);
  assert.equal(saved.personal.T001.points,store.personal.T001.points-receipts.size*0.2);
  assert.deepEqual(saved.teachingUsage.map(t=>t.id).sort(),[...receipts.keys()].sort());
 }

 await open(titles[0]);
 assert.equal(await preview.inputValue(),result);
 await preview.fill(submission);
 await decision.selectOption('需补充');
 await opinion.fill('教师原有意见。');
 assert.equal(requests.length,0);
 await button('生成验收建议').click();
 assert.equal(confirmations.length,1);
 assert.match(confirmations[0],/积分/);
 assert.equal(requests.length,0,'declining confirmation must not send the submission');
 approve=true;
 await button('生成验收建议').click();
 await button('追加到验收意见').waitFor();
 assert.equal(requests.length,1);
 assert.equal(requests[0].courseId,1);
 const input=JSON.parse(requests[0].input);
 assert.deepEqual({...input,question:JSON.parse(input.question)},{mode:'实验验收',sources:[],question:{acceptance,submission,attachmentCount:1}});
 assert.doesNotMatch(JSON.stringify(requests[0]),/S001|学生甲|姓名栏|私有课程参考|实验指导原文|历史提交|历史教师|教师原有|private-file/);
 await review.getByText('请人工核对附件中的页码。').waitFor();
 assert.equal(await opinion.inputValue(),'教师原有意见。');
 assert.equal(await decision.inputValue(),'需补充');
 await opinion.fill('文'.repeat(2000));
 assert.equal(await button('追加到验收意见').isDisabled(),true);
 assert.equal((await opinion.inputValue()).length,2000);
 await opinion.fill('教师原有意见。');
 await page.setViewportSize({width:390,height:844});
 assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'mobile review fits the dialog');
 assert.ok(await review.evaluate(el=>el.querySelector('.experiment-ai-advice').getBoundingClientRect().bottom<=
  el.querySelector('.experiment-dialog-aside').getBoundingClientRect().top),'mobile review form must follow the whole advice without overlap');
 await button('追加到验收意见').click();
 assert.equal(await opinion.evaluate(el=>el===document.activeElement),true);
 const amended=await opinion.inputValue();
 assert.ok(amended.startsWith('教师原有意见。')&&amended.endsWith(feedback));
 assert.equal(await decision.inputValue(),'需补充');
 await opinion.fill('教师再次修改。');
 await assertUnreviewed();
 await button('取消').click();
 await review.waitFor({state:'hidden'});

 // Simulate a lost reply after settlement. Only the receipt lookup can
 // recover the same advice after a reload, without another paid generation.
 await page.setViewportSize({width:1440,height:900});
 dropReply=true;
 await open(titles[1]);await preview.fill(submission);
 await button('生成验收建议').click();
 await button('核对上次请求').waitFor();
 assert.equal(requests.length,2);
 assert.notEqual(requests[0].id,requests[1].id);
 await page.reload();
 // Another submission in the same course must not inherit the pending one.
 await open(titles[0]);
 await button('核对上次请求').click();
 await review.getByText(/本课程另有待核对的请求/).waitFor();
 assert.equal(lookups.length,0);
 await button('取消').click();
 await open(titles[1]);
 await button('核对上次请求').click();
 await button('填入验收意见').click();
 assert.equal(await opinion.inputValue(),feedback);
 assert.equal(lookups.at(-1).id,requests[1].id);
 assert.equal(lookups.at(-1).input,undefined);
 assert.equal(requests.length,2);
 await assertUnreviewed();
 await decision.selectOption('需补充');
 await opinion.fill('教师复核后修改的反馈。');
 await button('退回修改').click();
 await review.waitFor({state:'hidden'});
 const after=await stored();
 const run=after.experimentRuns.find(r=>r.assignmentId===after.experimentAssignments.find(a=>a.title===titles[1]).id);
 assert.equal(run.status,'需补充');
 assert.equal(run.feedback,'教师复核后修改的反馈。');
 assert.equal(after.personal.T001.experimentAdvice.length,1);
 assert.equal(after.personal.S001.points,store.personal.S001.points);
 // No model configured: the teacher can still check the submission manually.
 await page.evaluate(key=>{
  const s=JSON.parse(localStorage.getItem(key));
  s.models=[];s.modelRouting.courseModels={};localStorage.setItem(key,JSON.stringify(s));
 },STORE_KEY);
 await page.reload();
 await open(titles[0]);
 await review.getByText(/继续人工验收/).waitFor();
 assert.equal(await button('生成验收建议').count(),0);
 await opinion.fill('已人工核实。');
 await button('初验通过并提交终验').click();
 await review.waitFor({state:'hidden'});
 const manual=await stored();
 assert.equal(manual.experimentRuns.find(r=>r.id!==run.id&&r.feedback==='已人工核实。').status,'待平台终验');
 assert.equal(manual.personal.S001.points,store.personal.S001.points);
 assert.equal(requests.length,2);
 assert.deepEqual(errors,[]);
 console.log('Experiment AI review preview, manual adoption and receipt recovery passed');
}finally{await browser?.close();await server.close()}
