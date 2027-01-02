import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {seedStore,STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {readPersistedStore} from './persisted-store.mjs';

const {origin,close}=await startDemoServer('teacher-teaching-workspace');
let browser;
try{
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 const store=seedStore(),model=store.models[0],generations=[],receipts=new Map(),lookups=[];
 Object.assign(model,{enabled:true,name:'test-quiz',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
 let releaseFirst;const holdFirst=new Promise(resolve=>{releaseFirst=resolve});
 page.on('dialog',d=>d.accept());
 // Deterministic provider boundary fixture only; the actual workspace,
 // retrieval, model adapter, result parsing and local teaching ledger run.
 // No route outside this isolated origin is allowed.
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/api/skill-gateway'&&request.method()==='POST'){
   const b=request.postDataJSON();
   if(b.action==='course-ai-status')return route.fulfill({json:{config:{modelId:model.id,model:model.name,revision:1,enabled:true,inputRate:'1',outputRate:'2'}}});
   if(b.action==='course-ai-teaching-receipt'){
    lookups.push(b.id);const result=receipts.get(b.id);
    if(result)assert.equal(b.digest,result.digest);
    return route.fulfill({json:result?{state:'complete',result}:{state:'unknown'}});
   }
   if(b.action!=='course-ai-teaching')throw Error('Unexpected fixture gateway action '+b.action);
   const payload=JSON.parse(b.input),question=payload.question;
   const [,type,start,end]=question.match(/本批(单选题|判断题)第 (\d+) 至 (\d+) 道/)||[];
   assert.ok(type&&start&&end,'typed batch is sent through the normal teaching gateway');
   assert.equal(payload.mode,'出题');assert.ok(payload.sources.length);
   const number=Number(end)-Number(start)+1;
   assert.ok(number<=3&&number>=1);
   generations.push({id:b.id,type,start:Number(start),end:Number(end),question});
   if(generations.length===1)await holdFirst
   const quizzes=Array.from({length:number},(_,i)=>({type,point:'资料要点',question:type+'验收题'+(Number(start)+i),options:type==='判断题'?['正确','错误']:['甲','乙','丙','丁'],correct:0,explanation:'资料支持本题答案。',source:1}));
   const result={model:model.name,inputTokens:100,outputTokens:50,points:0.2,text:JSON.stringify({answer:'本次生成 '+type+' '+start+'–'+end,sources:[1],quizzes}),
    digest:createHash('sha256').update(JSON.stringify([b.action,b.modelId,b.revision,b.courseId,b.input])).digest('hex')};
   receipts.set(b.id,result);
   if(generations.length===5)return route.abort();
   return route.fulfill({json:result});
  }
  if(url.pathname.startsWith('/api/')||request.method()!=='GET')return route.abort();
  return route.continue();
 });
 await page.addInitScript(key=>sessionStorage.setItem(key,'T001'),SESSION_KEY);
 const wb=page.locator('.teach-workspace');
 await openDemoPage(page,route('教师端','AI学习工作台'),wb.getByRole('heading',{name:'教学工作台'}),{key:STORE_KEY,store});
 const course=wb.getByLabel('教学工作台课程');
 const openTools=async()=>{if(await wb.locator('.teach-tools-toggle').getAttribute('aria-expanded')!=='true')await wb.locator('.teach-tools-toggle').click()};
 await page.setViewportSize({width:1920,height:1080});
 const workspaceBox=await wb.boundingBox(),chatBox=await wb.locator('.teach-chat').boundingBox();
 assert.ok(workspaceBox&&workspaceBox.y>=20);assert.ok(chatBox&&chatBox.height>=700);
 assert.equal(await page.getByText('个人备课检索',{exact:true}).count(),0);
 if(process.env.TEACH_WORKSPACE_SCREENSHOT)await page.screenshot({path:process.env.TEACH_WORKSPACE_SCREENSHOT,fullPage:true});
 await page.setViewportSize({width:1280,height:720});
 await page.getByRole('navigation',{name:'教师端导航'}).getByRole('button',{name:'教学工作台'}).waitFor();
 await course.selectOption('3');await wb.getByText('未上传原文').first().waitFor();
 assert.equal(await wb.locator('.teach-source-row input:enabled').count(),0);
 await openTools();const tools=wb.getByRole('region',{name:'教学工具'});
 assert.equal(await tools.getByRole('button',{name:/^AI 备课/}).isDisabled(),true);
 assert.equal(await tools.getByRole('button',{name:/^AI 出题/}).isDisabled(),true);
 await wb.getByLabel('收起教学工具').click();
 await course.selectOption('1');
 const checks=wb.locator('.teach-source-row input');assert.ok(await checks.count());
 await wb.getByRole('button',{name:'清空选择'}).click();assert.equal(await checks.first().isChecked(),false);
 await wb.getByRole('button',{name:'全选'}).click();assert.equal(await checks.first().isChecked(),true);
 await wb.locator('.teach-source-row button').first().click();
 const preview=page.getByRole('dialog',{name:'课程资料预览'});await preview.waitFor();
 await preview.getByRole('button',{name:'引用本页提问'}).click();
 assert.ok(await wb.getByLabel('教学问题').inputValue());
 await openTools();
 assert.equal(await tools.getByRole('button',{name:/^AI 备课/}).isEnabled(),true);
 assert.equal(await tools.getByRole('button',{name:/^AI 出题/}).isEnabled(),true);
 assert.equal(await tools.getByRole('button',{name:'当前没有待处理的学生疑问'}).isDisabled(),true);
 assert.equal(await tools.getByRole('button',{name:'当前没有待批阅作业'}).isDisabled(),true);
 const insightTool=tools.getByRole('button',{name:/^(暂无课程学习记录可分析|AI 学情分析)/});
 assert.equal(await insightTool.isEnabled(),true);
 await tools.getByRole('button',{name:/^AI 备课/}).click();
 const examples=wb.getByRole('region',{name:'AI 备课示例'});await examples.waitFor();
 const review=examples.getByRole('button',{name:/检查已选资料/}),supplement=examples.getByRole('button',{name:/根据上一条核查报告/});
 assert.equal(await review.isEnabled(),true);
 assert.match(await review.textContent(),/只做核查，不自动补齐/);
 assert.equal(await supplement.isDisabled(),true);
 assert.match(await supplement.getAttribute('title'),/先完成第一条资料核查/);
 const selfStudyGuide=examples.getByRole('button',{name:/生成学生自学讲解/});
 assert.equal(await selfStudyGuide.isDisabled(),true);
 assert.match(await selfStudyGuide.getAttribute('title'),/先生成一份教学文档/);
 await wb.getByLabel('教学问题').fill('请根据本章资料生成学生自学讲解');
 assert.match(await wb.getByLabel('教学问题').inputValue(),/生成学生自学讲解/);
 await examples.locator('.teach-question-prompt-toggle').click();
 await wb.getByLabel('教学问题').fill('');
 await openTools();await tools.getByRole('button',{name:/^AI 出题/}).click();
 const quizPrompts=wb.locator('.teach-question-prompt-picker[aria-label="题型与出题范围"]');await quizPrompts.waitFor();
 const typeButtons=quizPrompts.getByRole('group',{name:'选择题型'});
 const count=quizPrompts.getByLabel('每种题型');
 const generate=wb.getByRole('button',{name:'生成题目',exact:true});
 await count.selectOption('20');
 await typeButtons.getByRole('button',{name:'判断题',exact:true}).click();
 assert.equal(await count.inputValue(),'10');
 assert.match(await quizPrompts.locator('.teach-quiz-builder-total').textContent(),/20/);
 await quizPrompts.getByRole('button',{name:'全选',exact:true}).click();
 assert.equal(await count.inputValue(),'1');
 assert.ok(await typeButtons.locator('[aria-pressed=true]').count()>2);
 await quizPrompts.getByRole('button',{name:'清空',exact:true}).click();
 assert.equal(await generate.isDisabled(),true);
 await typeButtons.getByRole('button',{name:'单选题',exact:true}).click();
 await typeButtons.getByRole('button',{name:'判断题',exact:true}).click();
 await count.selectOption('4');
 await quizPrompts.getByLabel('难度').selectOption('挑战');
 await quizPrompts.getByLabel('出题范围').selectOption('教材重点');
 await quizPrompts.getByLabel('收起题型设置').click();
 assert.equal(await quizPrompts.getByLabel('展开题型设置').getAttribute('aria-expanded'),'false');
 await quizPrompts.getByLabel('展开题型设置').click();
 assert.equal(await count.inputValue(),'4');
 await Promise.all([page.waitForRequest(r=>r.url().endsWith('/api/skill-gateway')&&r.postDataJSON()?.action==='course-ai-teaching',{timeout:45000}),generate.click()]);
 assert.equal(await course.isDisabled(),true);
 assert.equal(await typeButtons.getByRole('button',{name:'判断题',exact:true}).isDisabled(),true);
 assert.equal(await wb.getByLabel('教学问题').isDisabled(),true);
 assert.equal(await wb.getByRole('button',{name:/^(分题型生成中…|生成中…)$/}).isDisabled(),true);
 releaseFirst();
 const progress=wb.getByRole('status',{name:'题目生成进度'});
 try{await progress.getByText('完成 2 / 2 种题型',{exact:true}).waitFor({timeout:30000})}catch(e){console.error(JSON.stringify(generations.map(({type,start,end})=>[type,start,end])),await wb.locator('.teach-feedback').allTextContents(),await progress.allTextContents());throw e}
 assert.deepEqual(generations.map(({type,start,end})=>[type,start,end]),[['单选题',1,3],['单选题',4,4],['判断题',1,3],['判断题',4,4]]);
 assert.equal(new Set(generations.map(x=>x.id)).size,4);
 assert.equal(new Set(generations.map(x=>x.question)).size,4);
 assert.ok(generations.every(x=>x.question.includes('难度：挑战')&&x.question.includes('优先考查已选教材')));
 const saved=await readPersistedStore(page);
 assert.equal(saved.teachingUsage.length,4);
 assert.equal(saved.personal.T001.courseChats.filter(m=>m.mode==='考前冲刺').flatMap(m=>m.teachingResult?.quizzes||[]).length,8);
 // A lost/unknown reply stops the remaining paid-intent batch rather than
 // silently issuing the next type or replaying the missing request.
 await openTools();await tools.getByRole('button',{name:/^AI 出题/}).click();
 await typeButtons.getByRole('button',{name:'判断题',exact:true}).click();await generate.click();
 await progress.getByText('本批生成已结束',{exact:true}).waitFor();
 assert.equal(generations.length,5);assert.match(await progress.textContent(),/未完整返回.*单选题.*判断题/);
 assert.equal((await readPersistedStore(page)).teachingUsage.length,4);
 // The missing response has a settled fixture receipt. Explicit retry
 // must recover its exact original request before sending only the other type.
 await progress.getByRole('button',{name:'重试未完成题型',exact:true}).click();
 await progress.getByText('完成 2 / 2 种题型',{exact:true}).waitFor();
 assert.equal(generations.length,6);assert.equal(generations[4].type,'单选题');assert.equal(generations[5].type,'判断题');
 assert.deepEqual(lookups,[generations[4].id]);assert.equal(new Set(generations.map(x=>x.id)).size,6);
 const recovered=await readPersistedStore(page);
 assert.equal(recovered.teachingUsage.length,6);assert.equal(recovered.personal.T001.courseChats.filter(m=>m.mode==='考前冲刺').flatMap(m=>m.teachingResult?.quizzes||[]).length,10);
 await wb.getByRole('button',{name:'自由模式',exact:true}).click();
 const freeChat=wb.locator('.teach-free-chat');
 await freeChat.getByRole('button',{name:'Studio 创作',exact:true}).click();
 const freeStudio=freeChat.getByRole('region',{name:'自由模式 Studio 创作'});await freeStudio.waitFor();
 assert.equal(await freeChat.locator('.chat-new-workspace').count(),1,'teacher free chat remains available while Studio is open');
 assert.equal(await freeStudio.getByRole('heading',{name:'个人成果'}).count(),1,'teacher free Studio creates personal results independent of the course');
 assert.ok(await freeStudio.locator('.wb-studio-actions .studio').count()>=5,'Studio exposes the available creation types');
 await freeStudio.getByRole('button',{name:/^自测题/}).click();
 const freeStudioDialog=page.getByRole('dialog',{name:'生成学习资源'});
 await freeStudioDialog.getByLabel('个人主题或学习内容').fill('大学生如何规划一周的学习时间');
 assert.equal(await freeStudioDialog.getByRole('button',{name:'生成',exact:true}).isEnabled(),true,'teacher free Studio can generate without course materials');
 await freeStudioDialog.getByRole('button',{name:'关闭生成'}).click();
 await freeStudio.locator('.teach-free-studio-close').click();
 await wb.getByRole('button',{name:'教学模式',exact:true}).click();await openTools();
 await tools.getByRole('button',{name:/^记忆闪卡/}).click();
 const studioDialog=wb.getByRole('dialog',{name:'生成学习资源'});await studioDialog.waitFor();
 assert.equal(await studioDialog.getByText('成果归属',{exact:true}).count(),1);
 assert.match(await studioDialog.innerText(),/第一章 人工智能概述\.pdf/,'teacher Studio modal lists selected course materials like student Studio');
 assert.equal(await studioDialog.locator('#teacher-studio-card-count').inputValue(),'6');
 await studioDialog.getByRole('button',{name:'增加闪卡数量'}).click();
 assert.equal(await studioDialog.locator('#teacher-studio-card-count').inputValue(),'7');
 await studioDialog.getByRole('button',{name:'关闭生成'}).click();
 assert.deepEqual(errors,[]);
 console.log('Teacher teaching workspace layout and AI teaching tools passed');
}finally{if(browser)await browser.close();await close()}
