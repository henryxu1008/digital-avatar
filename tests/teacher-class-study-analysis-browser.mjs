import {switchWorkspacePage} from './workspace-navigation.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4267';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4267','--strictPort'],{stdio:'ignore'});
let browser;
try{
 let ready=false;for(let i=0;i<80;i++){try{if((await fetch(origin)).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,250))}
 assert.ok(ready,'isolated test server ready');
 const s=legacySeedStore(),c=s.courses.find(c=>c.id===1),q=s.quizQuestions.find(q=>q.id==='seed-q1');
 // The app intentionally removes retired built-in demo users on load. Use
 // new isolated fixture IDs so this test exercises an actual multi-student roster.
 const idMap={S002:'S102',S003:'S101',T002:'T102'},rename=id=>idMap[id]||id;
 s.users=s.users.map(u=>({...u,id:rename(u.id)}));s.personal=Object.fromEntries(Object.entries(s.personal).map(([id,p])=>[rename(id),{...p,demoArtifactsSeeded:true}]));
 s.classes=s.classes.map(cls=>({...cls,teacherId:rename(cls.teacherId),studentIds:cls.studentIds.map(rename)}));
 s.works=s.works.map(w=>({...w,studentId:rename(w.studentId)}));
 const now=new Date(),ago=n=>new Date(now.getTime()-n*86400000).toISOString();
 s.quizQuestions.push({...q,id:'other-question',question:'同一知识点第二题'});
 const a=(id,studentId,questionId,selected,time,extra={})=>({id,studentId,courseId:1,questionId,version:1,point:q.point,material:q.material,question:'PRIVATE_QUESTION',options:q.options,selected,correct:q.correct,explanation:'PRIVATE_ANSWER',createdAt:time,...extra});
 s.quizAttempts=[a('1','S001',q.id,0,ago(0)),a('2','S001','other-question',1,ago(0)),a('3','S101',q.id,1,ago(10)),a('4','S102',q.id,0,ago(0),{courseId:2}),a('5','S001','private-studio-topic',1,ago(0),{point:'PRIVATE_STUDENT_FOCUS'})];
 s.works=s.works.map(w=>w.id===1?{...w,status:'待批阅',answer:'合成测试作答',submittedAt:ago(0)}:w);
 s.classes[0].studentIds.push('S001'); // legacy duplicate roster: active class count and actual recipients stay the same
 s.classes.push({id:'C04',name:'另一授权实验班',orgId:'O01',teacherId:'T001',studentIds:['S101']});
 s.courses.push({...c,id:9,classId:'C04',courseGroupId:'fixture-course-9',name:'另一授权课程'});
 const model=s.models[0];Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 s.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],modelRequests=[],outside=[];
 let mockStatus=false,statusRequests=0,holdStatus,releaseStatus,heldStatusArrived;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin&&url.protocol!=='data:'&&url.protocol!=='blob:'){outside.push(url.origin);return route.abort()}
  if(request.method()==='POST'&&url.pathname==='/api/skill-gateway'){
   const action=request.postDataJSON()?.action;
   if(action==='course-ai-teaching'){modelRequests.push(action);return route.abort()}
   if(mockStatus&&action==='course-ai-status'){statusRequests++;if(holdStatus){heldStatusArrived?.();await holdStatus}return route.fulfill({json:{config:{modelId:model.id,model:model.name,revision:1,enabled:true,inputRate:'1',outputRate:'2'}}})}
  }
  if(request.method()==='POST'&&/(model|completion|teaching-ai|responses)/i.test(url.pathname)){modelRequests.push(url.pathname);return route.abort()}
  return route.continue();
 });
 const studyRoute=origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('学情分析');
 await page.goto(origin);await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},s);
 await page.goto(studyRoute);await page.reload();
 const classTab=page.getByRole('button',{name:'班级学情',exact:true});
 await page.getByRole('heading',{name:'班级学情概览'}).waitFor();
 assert.equal(await classTab.getAttribute('aria-pressed'),'true');
 assert.equal(await page.getByLabel('授课班级',{exact:true}).inputValue(),'C01');
 assert.equal(await page.getByLabel('班级课程').inputValue(),'1');
 assert.deepEqual(await page.getByLabel('授课班级',{exact:true}).locator('option').evaluateAll(es=>es.map(x=>x.value)),['C01','C04']);
 await page.getByText('2/3 份已提交，分母为已分配记录',{exact:true}).waitFor();
 await page.getByText('1/4 道最近作答 · 2/2 人参加',{exact:true}).waitFor();
 await page.getByText('1/2 人有时间可核的学习或提交记录',{exact:true}).waitFor();
 await page.getByText('2 人参加自测，0 人暂无自测记录。',{exact:false}).waitFor();
 assert.equal(await page.getByText('PRIVATE_STUDENT_FOCUS',{exact:false}).count(),0);
 await page.getByRole('button',{name:'近 14 天',exact:true}).click();
 await page.getByText('2/2 人有时间可核的学习或提交记录',{exact:true}).waitFor();
 const screenshot=async name=>{if(process.env.CLASS_STUDY_SCREENSHOTS)await page.screenshot({path:process.env.CLASS_STUDY_SCREENSHOTS+'/'+name+'.png',fullPage:true})};
 await screenshot('desktop-1440');
 await page.getByRole('button',{name:'English',exact:true}).click();
 await page.getByRole('heading',{name:'Class learning overview',exact:true}).waitFor();
 await page.getByText('Enrolled students',{exact:true}).waitFor();
 await page.getByRole('button',{name:'中文',exact:true}).click();
 await page.getByRole('heading',{name:'班级学情概览'}).waitFor();
 // Class+course selection cannot cross the teacher's class boundary.
 await page.getByLabel('授课班级',{exact:true}).selectOption('C04');
 assert.equal(await page.getByLabel('班级课程').inputValue(),'9');
 await page.getByText('当前课程暂无可分析的学习记录',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/打开 AI 学情分析/}).isDisabled(),true);
 await page.getByLabel('授课班级',{exact:true}).selectOption('C01');
 assert.equal(await page.getByLabel('班级课程').inputValue(),'1');
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'近 30 天',exact:true}).click();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),'class page should not require horizontal scrolling at 390px');
 await screenshot('mobile-390');
 // Drill down into the existing detail, not another student-analysis feature.
 await page.getByRole('button',{name:'查看 学生甲 的学生学情'}).click();
 const detail=page.getByRole('dialog',{name:'学生学情详情'});await detail.waitFor();
 await detail.getByRole('heading',{name:/学生甲/}).waitFor();
 await detail.getByRole('button',{name:'关闭学情详情'}).click();
 await detail.waitFor({state:'hidden'});
 await classTab.click();
 await page.getByRole('button',{name:'学生学情',exact:true}).click();
 await page.getByRole('heading',{name:'学习数据概览'}).waitFor();assert.equal(await detail.count(),0);
 await classTab.click();
 await page.setViewportSize({width:1440,height:900});
 await page.getByRole('button',{name:/发起全班教学干预/}).click();
 const intervention=page.getByRole('dialog',{name:'发起教学干预'});await intervention.waitFor();
 assert.equal(await intervention.getByLabel('授课班级').inputValue(),'1');
 assert.equal(await intervention.getByLabel('学生',{exact:true}).inputValue(),'全部');
 await intervention.getByText('接收范围 · 2 位学生',{exact:true}).waitFor();
 await intervention.getByRole('button',{name:'取消',exact:true}).click();
 await intervention.waitFor({state:'hidden'});
 await page.getByRole('button',{name:/返回学情分析/}).click();
 await page.getByRole('heading',{name:'班级学情概览'}).waitFor();
 await page.getByRole('button',{name:'近 14 天',exact:true}).click();
 await page.getByRole('button',{name:/打开 AI 学情分析/}).click();
 const teaching=page.locator('.teach-workspace');await teaching.getByRole('heading',{name:'教学工作台'}).waitFor();
 const prefill=teaching.getByLabel('教学问题');
 await page.waitForFunction(()=>document.querySelector('.teach-workspace textarea[aria-label="教学问题"]')?.value.includes('匿名课程学情数据：'));
 const prompt=await prefill.inputValue();
 assert.ok(prompt.includes('匿名课程学情数据'));
 const report=JSON.parse(prompt.split('匿名课程学情数据：')[1]);
 assert.equal(report.activity.days,14);assert.equal(report.activity.activeStudents,2);
 assert.equal(report.studentCount,2);assert.equal(report.history.quiz.answered,4);
 for(const canary of ['PRIVATE_QUESTION','PRIVATE_ANSWER','PRIVATE_STUDENT_FOCUS','学生甲','S001','C01',c.name])assert.ok(!prompt.includes(canary),canary);
 // The persisted automatic draft is stale after a roster change, even on reload.
 await page.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.classes=s.classes.map(c=>c.id==='C01'?{...c,studentIds:c.studentIds.filter(id=>id!=='S101')}:c);localStorage.setItem(key,JSON.stringify(s))});
 await page.reload();await prefill.waitFor();
 assert.equal(await prefill.inputValue(),prompt);
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await page.getByText('匿名学情汇总已过期或范围已变化，未发送。请重新生成并核对当前数据。',{exact:true}).waitFor();
 assert.equal(statusRequests,0);assert.equal(modelRequests.length,0);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'重新生成匿名摘要',exact:true}).click();
 const refreshed=await prefill.inputValue(),freshData=JSON.parse(refreshed.split('匿名课程学情数据：')[1]);
 assert.equal(freshData.studentCount,1);assert.equal(freshData.activity.days,14);
 await prefill.fill(refreshed+' PRIVATE_EDITED_TEXT');
 await page.getByRole('button',{name:'发送',exact:true}).click();
 await page.getByText('匿名学情汇总已过期或范围已变化，未发送。请重新生成并核对当前数据。',{exact:true}).waitFor();
 // Old automatic drafts must not even restore their legacy private topic text.
 await page.evaluate(()=>sessionStorage.setItem('teacher-workspace:T001:1',JSON.stringify({mode:'学情分析',question:'请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。\n\n匿名课程学情数据：{"point":"PRIVATE_OLD_FOCUS"}',sources:[]})));
 await page.reload();await prefill.waitFor();
 assert.equal(await prefill.inputValue(),'');assert.equal(await page.getByText('PRIVATE_OLD_FOCUS').count(),0);
 await page.getByRole('button',{name:'重新生成匿名摘要',exact:true}).click();
 const currentPrompt=await prefill.inputValue();assert.ok(currentPrompt.includes('匿名课程学情数据：'));
 // Directly exercise the actual client at its async config read/handoff seam
 // with synthetic status metadata only. The second guard denies the send.
 mockStatus=true;
 const handoff=await page.evaluate(async({model,prompt})=>{const {requestTeachingAI}=await import('/src/teaching-ai-client.ts');const store=JSON.parse(localStorage.getItem('digital-avatar-demo-v2')),teacher=store.users.find(u=>u.id==='T001');let checks=0;
  const request={id:crypto.randomUUID(),userId:teacher.id,courseId:1,modelId:model.id,modelFingerprint:JSON.stringify(model),mode:'学情分析',studyInsightKind:'summary',question:prompt,prompt,hits:[]};
  try{await requestTeachingAI(store,teacher,model,request,[{role:'user',content:prompt}],new AbortController().signal,null,()=>{if(++checks===2)throw Error('fixture-scope-changed')});return {checks,unexpected:true}}catch(e){return {checks,error:e.message}}},{model,prompt:currentPrompt});
 mockStatus=false;assert.deepEqual(handoff,{checks:2,error:'fixture-scope-changed'});assert.equal(statusRequests,1);
 // A confirmed automatic summary is not yet sent while capability metadata
 // is being read. Leaving its workspace must stop that unsent handoff.
 mockStatus=true;holdStatus=new Promise(resolve=>releaseStatus=resolve);
 const arrived=new Promise(resolve=>heldStatusArrived=resolve);
 page.once('dialog',d=>d.accept());await teaching.getByRole('button',{name:'发送',exact:true}).click();
 await Promise.race([arrived,new Promise((_,reject)=>setTimeout(()=>reject(Error('fixture model status not requested')),5000))]);
 await switchWorkspacePage(page,origin,'教师端','学情分析');await page.getByRole('heading',{name:'班级学情概览'}).waitFor();await teaching.waitFor({state:'detached'});
 const delivered=page.waitForResponse(r=>r.url()===origin+'/api/skill-gateway'&&r.request().postDataJSON()?.action==='course-ai-status');
 releaseStatus();await delivered;mockStatus=false;holdStatus=undefined;
 await page.getByRole('button',{name:/打开 AI 学情分析/}).click();await teaching.getByRole('heading',{name:'教学工作台'}).waitFor();
 assert.equal(statusRequests,2);assert.equal(modelRequests.length,0,'leaving before the automatic handoff must not send');
 // Synthetic previously settled readback, with matching original usage; no provider generation.
 await page.evaluate(prompt=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key)),time=Date.now(),result={answer:'离线合成学情建议（非真实模型）',lesson:'不可转教案',quizzes:[],citations:[]},modelUsage={model:'test-model',points:0.2,inputTokens:100,outputTokens:50};s.personal.T001.courseChats=[{courseId:1,mode:'学情分析',sources:[],sourceVersions:{},q:prompt,a:result.answer,time,teachingResult:result,modelUsage}];s.teachingUsage=[{id:'fixture-studied',userId:'T001',courseId:1,modelId:1,...modelUsage,time:new Date(time).toISOString()}];localStorage.setItem(key,JSON.stringify(s))},currentPrompt);
 await page.reload();await teaching.getByText('离线合成学情建议（非真实模型）',{exact:true}).waitFor();assert.equal(await teaching.getByRole('button',{name:'编辑教案草稿'}).count(),0);
 assert.equal(modelRequests.length,0,'prefill must not request any model');
 assert.equal(outside.length,0,'no external calls');
 const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.equal((after.studyInterventions||[]).length,0,'no test intervention published');
 assert.deepEqual(errors,[]);
 console.log('Class study scope/denominators, 1440 & 390, student drilldown, full-class draft, anonymous AI prefill/revocation/legacy/handoff and settled readback passed');
}finally{await browser?.close();server.kill()}
