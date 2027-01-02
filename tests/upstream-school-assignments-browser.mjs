import test from 'node:test';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {createProductionServer} from '../server/production.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {zipSync,strToU8} from 'fflate';
import {chromium} from 'playwright';
import {build,preview} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';

const button=(scope,name)=>scope.getByRole('button',{name,exact:true});

test('original assignment pages deliver a bank question to the other class and return a teacher-reviewed result across devices',{timeout:240000},async t=>{
 const backend=await teachingTestServer(t,{browser:false});
 // These original-page workflows verify campus HTTP/DB recovery across
 // independent browser devices. Serve one production bundle throughout,
 // not Vite's mutable dev module/optimizer graph.
 const dist=await mkdtemp(join(tmpdir(),'avatar-school-assignments-'));
 let site;
 t.after(async()=>{
  try{await site?.close()}finally{
   assert.equal(dirname(resolve(dist)),resolve(tmpdir()));
   await rm(dist,{recursive:true,force:true,maxRetries:3});
  }
 });
 await build({envFile:false,base:'/',build:{outDir:dist,emptyOutDir:true},logLevel:'error'});
 site=await preview({envFile:false,build:{outDir:dist},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],writes=[],devices=[],moduleFailures=[];
 let drop=true,dropQuiz=true,dropEdition=true,dropQuestion=true;
 const recovered=new Set();
 async function classroom(sub,action='作业与测验',configure){
  const role=sub==='T001'?'教师端':'学生端';
  const page=await browser.newPage({serviceWorkers:'block'});
  devices.push(page);
  page.setDefaultNavigationTimeout(60000);
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('requestfailed',request=>{
   if(request.resourceType()==='script')moduleFailures.push({sub,path:new URL(request.url()).pathname,failed:request.failure()?.errorText});
  });
  page.on('response',response=>{
   if(response.status()>=400&&response.request().resourceType()==='script')
    moduleFailures.push({sub,path:new URL(response.url()).pathname,status:response.status()});
  });
  page.on('dialog',dialog=>dialog.accept());
  // Only the campus sign-in is simulated. All assignments, authorization,
  // revisions, bank versions and receipts use the separate HTTP server and DB.
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'assignment-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   const headers=r.headers();
   if(headers['x-school-session']!=='assignment-test'||headers.authorization)errors.push('session '+path);
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256'].includes(k)));
   const response=await fetch(backend.origin+path+url.search,{method:r.method(),body:r.postDataBuffer()??undefined,redirect:'error',
    headers:{...forwarded,origin:backend.env.PLATFORM_ORIGIN,authorization:backend.authorization(sub)}});
   if(response.ok&&response.headers.get('content-type')?.includes('application/octet-stream'))
    return route.fulfill({status:200,body:Buffer.from(await response.arrayBuffer())});
   const body=await response.json();
   if(!response.ok)errors.push([path,response.status,body.error]);
   if((path.includes('/receipts/')||path.includes('/edition-receipts/'))&&response.ok)recovered.add(body.requestId);
   if(r.method()==='POST'){
    writes.push({sub,path,body:headers['x-part-sha256']?null:r.postDataJSON(),key:headers['idempotency-key'],receipt:body});
    if(dropQuestion&&path.endsWith('/qa-requests')&&response.ok){dropQuestion=false;return route.abort()}
    if(dropEdition&&path.endsWith('/editions')&&response.ok){dropEdition=false;return route.abort()}
    if(dropQuiz&&path.endsWith('/quiz-attempts')&&response.ok){dropQuiz=false;return route.abort()}
    if(drop&&path.endsWith('/assignment-batches')&&response.ok){drop=false;return route.abort()}
   }
   return route.fulfill({status:response.status,json:body});
  });
  await configure?.(page);
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(action));
  await page.getByRole('navigation',{name:role+'导航'}).waitFor({timeout:45000});
  return page;
 }
 const reload=page=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
 try{
  const teacher=await classroom('T001');
  await button(teacher,'＋ 发布作业与测验').click();
  const editor=teacher.getByRole('dialog',{name:'发布作业与测验'});
  await editor.getByLabel('作业标题').fill('从一班题库发给二班');
  await button(editor,'全选班级').click();
  await editor.getByRole('checkbox',{name:/人工智能一班/}).uncheck();
  await button(editor,'＋ 从题库添加题目').click();
  const picker=editor.getByRole('dialog',{name:'选择作业题目'});
  await picker.getByRole('checkbox',{name:/判断模型泛化能力/}).check();
  await picker.getByRole('button',{name:/添加所选题目/}).click();
  const publish=button(editor,'发布作业 · 1 个班级');
  await publish.click();
  await teacher.getByText(/连接中断或响应无效/).first().waitFor();
  await publish.click();
  await editor.waitFor({state:'hidden'});
  assert.equal(writes.length,1);
  assert.equal(writes[0].body.sourceCourse.courseId,backend.courseId);
  assert.equal(writes[0].body.targets[0].courseId,backend.otherCourseId);
  assert.equal(writes[0].receipt.targets.length,1);
  assert.deepEqual(writes[0].body.questions[0].sourceQuestion,{id:'q1',version:1});
  const student=await classroom('S003');
  await button(student,'去作答').click();
  await student.getByRole('radio',{name:'独立测试集'}).check();
  await button(student,'提交作答').click();
  await button(student,'确认提交').click();
  await button(student,'查看提交').waitFor();
  await reload(teacher);
  await button(teacher,'教师批阅').click();
  await teacher.getByLabel('教师确认分数',{exact:true}).fill('100');
  await teacher.getByLabel('评语',{exact:true}).fill('跨班成绩已核对');
  await button(teacher,'保存批阅').click();
  await button(teacher,'发布成绩').click();
  await teacher.getByText('成绩已发布',{exact:true}).first().waitFor();
  await reload(student);
  await button(student,'查看成绩').click();
  await student.getByText('跨班成绩已核对',{exact:true}).waitFor();
  assert.deepEqual(writes.map(w=>w.receipt.kind),['batch','submit','grade','publish']);
  assert.equal(new Set(writes.map(w=>w.key)).size,4);
  const exam=async()=>{
   const device=await classroom('S003','AI学习工作台');
   await button(device.locator('.wb-learning-scenes'),'考前冲刺').click();
   await button(device,'开始教师开放自测（1题）').waitFor();
   return device;
  };
  const pick=async(device,name)=>{
   await button(device,name).click();
   const picker=device.locator('.wb-exam-question-picker');
   await button(picker,'全选').click();
   await button(picker,'确认并填入指令').click();
   await picker.waitFor({state:'hidden'});
   return device.getByLabel('学习问题',{exact:true}).inputValue();
  };
  const pickQuiz=async(device)=>{
   await button(device,'开始教师开放自测（1题）').click();
   const picker=device.getByRole('region',{name:'选择自测题目'});
   const question=picker.getByRole('checkbox');
   assert.equal(await question.count(),1);
   assert.equal(await question.isChecked(),true);
   await question.uncheck();
   assert.equal(await picker.getByRole('button',{name:'开始自测（0题）'}).isDisabled(),true);
   await question.check();
   return picker;
  };
  const first=await exam();
  assert.match(await pick(first,'选择题目梳理重点（1题）'),/题号 p1（第 1 版）/);
  const firstQuiz=await pickQuiz(first);await button(firstQuiz,'开始自测（1题）').click();
  await first.getByRole('radio',{name:/欠拟合/}).check();
  await button(first,'提交答案').click();
  await first.getByText('回答错误',{exact:true}).waitFor();
  assert.deepEqual(writes[4].body,{questionId:'p1',version:1,expectedRevision:0,selected:1});
  assert.ok(recovered.has(writes[4].key));
  const other=await exam();
  assert.doesNotMatch(await other.locator('body').innerText(),/重练入口默认处理/);
  const review=await pick(other,'选择错题复习（1道）');
  assert.equal(writes.length,5,'preparing a review prompt is not a new attempt');
  assert.match(review,/题号 p1（第 1 版）/);
  assert.match(review,/我的作答：欠拟合/);
  const stalePicker=await pickQuiz(first);
  const nextQuiz=await pickQuiz(other);await button(nextQuiz,'开始自测（1题）').click();
  await other.getByRole('radio',{name:/过拟合/}).check();
  await button(other,'提交答案').click();
  await other.getByText('回答正确',{exact:true}).waitFor();
  assert.deepEqual(writes[5].body,{questionId:'p1',version:1,expectedRevision:1,selected:0});
  await button(stalePicker,'开始自测（1题）').click();
  await stalePicker.waitFor({state:'hidden'});
  await first.getByText(/更新.*重新|重新.*更新/).first().waitFor();
  assert.equal(writes.length,6,'a stale selection never submits or retries');
  await reload(first);
  await first.getByText(/已答 1 题 · 当前错题 0 题/).waitFor();
  await first.getByRole('button',{name:/答题历史.*2/}).click();
  // A campus authority/practice refresh creates a new history read. The
  // old rows are intentionally hidden until that query completes; checking
  // nth(1) and count in separate calls can straddle this loading state.
  await first.waitForFunction(()=>{
   const history=document.querySelector('.quiz-history');
   const rows=history?.querySelectorAll('ol > li');
   return history?.querySelector('button[aria-expanded="true"]')&&
    !history.querySelector('[role="status"],[role="alert"]')&&rows?.length===2&&
    [...rows].every(row=>{const {width,height}=row.getBoundingClientRect();return width>0&&height>0&&getComputedStyle(row).visibility==='visible'});
  });
  const attemptHistory=await backend.request('S003','/courses/'+backend.otherCourseId+'/quiz-history');
  assert.equal(attemptHistory.status,200);
  assert.equal(attemptHistory.data.total,2);
  assert.deepEqual(attemptHistory.data.items.map(({questionId,version,revision,selected,correct})=>({questionId,version,revision,selected,correct})),
   [{questionId:'p1',version:1,revision:2,selected:0,correct:0},{questionId:'p1',version:1,revision:1,selected:1,correct:0}]);
  assert.equal(writes.length,6);
  assert.equal((await backend.request('S001','/courses/'+backend.courseId+'/quiz-history')).data.total,0);
  const bank=await classroom('T001','AI出题');
  const imported=bank.getByRole('row').filter({hasText:'判断模型泛化能力应优先使用哪类数据？'});
  await imported.waitFor();assert.ok(await button(imported,'编辑').isDisabled());
  await button(bank,'＋ 新增题目').click();
  const form=bank.getByRole('dialog',{name:'配置题库题目'});
  await form.locator('select').first().selectOption({label:'判断题'});
  await form.getByLabel('知识点',{exact:true}).fill('课后复习');
  await form.getByLabel('题干',{exact:true}).fill('本题已由教师确认');
  await form.getByLabel('答案解析',{exact:true}).fill('由教师逐题确认');
  await form.getByLabel('开放学生自测').check();
  await form.getByLabel('启用题目（总开关）').check();
  await button(form,'保存到题库').click();
  await bank.getByRole('row').filter({hasText:'本题已由教师确认'}).waitFor();
  assert.ok(recovered.has(writes[6].key));
  assert.equal(writes[6].body.targets.length,2);
  const tablet=await classroom('T001','AI出题');
  const newRow=tablet.getByRole('row').filter({hasText:'本题已由教师确认'});
  await button(newRow,'停用').click();
  await button(newRow,'启用').waitFor();
  await reload(bank);
  await button(bank.getByRole('row').filter({hasText:'本题已由教师确认'}),'启用').waitFor();
  const qa=await classroom('T001','问答库');
  await button(qa,'＋ 新增问答').click();
  const entry=qa.getByRole('dialog',{name:'课程问答配置'});
  await entry.locator('input[data-dialog-initial-focus]').fill('教师确认过哪些题？');
  await entry.getByRole('textbox',{name:'标准答案，可直接编辑'}).fill('判断题');
  await button(entry,'保存问答').click();
  await qa.getByRole('row').filter({hasText:'教师确认过哪些题'}).waitFor();
  const open=(page,role,name)=>page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));
  await open(qa,'教师端','教材与资料');
  await button(qa,'＋ 上传资料').click();
  const docx=Buffer.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>讲义内容</w:t></w:r></w:p></w:body></w:document>')}));
  await qa.getByLabel('课程资料文件').setInputFiles({name:'讲义.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:docx});
  await button(qa,'保存并发布').click();
  await qa.getByRole('row').filter({hasText:'讲义.docx'}).waitFor();
  const published=writes.at(-1).body;
  assert.equal(published.content.text.trim(),'讲义内容');
  const download='/courses/'+published.targets[0].courseId+'/editions/'+published.id+'/1/'+published.content.fileId;
  assert.deepEqual((await backend.request('S001',download,{binary:true})).data,docx);
  assert.equal((await backend.request('S003',download,{binary:true})).status,404);
  const revise=async(expected,withdraw=[])=>{
   const targets=(await backend.request('T001','/me?workspace=upstream')).data.courses.map(({id,rosterVersion,bankVersion})=>({courseId:id,rosterVersion,bankVersion}));
   const response=await backend.request('T001','/courses/'+backend.courseId+'/editions',{body:{...published,targets,expected,withdraw}});
   assert.equal(response.status,200,JSON.stringify(response.data));
  };
  await revise(1);
  const copy='/courses/'+backend.otherCourseId+'/editions/'+published.id+'/2/'+published.content.fileId;
  assert.deepEqual((await backend.request('S003',copy,{binary:true})).data,docx);
  await revise(2,[backend.otherCourseId]);
  assert.equal((await backend.request('S003',copy,{binary:true})).status,404);
  await open(qa,'教师端','课程管理');
  await button(qa,'班级教学计划').first().click();
  const plan=qa.getByRole('dialog',{name:'班级教学计划'});
  await plan.getByLabel('计划开课').first().fill('2026-10-01');
  await button(plan,'保存教学计划').click();
  await plan.waitFor({state:'hidden'});
  await button(qa,'班级教学计划').first().click();
  assert.equal(await plan.getByLabel('计划开课').first().inputValue(),'2026-10-01');
  await button(plan,'取消').click();
  const office=await classroom('T001','课程管理');
  await button(office,'班级教学计划').first().click();
  const remotePlan=office.getByRole('dialog',{name:'班级教学计划'});
  assert.equal(await remotePlan.getByLabel('计划开课').first().inputValue(),'2026-10-01');
  await button(remotePlan,'取消').click();
  await open(qa,'教师端','教学干预');
  await button(qa,'＋ 发起干预').click();
  await qa.getByLabel('学习建议',{exact:true}).fill('复习本周讲义');
  await button(qa,'发布').click();
  await qa.getByText('复习本周讲义',{exact:true}).first().waitFor();
  await open(first,'学生端','我的学情');
  await first.getByText('我的学情',{exact:true}).first().waitFor();
  const advisee=await classroom('S001','我的学情');
  await button(advisee,'去处理').first().click();
  const detail=advisee.getByRole('dialog',{name:'教师定向学习建议'});
  await detail.locator('textarea').fill('本周学习反馈');
  await button(detail,'提交反馈').click();
  await advisee.getByText('学习反馈已提交',{exact:true}).first().waitFor();
  const status=(await backend.request('S001','/courses/'+backend.courseId+'/interventions')).data;
  assert.equal(status.items[0].feedback,'本周学习反馈');
  assert.equal(status.effect.received,1);
  assert.equal(status.effect.learned,0);
  await open(qa,'教师端','学情分析');
  await button(qa,'班级学习情况').click();
  const authorizedClass=qa.getByRole('row').filter({has:qa.getByText('人工智能一班',{exact:true})});
  await button(authorizedClass,'班级明细').click();
  await qa.locator('.tsa-class-metrics').waitFor();
  await open(qa,'教师端','会话工作区');
  await button(qa,'小组讨论').click();
  const dialog=qa.getByRole('dialog',{name:'创建小组讨论'});
  await dialog.locator('input[data-dialog-initial-focus]').fill('教师分组联测');
  await dialog.getByRole('checkbox',{name:/学生甲/}).check();
  await button(dialog,'创建讨论').click();
  await dialog.waitFor({state:'hidden'});
  const group=(await backend.request('T001','/conversations')).data.items.find(g=>g.title==='教师分组联测');
  assert.ok(group?.isGroup);
  const groupPath='/conversations/'+group.conversationId;
  assert.equal((await backend.request('S001',groupPath+'/messages',{body:{expectedRevision:1,text:'分组讨论消息'}})).status,200);
  await open(office,'教师端','分组管理');
  const groupCard=office.locator('.session-link-card').filter({hasText:'教师分组联测'});
  await groupCard.getByText('分组讨论消息',{exact:true}).waitFor();
  await button(groupCard,'进入会话').click();
  await button(office,'查看成员').click();
  await button(office,'编辑小组').click();
  const manage=office.getByRole('dialog',{name:'管理小组讨论'});
  await manage.getByRole('checkbox',{name:/学生乙/}).check();
  await manage.getByRole('checkbox',{name:/学生甲/}).uncheck();
  await button(manage,'保存修改').click();
  await manage.waitFor({state:'hidden'});
  assert.equal((await backend.request('S001',groupPath)).status,404);
  assert.equal((await backend.request('S002',groupPath)).data.messages[0].text,'分组讨论消息');
  await button(office,'查看成员').click();
  const memberDialog=office.getByRole('dialog',{name:'小组成员'});
  await memberDialog.getByText('学生乙',{exact:true}).waitFor();
  await memberDialog.locator('.teaching-member').filter({hasText:'学生乙'}).getByRole('button',{name:'设置分工'}).click();
  await memberDialog.getByLabel('角色分工').fill('整理资料');
  await button(memberDialog,'保存').click();
  await memberDialog.waitFor({state:'hidden'});
  assert.equal((await backend.request('S002',groupPath)).data.room.assignments.S002,'整理资料');
  await button(office,'查看成员').click();
  await memberDialog.getByText('整理资料',{exact:true}).waitFor();
  await button(memberDialog,'解散小组').click();
  await button(memberDialog,'确认解散').click();
  await memberDialog.waitFor({state:'hidden'});
  assert.equal((await backend.request('S002',groupPath)).status,404);
  const answer=await backend.request('S001','/courses/'+backend.courseId+'/questions',{body:{
   questionId:crypto.randomUUID(),question:'什么是泛化能力？',publishedOnly:true}});
  assert.equal(answer.status,200);
  const learner=await classroom('S001','AI学习工作台');
  const submitQuestion=async page=>{
   await button(page,'提交疑问给教师').click();
   const question=page.getByRole('dialog',{name:'提交课程疑问'});
   await question.locator('textarea').fill('提交经本人修改的课堂问题');
   await button(question,'确认提交').click();
   await button(page,'撤回').waitFor();
  };
  await submitQuestion(learner);
  const attempts=writes.filter(w=>w.path.endsWith('/qa-requests'));
  assert.equal(attempts.length,2);
  assert.equal(attempts[0].key,attempts[1].key);
  assert.equal(attempts[0].body.question,'提交经本人修改的课堂问题');
  assert.doesNotMatch(JSON.stringify(attempts),/泛化能力|模型对新数据/);
  const secondDevice=await classroom('S001','AI学习工作台');
  await button(secondDevice,'撤回').click();
  await submitQuestion(secondDevice);
  await open(office,'教师端','AI学习工作台');
  const queue=office.locator('.teach-request-panel');
  const tools=button(office,'教学工具');
  await queue.getByText('提交经本人修改的课堂问题',{exact:true}).waitFor({state:'attached'});
  if(await tools.isVisible())await tools.click();
  await queue.getByText('提交经本人修改的课堂问题',{exact:true}).waitFor();
  await button(queue,'标记已处理').click();
  await queue.getByText('暂无待处理疑问',{exact:true}).waitFor();
  await learner.reload();
  await learner.getByText('教师已处理',{exact:true}).waitFor();
  const replies=learner.getByRole('region',{name:'老师回复的疑问'});
  await replies.getByText('老师回复后会显示在这里。').waitFor({state:'attached'});
  const replyQuestion='提交经本人修改的课堂问题',replyText='跨设备教师答复原文。';
  const replyId='teacher-'+crypto.randomUUID();
  const publishReply=async(expected,enabled)=>{
   const c=(await backend.request('T001','/me?workspace=upstream')).data.courses.find(c=>c.id===backend.courseId);
   const response=await backend.request('T001','/courses/'+backend.courseId+'/editions',{body:{
    id:replyId,expected,remove:false,targets:[{courseId:c.id,rosterVersion:c.rosterVersion,bankVersion:c.bankVersion}],
    content:{kind:'faq',scope:'class',question:replyQuestion,answer:replyText,enabled,tags:[]}
   }});
   assert.equal(response.status,200,JSON.stringify(response.data));
   await learner.evaluate(()=>dispatchEvent(new Event('school-qa-requests')));
  };
  await publishReply(0,true);
  const replyButton=replies.getByRole('button',{name:new RegExp(replyQuestion)});
  await replyButton.waitFor({state:'attached'});
  const sourceToggle=learner.getByRole('button',{name:'学习来源',exact:true});
  if(!await replyButton.isVisible()&&await sourceToggle.isVisible())await sourceToggle.click();
  const priorWrites=writes.length;
  await replyButton.click();
  const replyDialog=learner.getByRole('dialog',{name:'老师回复的疑问'});
  await replyDialog.getByText(replyText,{exact:true}).waitFor();
  assert.equal(writes.length,priorWrites,'reading the published response is not a new question, model call or write');
  await publishReply(1,false);
  await replyDialog.waitFor({state:'hidden'});await replyButton.waitFor({state:'detached'});
  // Explicitly re-share the same original with both classes before using their shared quiz bank.
  await revise(3);
  await teacherDraftRecovery(t,backend,office,qa,open,classroom);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const p of devices)t.diagnostic((await p.locator('body').innerText()).slice(-800));
  t.diagnostic(JSON.stringify({errors,moduleFailures,writes:writes.map(w=>[w.path,w.receipt.kind])}));
  throw error;
 }finally{
  // Finish pending workspace refreshes before the fixture stops its HTTP server.
  try{await Promise.all(devices.map(page=>page.unrouteAll({behavior:'wait'})))}
  finally{await browser.close()}
 }
});

