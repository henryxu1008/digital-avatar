import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buffer} from 'node:stream/consumers';
import test from 'node:test';
import {chromium} from 'playwright';
import {teachingTestServer} from './teaching-test-server.mjs';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const visible=(page,text)=>page.getByText(text,{exact:true}).first().waitFor();
const fits=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
const title='模型评估实验',acceptance='说明测试集的用途。';
const submission='用独立测试集评估泛化能力。',feedback='请补充测试集样本量。';
const revision=submission+'测试集包含 200 条样本。',revisedFeedback='已列出样本数量。';
const returned='请写明独立测试集的样本数量。';
const teacherFeedback='已核实数据来源，请保留实验日志。',finalFeedback='已核对实验记录。';
const filename='学生甲的实验记录.txt',file=Buffer.from('仅限人工核实的实验日志。');
const question='需要同时提交验证集吗？',answer='本次只需说明独立测试集的使用方法。';

test('remote experiment from assignment to AI-assisted initial review and independent platform decision',async t=>{
 const {origin,login,request,courseId}=await teachingTestServer(t,{port:4922,experiments:true});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const pages=[],errors=[],calls=[],lookups=[],confirmations=[],receipts=new Map();
 const root=experimentBase(courseId);
 const model={modelId:9,revision:1,model:'test-model',enabled:true,inputRate:'1',outputRate:'2'};
 async function open(actor,width=1280){
  const context=await browser.newContext({viewport:{width,height:850}});
  await login(context,actor);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(12000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>{
   confirmations.push(dialog.message());
   return dialog.accept();
  });
  // All teaching reads and writes go through the real HTTP service.
  // Simulate settlement independently from delivery at the model gateway.
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname!=='/api/skill-gateway'){
    if(url.pathname.startsWith('/api/')&&!url.pathname.startsWith('/api/teaching/v1/'))return route.abort();
    return route.continue();
   }
   const b=req.postDataJSON();
   if(actor!=='T001')errors.push('Unexpected AI request from '+actor);
   if(b.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[model]}});
   if(b.action==='course-ai-teaching-receipt'){
    lookups.push(b);
    const result=receipts.get(b.id);
    return route.fulfill({json:result&&b.digest===result.digest?{state:'complete',result}:{state:'unknown'}});
   }
   if(b.action!=='course-ai-teaching'){
    errors.push('Unexpected AI action '+b.action);
    return route.abort();
   }
   calls.push(b);
   const digest=createHash('sha256').update(JSON.stringify([b.action,b.modelId,b.revision,b.courseId,b.input])).digest('hex');
   const first=b.experiment?.submissionVersion===1;
   const text=JSON.stringify({checks:[first?{
    criterion:'测试集用途',status:'supported',evidence:'独立测试集评估泛化能力',note:'正文明确说明评估目的。'
   }:{
    criterion:'测试集用途',status:'supported',evidence:'测试集包含 200 条样本。',note:'已补充样本量。'
   }],feedback:first?feedback:revisedFeedback});
   receipts.set(b.id,{model:model.model,inputRate:'1',outputRate:'2',inputTokens:100,outputTokens:50,points:0.2,text,digest});
   return first?route.abort('failed'):route.fulfill({json:receipts.get(b.id)});
  });
  await page.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded'});
  await button(page,'实验教学').click({timeout:30000});
  return page;
 }
 async function get(actor,path=root){
  const response=await request(actor,path);
  assert.equal(response.status,200,JSON.stringify(response.data).slice(0,200));
  return response.data;
 }
 async function save(page,action,kind){
  const url=origin+'/api/teaching/v1'+root+experimentPaths[kind];
  const [response]=await Promise.all([
   page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===url),
   button(page,action).click(),
  ]);
  assert.equal(response.status(),200,await response.text());
 }
 try{
  const teacher=await open('T001');
  await button(teacher,'新建实验项目').click();
  await field(teacher,'项目名称').fill(title);
  await field(teacher,'实验指导').fill('划分样本后记录结果。');
  await field(teacher,'参考资料').fill('模型评估教材');
  await field(teacher,'验收标准').fill(acceptance);
  await field(teacher,'学生奖励').fill('6');
  await save(teacher,'保存实验项目','expTemplate');
  const template=(await get('T001')).templates.find(t=>t.title===title);
  assert.equal(template.acceptance,acceptance);
  await button(teacher,'安排实验').click();
  await field(teacher,'实验项目').selectOption(template.id);
  await field(teacher,'截止时间').fill('2099-12-31T12:00');
  await teacher.getByRole('radio',{name:'指定学生'}).check();
  await teacher.getByRole('checkbox',{name:/学生甲/}).check();
  await save(teacher,'发布实验','expAssign');
  const catalog=await get('T001');
  assert.deepEqual(catalog.items.map(r=>r.studentId),['S001']);
  assert.equal((await get('S002')).total,0);
  const detail=root+'/runs/'+catalog.items[0].id;

  const student=await open('S001',375);
  await button(student,'查看实验').click();
  await save(student,'开始实验','expStart');
  await student.locator('.rt-status').filter({hasText:'进行中'}).waitFor();
  await field(student,'实验问题').fill(question);
  await save(student,'提交提问','expAsk');
  await visible(student,question);
  await field(student,'成果说明').fill('待脱敏内容。'+submission);
  await button(student,'添加佐证材料').click();
  await field(student,'标题').fill('样本划分表');
  await field(student,'内容').fill('仅人工核对的样本明细');
  const attachments=field(student,'选择成果附件');
  await attachments.setInputFiles({name:filename,mimeType:'text/plain',buffer:file});
  // Returning from a native picker refocuses the page. A successful
  // identity check must retain the selected File, not just its draft name.
  await Promise.all([
   student.waitForResponse(r=>r.url()===origin+'/api/teaching/v1/me'&&r.status()===200),
   student.waitForResponse(r=>r.url()===origin+'/api/teaching/v1'+detail&&r.status()===200),
   student.evaluate(()=>window.dispatchEvent(new Event('focus'))),
  ]);
  await attachments.waitFor();
  assert.equal(await attachments.evaluate(el=>el.files[0]?.name),filename);
  await save(student,'提交成果','expSubmit');
  await visible(student,'待验收');
  await fits(student);
  assert.equal(await button(student,'AI 辅助验收').count(),0);

  await button(teacher,'刷新').click();
  await visible(teacher.locator('.rt-results'),'待验收');
  await button(teacher,'查看实验').click();
  await teacher.getByText('实验记录 · 样本划分表',{exact:true}).click();
  await visible(teacher,'仅人工核对的样本明细');
  const [download]=await Promise.all([teacher.waitForEvent('download'),button(teacher,'下载 '+filename).click()]);
  assert.equal(download.suggestedFilename(),filename);
  assert.deepEqual(await buffer(await download.createReadStream()),file);
  await visible(teacher,question);
  await field(teacher,'教师答复').fill(answer);
  await save(teacher,'发送答复','expAnswer');
  await visible(teacher,answer);
  const decision=teacher.getByRole('combobox',{name:'验收结论'});
  await decision.selectOption('需补充');
  await button(teacher,'AI 辅助验收').click();
  const preview=teacher.getByRole('textbox',{name:/发送给 AI 的成果文本/});
  await preview.fill(submission);
  const opinion=teacher.getByRole('textbox',{name:'验收意见'});
  const before=await get('T001',detail);
  assert.deepEqual([before.status,before.submissionVersion,before.reviews.length],['待验收',1,0]);
  assert.equal(calls.length,0);
  const count=confirmations.length;
  await button(teacher,'生成验收建议').click();
  await button(teacher,'核对上次请求').waitFor();
  assert.equal(confirmations.length,count+1);
  assert.match(confirmations.at(-1),/积分/);
  assert.equal(calls.length,1);
  const [call]=calls,input=JSON.parse(call.input);
  assert.equal(call.teachingActor,encodeURIComponent(JSON.stringify(['https://school.test','T001','教师端'])));
  assert.deepEqual(call.experiment,{runId:before.id,expectedRevision:before.revision,submissionVersion:before.submissionVersion});
  assert.deepEqual([call.courseId,call.modelId,call.revision],[courseId,9,1]);
  assert.deepEqual({...input,question:JSON.parse(input.question)},{mode:'实验验收',sources:[],question:{acceptance,submission,attachmentCount:1}});
  assert.doesNotMatch(JSON.stringify(call),/待脱敏内容|学生甲|S001|验证集|实验日志|样本划分表|样本明细/);
  // After a full reload a teacher must be able to recover the exact redacted
  // request, without re-uploading the original submission or re-running AI.
  await teacher.reload({waitUntil:'domcontentloaded'});
  await button(teacher,'实验教学').click();
  await button(teacher,'查看实验').click();
  await button(teacher,'AI 辅助验收').click();
  await button(teacher,'核对上次请求').waitFor();
  assert.equal(await preview.inputValue(),submission);
  assert.equal(await preview.isEditable(),false);
  assert.equal(await button(teacher,'生成验收建议').count(),0);
  await button(teacher,'核对上次请求').click();
  await visible(teacher,'正文明确说明评估目的。');
  assert.equal(lookups.length,1);
  const [lookup]=lookups;
  assert.equal(lookup.id,call.id);
  assert.equal(lookup.teachingActor,call.teachingActor);
  assert.deepEqual(lookup.experiment,call.experiment);
  assert.equal(lookup.input,undefined);
  assert.equal(lookup.digest,receipts.get(call.id).digest);
  assert.equal(await opinion.inputValue(),'');
  await button(teacher,'填入验收意见').click();
  assert.equal(await opinion.inputValue(),feedback);
  assert.equal(await decision.inputValue(),'需补充');
  assert.deepEqual(await get('T001',detail),before,'adopting a suggestion must not submit a review');
  await opinion.fill(returned);
  await save(teacher,'退回修改','expReview');
  await visible(teacher,'需补充');
  assert.deepEqual((await get('A001',detail)).submissions,[]);

  // A returned version retains its own history, but the next preview must
  // use only the new text. This time the original model reply arrives.
  await button(student,'刷新').click();
  await visible(student,returned);
  await field(student,'成果说明').fill(revision);
  await save(student,'提交成果','expSubmit');
  await visible(student,'待验收');
  await button(teacher,'刷新').click();
  await visible(teacher,'实验成果 · 第 2 版');
  await button(teacher,'AI 辅助验收').click();
  assert.equal(await preview.inputValue(),revision);
  assert.equal(await opinion.inputValue(),'');
  assert.equal(await button(teacher,'核对上次请求').count(),0);
  const latest=await get('T001',detail);
  await button(teacher,'生成验收建议').click();
  await visible(teacher,'已补充样本量。');
  assert.equal(calls.length,2);
  assert.notEqual(calls[1].id,call.id);
  assert.deepEqual(calls[1].experiment,{runId:before.id,expectedRevision:latest.revision,submissionVersion:2});
  assert.deepEqual(JSON.parse(JSON.parse(calls[1].input).question),{acceptance,submission:revision,attachmentCount:0});
  assert.equal(lookups.length,1);
  assert.equal(await opinion.inputValue(),'');
  await button(teacher,'填入验收意见').click();
  assert.equal(await opinion.inputValue(),revisedFeedback);
  await opinion.fill(teacherFeedback);
  await decision.selectOption('通过');
  await save(teacher,'初验通过并提交终验','expReview');
  await visible(teacher,'待平台终验');
  const initial=await get('A001',detail);
  assert.equal(initial.status,'待平台终验');
  assert.deepEqual(initial.submissions.map(s=>s.version),[2]);
  assert.deepEqual(initial.reviews.map(r=>[r.stage,r.reviewerId,r.feedback]),[['teacher','T001',teacherFeedback]]);
  assert.deepEqual(initial.rewards,[]);
  assert.deepEqual(initial.questions,[]);

  const admin=await open('A001');
  await button(admin,'查看实验').click();
  await visible(admin,teacherFeedback);
  assert.equal(await button(admin,'AI 辅助验收').count(),0);
  await admin.getByRole('textbox',{name:'终验意见'}).fill(finalFeedback);
  await save(admin,'终验通过','expFinalize');
  await button(student,'刷新').click();
  await visible(student,'已验收');
  await visible(student,finalFeedback);
  await visible(student,answer);
  assert.equal(await student.getByText(feedback).count(),0);
  const final=await get('S001',detail);
  assert.equal(final.status,'已验收');
  assert.deepEqual(final.reviews.map(r=>[r.stage,r.submissionVersion,r.reviewerId,r.feedback]),[
   ['teacher',1,'T001',returned],['teacher',2,'T001',teacherFeedback],['platform',2,'A001',finalFeedback],
  ]);
  // No wallet service is configured in this fixture. Only a finalized
  // review may create a pending award, never a claim that it was paid.
  assert.deepEqual(final.rewards.map(r=>[r.recipientId,r.points,r.status]),[['S001',6,'待入账']]);
  for(const draft of [feedback,revisedFeedback])assert.ok(!JSON.stringify(final).includes(draft));
  await fits(student);
  assert.equal(calls.length,2);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').ariaSnapshot()).slice(0,2600));
  t.diagnostic(JSON.stringify(errors));
  throw error;
 }
});