async function teacherDraftRecovery(t,backend,office,qa,open,classroom){
  const turn=crypto.randomUUID();
  const courseApi='/courses/'+backend.courseId;
  assert.equal((await backend.request('S001',courseApi+'/questions',{body:{
   questionId:turn,question:'什么是泛化能力？',publishedOnly:true}})).status,200);
  const draftQuestion='讲义内容是什么？';
  assert.equal((await backend.request('S001',courseApi+'/qa-requests',{body:{
   action:'submit',turnId:turn,question:draftQuestion}})).status,200);
  // The gateway fixtures below simulate a lost response after settlement.
  // Opening this request on another device must reuse the paid receipt.
  const model={id:17,provider:'OpenAI',name:'test-model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}};
  let generations=0,receipt;
  const gateway=async route=>{
   const b=route.request().postDataJSON();
   if(b.action==='platform-workspace-settings')return route.fulfill({json:{revision:1,models:[model],routing:{scenes:{},
    localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{[backend.courseId]:model.id}}}});
   if(b.action==='course-ai-status')return route.fulfill({json:{config:{modelId:model.id,model:model.name,revision:1,enabled:true,...model.pointRates}}});
   if(b.action==='course-ai-teaching-receipt'){
    if(receipt){assert.equal(b.digest,receipt.digest);assert.equal(b.id,receipt.id)}
    return route.fulfill({json:receipt?{state:'complete',result:receipt}:{state:'not-sent'}});
   }
   if(b.action==='course-ai-teaching'){
    generations++;
    const payload=JSON.parse(b.input);
    assert.match(payload.question,/讲义内容是什么/);
    assert.equal(payload.sources[0].material,'讲义.docx');
    assert.equal(payload.recentContext,undefined);
    const digest=createHash('sha256').update(JSON.stringify([b.action,b.modelId,b.revision,b.courseId,b.input])).digest('hex');
    receipt={id:b.id,digest,model:model.name,inputTokens:100,outputTokens:50,points:0.2,
     text:JSON.stringify({answer:'仅展示审核后的讲义答案',sources:[1]})};
    return route.abort();
   }
   return route.fallback();
  };
  const startDraft=async device=>{
   await device.route('**/api/skill-gateway',gateway);
   await open(device,'教师端','AI学习工作台');
   await device.reload();
   const source=device.locator('.teach-source-row').filter({hasText:'讲义.docx'}).getByRole('checkbox');
   await source.check();
   const q=device.locator('.teach-request-panel');
   await q.getByText(draftQuestion,{exact:true}).waitFor({state:'attached'});
   const visible=button(device,'教学工具');
   if(await visible.isVisible())await visible.click();
   await button(q,'在会话中拟答').click();
  };
  await Promise.all([
   office.waitForRequest(r=>r.url().endsWith('/api/skill-gateway')&&r.postDataJSON()?.action==='course-ai-teaching',{timeout:45000}),
   startDraft(office),
  ]);
  await startDraft(qa);
  await button(qa,'审核通过并启用答案').click();
  await qa.getByText(/标准答案已启用/).first().waitFor();
  assert.equal(generations,1);
  // Ordinary prep runs through the actual teacher-task registry, not the
  // empty local demo balance. Drop one model reply, then open on a new device.
  const {env}=backend,redis=await teachingTestWallet(t);
  const issuer=createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex');
  await redis(['SET','platform-models:v1:'+issuer,JSON.stringify({ids:[model.id]})]);
  await redis(['SET','course-ai:config:'+model.id,JSON.stringify({...model.pointRates,model:model.name,revision:1,enabled:true,managedIssuer:issuer,kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1'})]);
  await redis(['SET','wallet:units:T001',1000000]);
  let modelCalls=0,lose=true,dropResponse;const stagedReview='已完成核查，下一步补齐案例与预习任务。',stagedLesson='基于真实讲义的完整学生资料，包含案例和练习。'.repeat(8),transports=[],wireTurns=[];
  const originalResponseDropped=new Promise(resolve=>{dropResponse=resolve});
  const personalGateway=createSkillGateway({env,redis,fetcher:async(_url,options)=>{
   modelCalls++;
   const input=JSON.parse(JSON.parse(options.body).messages.at(-1).content);
   transports.push(input);
   const q=input.question,match=q.match(/本批(单选题|判断题)第 (\d+) 至 (\d+) 道（共 (\d+) 道）/);
   let result={answer:'仅本次备课原回执',sources:[1],quizzes:[{point:'讲义',question:'讲义说的是哪项概念？',options:['甲','乙'],correct:0,explanation:'原文支持甲。',source:1}]};
   if(q.includes('只做核查，不自动补齐'))result={answer:'仅核查完成',sources:[1],review:stagedReview,coverageComplete:false};
   else if(q.includes('根据上一条核查报告'))result={answer:'补齐完成',sources:[1],lesson:stagedLesson};
   else if(q.includes('生成学生自学讲解'))result={answer:'自学讲解完成',sources:[1],lesson:stagedLesson,review:'已核对自学讲解的来源。'};
   else if(match){const [,type,start,end]=match;result={answer:'题目已生成',sources:[1],quizzes:Array.from({length:Number(end)-Number(start)+1},(_,i)=>({type,point:'讲义知识点'+(Number(start)+i),question:'讲义'+type+'第'+(Number(start)+i)+'题？',options:type==='判断题'?['正确','错误']:['甲','乙'],correct:0,explanation:'原文支持参考答案。',source:1}))}}
   return Response.json({choices:[{message:{content:JSON.stringify(result)},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:50}});
  }});
  const app=createProductionServer({env,redis,gateway:personalGateway});app.listen(0,'127.0.0.1');await once(app,'listening');
  try{
  const paid=async route=>{
   const b=route.request().postDataJSON();
   if(!b.teacherTask)return route.fallback();
   if(b.action==='course-ai-teaching')wireTurns.push({id:b.id,input:JSON.parse(b.input)});
   assert.equal(b.courseId,backend.courseId);
   const reply=await fetch('http://127.0.0.1:'+app.address().port+'/api/skill-gateway',{method:'POST',headers:{authorization:backend.authorization('T001'),'content-type':'application/json'},body:JSON.stringify(b)});
   const data=await reply.json();assert.equal(reply.status,200,JSON.stringify(data));
   if(lose&&b.action==='course-ai-teaching'){lose=false;await route.abort();dropResponse();return}
   return route.fulfill({json:data});
  };
  // A different teacher device settled the earlier dropped FAQ request. Start
  // this distinct prep task in a freshly authenticated workspace, not that old FAQ tab.
  const prepDevice=await classroom('T001','AI学习工作台',async device=>{
   await device.route('**/api/skill-gateway',gateway);
   await device.route('**/api/skill-gateway',paid);
  });
  const material=prepDevice.locator('.teach-source-row').filter({hasText:'讲义.docx'}).getByRole('checkbox');
  await material.check();
  const tools=button(prepDevice,'教学工具');if(await tools.isVisible())await tools.click();
  await prepDevice.getByRole('button',{name:/^AI 备课/}).click();
  await prepDevice.getByText('会话模式 · 备课',{exact:true}).waitFor();
  await material.check();
  await prepDevice.getByRole('textbox',{name:'教学问题'}).fill('请根据讲义准备本节课。');
  assert.ok(await material.isChecked());assert.ok(await button(prepDevice,'发送').isEnabled());
  const isOriginal=r=>r.url().endsWith('/api/skill-gateway')&&r.postDataJSON()?.action==='course-ai-teaching'&&r.postDataJSON()?.teacherTask;
  await Promise.all([prepDevice.waitForEvent('requestfailed',{predicate:isOriginal}),button(prepDevice,'发送').click(),originalResponseDropped]);
  // Begin on a genuinely independent, empty browser context after the
  // original response was lost. Install both gateway routes before its
  // first navigation; none of the earlier QA page's local state is shared.
  const chargedBalance=await redis(['GET','wallet:units:T001']);
  assert.equal(await redis(['LLEN','skill:usage:T001']),1);
  const recovery=await classroom('T001','AI学习工作台',async page=>{
   await page.route('**/api/skill-gateway',gateway);
   await page.route('**/api/skill-gateway',paid);
  });
  assert.notEqual(recovery.context(),prepDevice.context());
  assert.notEqual(recovery.context(),office.context());
  assert.notEqual(recovery.context(),qa.context());
  await button(recovery,'核对教学任务').click();
  await recovery.getByRole('button',{name:/^备课 ·/}).click();
  await recovery.getByRole('status').filter({hasText:'仅本次备课原回执'}).waitFor();
  assert.equal(modelCalls,1);
  assert.equal(await redis(['LLEN','skill:usage:T001']),1);
  assert.equal(await redis(['GET','wallet:units:T001']),chargedBalance);
  // Continue teaching from the newly recovered device, not the original
  // tab whose response was deliberately lost.
  await recovery.locator('.teach-source-row').filter({hasText:'讲义.docx'}).getByRole('checkbox').check();
  const recoveryTools=button(recovery,'教学工具');
  if(await recoveryTools.isVisible())await recoveryTools.click();
  await recovery.getByRole('button',{name:/^AI 出题/}).click();
  await recovery.getByRole('textbox',{name:'教学问题'}).fill('根据课程讲义出一道单选题。');
  const generated=recovery.waitForResponse(r=>isOriginal(r.request()));
  await button(recovery,'生成题目').click();
  const generatedReply=await generated;
  assert.equal(generatedReply.status(),200,await generatedReply.text());
  await button(recovery,'审核题目').last().click();
  // Publishing a draft changes the bank revision. Material assets from the
  // old projection are retired until the newly authorized catalog arrives.
  // Select a source for the next task only after that real refresh.
  const materialCatalog=courseApi+'/editions?kind=material&catalog=1';
  const oldCatalog=await backend.request('T001',materialCatalog);
  assert.equal(oldCatalog.status,200);
  const before=recovery.waitForResponse(r=>r.url().includes('/editions')&&r.request().method()==='POST');
  const refreshedCatalog=recovery.waitForResponse(async r=>{
   const url=new URL(r.url());
   return r.ok()&&r.request().method()==='GET'&&url.pathname.endsWith(courseApi+'/editions')&&
    url.searchParams.get('kind')==='material'&&url.searchParams.get('catalog')==='1'&&
    (await r.json()).bankVersion>oldCatalog.data.bankVersion;
  });
  await button(recovery.getByRole('region',{name:'题目审校'}),'加入课程题库').click();
  const written=await before;assert.equal(written.status(),200,await written.text());
  const {id:quizId}=await written.json();
  const currentCatalog=await backend.request('T001',materialCatalog);
  assert.equal(currentCatalog.status,200);
  assert.equal((await (await refreshedCatalog).json()).bankVersion,currentCatalog.data.bankVersion);
  const draft=(await backend.request('T001',courseApi+'/editions?kind=quiz&catalog=1')).data.items.find(i=>i.id===quizId);
  assert.equal(draft.content.question.enabled,false);
  assert.equal(draft.content.question.question,'讲义说的是哪项概念？');
  assert.equal(modelCalls,2);assert.equal(await redis(['LLEN','skill:usage:T001']),2);
  // Three explicit upstream teaching stages use real school task receipts.
  const openPrep=async page=>{
   await page.locator('.teach-source-row').filter({hasText:'讲义.docx'}).getByRole('checkbox').check();
   const tools=button(page,'教学工具');if(await tools.isVisible())await tools.click();
   await page.getByRole('button',{name:/^AI 备课/}).click();
   return page.getByRole('region',{name:'AI 备课指令',exact:true});
  };
  const prep=await openPrep(recovery);
  const reviewButton=prep.getByRole('button',{name:/只做核查，不自动补齐/}),supplementButton=prep.getByRole('button',{name:/根据上一条核查报告/});
  assert.equal(await supplementButton.isDisabled(),true);
  const stageSend=async(page,stage,buttonToClick)=>{
   await buttonToClick.click();
   const response=page.waitForResponse(r=>isOriginal(r.request())&&JSON.parse(r.request().postDataJSON().input).prepStage===stage);
   await button(page,'发送').click();
   const completed=await response;assert.equal(completed.status(),200,await completed.text());
   await page.getByText('教学内容已生成，可通过原任务核对用量与结果。',{exact:true}).waitFor();
   return completed.json();
  };
  const reviewReceipt=await stageSend(recovery,'review',reviewButton);
  assert.equal(JSON.parse(reviewReceipt.text).lesson,undefined);
  await supplementButton.waitFor();await recovery.waitForFunction(()=>!document.querySelector('.teach-question-prompt-options button:nth-child(2)')?.disabled);
  const supplementReceipt=await stageSend(recovery,'supplement',supplementButton);
  assert.equal(JSON.parse(supplementReceipt.text).lesson,stagedLesson);
  const guideDevice=await classroom('T001','AI学习工作台',async page=>{
   await page.route('**/api/skill-gateway',gateway);await page.route('**/api/skill-gateway',paid);
  });
  const guidePrep=await openPrep(guideDevice),guideButton=guidePrep.getByRole('button',{name:/生成学生自学讲解/});
  await guideDevice.waitForFunction(()=>!document.querySelector('.teach-question-prompt-options button:nth-child(3)')?.disabled);
  const guideReceipt=await stageSend(guideDevice,'guide',guideButton);
  assert.equal(JSON.parse(guideReceipt.text).lesson,stagedLesson);
  assert.deepEqual(wireTurns.slice(2,5).map(x=>x.input.prepStage),['review','supplement','guide']);
  assert.equal(wireTurns[3].input.prepRef.digest,reviewReceipt.digest);
  assert.equal(wireTurns[4].input.prepRef.digest,supplementReceipt.digest);
  assert.ok(wireTurns.slice(2,5).every(x=>x.input.previousReview===undefined&&x.input.currentLessonDraft===undefined&&x.input.recentContext===undefined));
  assert.equal(transports[3].previousReview,stagedReview);assert.equal(transports[4].currentLessonDraft,stagedLesson);
  assert.equal(modelCalls,5);assert.equal(await redis(['LLEN','skill:usage:T001']),5);
  // Exercise the maximum 20-question UI request using separate, unique,
  // authorized gateway executions and original per-call reconciliation.
  const openBuilder=async page=>{
   const tools=button(page,'教学工具');if(await tools.isVisible())await tools.click();
   await page.getByRole('button',{name:/^AI 出题/}).click();
   return page.getByRole('region',{name:'题型与出题范围'});
  };
  const builder=await openBuilder(guideDevice);
  const types=builder.getByRole('group',{name:'选择题型'});
  await button(builder,'清空').click();await button(types,'单选题').click();await button(types,'判断题').click();
  const perType=builder.getByLabel('每种题型');await perType.selectOption('10');
  const progress=guideDevice.getByRole('status',{name:'题目生成进度'});
  // Force a real campus refresh while the next chunk is reading the model
  // status. Assignments get a fresh Store object; the authorized course,
  // source versions and model publication are unchanged.
  let unchangedRefresh=0;
  await guideDevice.route('**/api/skill-gateway',async route=>{
   if(!unchangedRefresh&&route.request().postDataJSON()?.action==='course-ai-status'){
    unchangedRefresh++;
    // Observe successful real reads, not only the finally/authority event
    // (that event also fires on a failed read).
    const freshMe=guideDevice.waitForResponse(r=>r.ok()&&new URL(r.url()).pathname.endsWith('/api/teaching/v1/me'));
    const freshWorks=guideDevice.waitForResponse(r=>r.ok()&&new URL(r.url()).pathname.endsWith('/courses/'+backend.otherCourseId+'/works'));
    await Promise.all([freshMe,freshWorks,guideDevice.evaluate(()=>new Promise(resolve=>{
     window.addEventListener('school-authority-checked',()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)),{once:true});
     window.dispatchEvent(new Event('online'));
    }))]);
   }
   await route.fallback();
  });
  await button(guideDevice,'生成题目').click();
  await progress.getByText('完成 2 / 2 种题型',{exact:true}).waitFor({timeout:90000});
  assert.equal(unchangedRefresh,1);
  const batch=wireTurns.slice(5),ranges=batch.map(x=>x.input.question.match(/本批(单选题|判断题)第 (\d+) 至 (\d+) 道/));
  assert.equal(batch.length,8);assert.equal(new Set(batch.map(x=>x.id)).size,8);
  assert.equal(ranges.reduce((n,m)=>n+Number(m[3])-Number(m[2])+1,0),20);
  assert.ok(ranges.every(m=>Number(m[3])-Number(m[2])+1<=10));
  assert.equal(modelCalls,13);assert.equal(await redis(['LLEN','skill:usage:T001']),13);
  // Lost last delivery must stop remaining batch steps. Only its original
  // task can later be recovered, without an extra wallet debit.
  const nextBuilder=await openBuilder(guideDevice),nextTypes=nextBuilder.getByRole('group',{name:'选择题型'});
  await button(nextBuilder,'清空').click();await button(nextTypes,'单选题').click();await button(nextTypes,'判断题').click();
  await nextBuilder.getByLabel('每种题型').selectOption('4');
  lose=true;await button(guideDevice,'生成题目').click();
  await progress.getByText('本批生成已结束',{exact:true}).waitFor();
  assert.equal(modelCalls,14);assert.equal(wireTurns.length,14);
  const balance=await redis(['GET','wallet:units:T001']);
  await button(guideDevice,'核对教学任务').click();
  await guideDevice.getByRole('button',{name:/^出题 ·/}).first().click();
  await guideDevice.getByRole('status').filter({hasText:'题目已生成'}).waitFor();
  assert.equal(modelCalls,14);assert.equal(await redis(['LLEN','skill:usage:T001']),14);
  assert.equal(await redis(['GET','wallet:units:T001']),balance);
  }finally{app.close();await app.teachingClosed;await personalGateway.close()}
  assert.equal((await backend.request('S001',courseApi+'/questions',{body:{
   questionId:crypto.randomUUID(),question:draftQuestion,publishedOnly:true}})).status,200);
  assert.equal((await backend.request('S001',courseApi+'/learning?section=questions')).data.questions[0].answer,'仅展示审核后的讲义答案');
}
