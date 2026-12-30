import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {studioBrowserCache,studioReactDeps} from './studio-browser-cache.mjs';
import {graphPath} from '../shared/knowledge-api.ts';
import {courseOrder} from '../shared/studio-course.mjs';
import {teachingBase} from '../shared/request-limits.mjs';
import {me,config,fixtures} from './studio-revision-cases.mjs';
import {lessonBrowserCase} from './studio-lesson-browser-case.mjs';
import {layeredBrowserCase} from './studio-layered-cases.mjs';
import {planId} from '../src/remote-teaching/published-record.ts';
import {publishedSample} from '../src/studio-publication.ts';
import {markdownInline} from '../src/studio-course-markdown.ts';
import {displayFormula} from '../src/studio-lesson-text.ts';

const entry='/student-reader.js';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function download(page,name){
 const [file]=await Promise.all([page.waitForEvent('download'),button(page,name).click()]);
 return {name:file.suggestedFilename(),bytes:await readFile(await file.path())};
}

const guidance={
 D4:[/具体所指/u],
 D5:[/具体所指/u],
 D8:[/范数.*L1/u,/\\ell_1/u],
 D9:[/实现名称.*用途/u,/classification/u],
 D2:[/图表.*步骤/u,/训练模型.*评估验证损失/u]
};
async function inspectQuotes(page,record,catalogue){
 const all=page.locator('.ps-original'),summary=all.locator(':scope > summary');
 if(!await all.evaluate(el=>el.open))await summary.click();
 const rows=all.locator(':scope > details'),seen=new Set(),warnings=[];
 assert.equal(await rows.count(),12);
 for(const row of await rows.all()){
  const label=row.locator('summary'),id=(await label.textContent()).match(/D\d+$/u)?.[0];
  const source=record.plan.sources.find(s=>s.id===id);
  assert.ok(source&&!seen.has(id),id);
  seen.add(id);
  if(await label.locator('strong').count())warnings.push(id);
  await label.click();
  const quote=row.locator('blockquote');
  await quote.waitFor();
  assert.equal(await quote.textContent(),source.text);
  assert.equal(await row.locator('small').textContent(),source.material+' · '+source.section);
  const leaf=record.artifact.output.outline.find(t=>t.source===id&&t.parent&&t.parent!=='K1');
  assert.equal(await quote.locator('mark').textContent(),leaf.evidence);
  assert.equal(await row.getAttribute('data-topic'),leaf.id);
  const i=catalogue.findIndex(c=>c.material===source.material&&c.section===source.section);
  const point=({D3:'岭回归',D7:'岭回归',D6:'普通最小二乘法'})[id]??leaf.heading;
  assert.equal(await row.locator('.ps-row span').textContent(),'章节 '+(i+1)+' · '+point);
  assert.equal(await row.locator('code').textContent(),'SHA-256 · '+catalogue[i].digest);
  if(guidance[id]){
   const [warning,passage]=guidance[id];
   assert.match(await row.locator('.ps-flags').textContent(),warning);
   if(passage){
    const suggested=await row.locator('.ps-support p').textContent();
    assert.match(suggested,passage);
    assert.ok(source.text.includes(suggested)&&!leaf.evidence.includes(suggested));
   }else assert.equal(await row.locator('.ps-support').count(),0);
  }
  await label.click();
 }
 assert.deepEqual(warnings.sort(),Object.keys(guidance).sort());
 assert.match(await summary.textContent(),new RegExp('核对章节原文 · 12.*建议结合上下文核对 · '+warnings.length+'$'));
 await summary.click();
}

async function navigateQuotes(dialog,record){
 const output=record.artifact.output,map=!!output.nodes;
 const select=dialog.getByRole('combobox',{name:map?'定位节点':'跳转到课件页'});
 const source=record.plan.sources.find(s=>s.id==='D9');
 const topic=output.outline.find(t=>t.source===source.id&&t.parent&&t.parent!=='K1');
 const index=map?output.nodes.findIndex(n=>n.topic===topic.id):11;
 const viewer=dialog.locator(map?'.studio-map-shell':'.studio-deck');
 await select.selectOption(String(index));
 await button(viewer,source.material+' · '+source.section+' · 核对原文').click();
 const row=dialog.locator('.ps-original[open] > details[open][data-topic="'+topic.id+'"]');
 await row.locator('summary:focus').waitFor();
 assert.equal(await row.locator('mark').textContent(),topic.evidence);
 await select.selectOption('0');
 if(map){
  await button(row,'定位导图节点').click();
  await viewer.getByRole('heading',{name:topic.heading,exact:true}).waitFor();
  assert.equal(await select.inputValue(),String(index));
 }else{
  assert.deepEqual(await row.getByRole('button').allTextContents(),['课件页 1','课件页 12','课件页 18']);
  for(const page of [12,18,1]){
   await button(row,'课件页 '+page).click();
   await viewer.locator('output').filter({hasText:page+' / 18'}).waitFor();
   assert.equal(await select.inputValue(),String(page-1));
  }
 }
 await dialog.locator('.ps-original > summary').click();
 await navigateOutline(dialog,output,select);
}

async function navigateOutline(dialog,output,select){
 const outline=dialog.locator('.studio-course-outline'),summary=outline.locator(':scope > summary');
 const chapters=outline.locator('.studio-course-topic');
 const original=dialog.locator('.ps-original');
 const leaf=id=>output.outline.find(t=>t.source===id&&t.parent&&t.parent!=='K1');
 const row=id=>original.locator('[data-topic="'+leaf(id).id+'"]');
 async function fromOutline(group,id){
  const topic=leaf(id),name=id==='D6'?'普通最小二乘法':'岭回归';
  assert.equal(await group.locator('b').textContent(),name);
  const index=output.nodes?output.nodes.findIndex(n=>n.topic===topic.id):
   output.slides.findIndex(s=>s.topic===topic.id&&!s.bulletTopics);
  assert.ok(index>0);
  await button(group,output.nodes?'定位导图节点':'课件页 '+(index+1)).click();
  const viewer=output.nodes?dialog.locator('.studio-map-shell h3').filter({hasText:topic.heading}):
   dialog.locator('.studio-deck').getByRole('img',{name:topic.heading,exact:true});
  await viewer.waitFor();
  assert.equal(await select.inputValue(),String(index));
  await button(group,'核对章节原文').click();
  await row(id).locator('summary:focus').waitFor();
  assert.equal(await row(id).locator('mark').textContent(),topic.evidence);
 }
 async function back(id){
  await row(id).getByRole('link',{name:'返回全课程大纲'}).click();
  await outline.locator('.studio-course-topic[aria-expanded=true]:focus').waitFor();
  assert.equal(await chapters.nth(Number(id.slice(1))-1).getAttribute('aria-expanded'),'true');
 }
 await summary.click();
 await chapters.nth(2).click();
 const body=outline.locator('.studio-course-body');
 const current=body.locator(':scope > .ps-row');
 await fromOutline(current,'D3');
 await summary.click();
 await back('D3'); // Already expanded, but the outer details was closed.
 const prerequisite=body.locator('.studio-course-link').filter({hasText:'教师已确认先修关系'});
 await fromOutline(prerequisite.locator('.ps-row'),'D6');
 await button(outline,'课程知识图谱').click();
 await back('D6'); // The outline must return from the graph to the correct chapter.
 // C3 and C7 share a reviewed name. Select the recap, not the first match.
 await chapters.nth(6).click();
 await fromOutline(current,'D7');
 await back('D7');
 await summary.click();
 await original.locator(':scope > summary').click();
}

async function openReader(page,origin,source,unexpected,reply,configs=[config]){
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(path==='/reader')return route.fulfill({contentType:'text/html',
   body:'<!doctype html><meta charset="utf-8"><meta name="school-login" content="oidc"><main></main>'});
  if(!path.startsWith('/api/'))return route.continue();
  if(path==='/api/school/session')return route.fulfill({json:{
   authenticated:true,sessionTag:'student-browser-test',expiresAt:Math.floor(Date.now()/1000)+300}});
  if(req.headers()['x-school-session']!=='student-browser-test')unexpected.push('missing school session');
  if(path===teachingBase+graphPath(source.courseId)&&req.method()==='GET')return reply(route);
  if(path==='/api/skill-gateway'&&req.method()==='POST'){
   const {action,op,ownerId,courseId}=req.postDataJSON();
   if(action==='course-ai-available')return route.fulfill({json:{
    managed:true,configs,studioBatch:true,studioLibrary:true,studioOutlineBatch:true}});
   if(action==='course-ai-studio-batch'&&ownerId===me.userId&&courseId===source.courseId)return reply(route,req.postDataJSON());
   unexpected.push({action,op});
  }else unexpected.push(path);
  return route.fulfill({status:400,json:{error:'Unexpected request'}});
 });
 await page.goto(origin+'/reader');
 await page.evaluate(async({entry,props})=>(await import(entry)).show(props),{entry,props:{source,me}});
 await button(page,'已发布教材').click();
 return page.getByRole('dialog',{name:'已发布教材'});
}

async function run(page,origin,{source,records,changed}){
 const reads=[],unexpected=[],files=[];
 let checks=0,latest=source,compared=0,confirmed=0;
 page.on('download',d=>files.push(d.suggestedFilename()));
 page.on('dialog',async d=>{
  if(latest===changed.source&&d.type()==='confirm'&&d.message().includes('只修订列出的章节'))confirmed++;
  else unexpected.push(d.type());
  await d.dismiss();
 });
 const dialog=await openReader(page,origin,source,unexpected,(route,body)=>{
   if(!body){
    checks++;
    return route.fulfill({json:latest});
   }
   const {op,id,kind,revision,part}=body;
   const record=records.find(r=>r.id===id);
   if(latest===changed.source){
    if(op==='restore'&&!record)return route.fulfill({status:404,json:{error:'未找到记录'}});
    if(op==='previous'&&revision===latest.model.revision&&part===0&&kind==='思维导图'){
     compared++;
     return route.fulfill({json:{record:records[0],chapters:source.studio.catalogue}});
    }
   }
   if(op==='restore'&&record){
    reads.push(record.plan.kind);
    return route.fulfill({json:record});
   }
   unexpected.push({op});
   return route.fulfill({status:400,json:{error:'Unexpected request'}});
 });
 await dialog.locator('svg.studio-map').waitFor();
 await inspectQuotes(dialog,records[0],source.studio.catalogue);
 await navigateQuotes(dialog,records[0]);
 const initial=checks;
 const svg=await download(page,'导出 SVG');
 assert.ok(svg.name.endsWith('.svg'));
 assert.match(svg.bytes.toString(),/<svg\b/);
 const map=await download(page,'导出 Markdown');
 assert.match(map.bytes.toString(),/^# 思维导图/u);
 await dialog.locator('.studio-course-outline > summary').click();
 const outline=await download(page,'下载全课程大纲 Markdown');
 assert.match(outline.bytes.toString(),/教师已确认先修关系/u);
 const candidates=await download(page,'导出待复核关系');
 assert.ok(JSON.parse(candidates.bytes.toString()));
 assert.equal(checks,initial+4);
 await dialog.locator('.studio-course-outline > summary').click();
 await button(dialog,'课件PPT').click();
 await dialog.locator('.studio-deck').waitFor();
 await inspectQuotes(dialog,records[1],source.studio.catalogue);
 await navigateQuotes(dialog,records[1]);
 const before=checks,pptx=await download(page,'下载 PPTX');
 assert.equal(checks,before+1);
 assert.equal(pptx.name,'课件PPT-v'+source.model.revision+'.pptx');
 assert.equal(Object.keys(unzipSync(pptx.bytes)).filter(k=>/^ppt\/slides\/slide\d+\.xml$/.test(k)).length,18);
 await button(dialog,'思维导图').click();
 await dialog.locator('svg.studio-map').waitFor();
 await button(dialog,'刷新记录').click();
 await button(dialog,'刷新记录').and(page.locator(':enabled')).waitFor();
 assert.equal(await dialog.getByRole('alert').count(),0);
 latest=structuredClone(source);
 latest.model.revision++;
 latest.studio.review.revision++;
 const verified=checks;
 await button(dialog,'导出 Markdown').click();
 const stale=dialog.getByRole('alert').filter({hasText:'知识图谱已更新'});
 await stale.waitFor();
 assert.equal(checks,verified+1);
 await button(dialog,'课件PPT').click();
 await stale.waitFor({state:'hidden'});
 await dialog.locator('.studio-deck').waitFor();
 await button(dialog,'下载 PPTX').click();
 await stale.waitFor();
 assert.equal(checks,verified+2);
 assert.deepEqual(unexpected,[]);
 assert.deepEqual(reads,['思维导图','课件PPT','思维导图','思维导图','课件PPT']);
 await button(dialog,'关闭').click();
 await dialog.waitFor({state:'detached'});
 assert.deepEqual(files,[svg.name,map.name,outline.name,candidates.name,pptx.name]);
 latest=changed.source;
 await page.reload();
 await page.evaluate(async({entry,props})=>(await import(entry)).show(props),{entry,props:{source:latest,me}});
 await button(page,'已发布教材').click();
 await button(dialog,'确认生成').and(page.locator(':enabled')).waitFor();
 assert.equal(compared,0);
 await button(dialog,'对比上一版').click();
 const preview=dialog.locator('.ps-patch');
 await preview.waitFor();
 assert.match(await preview.textContent(),/保留 11 章 · 修订 1 章/);
 assert.deepEqual(await preview.locator('li').allTextContents(),[latest.studio.catalogue[6].material+' · '+latest.studio.catalogue[6].section]);
 await button(dialog,'确认局部修订').click();
 assert.equal(confirmed,1);
 await button(dialog,'取消局部修订').click();
 await preview.waitFor({state:'detached'});
 await button(dialog,'确认生成').waitFor();
 assert.equal(compared,1);
 assert.deepEqual(unexpected,[]);
 console.log('Published reader: 12 passages each, five flagged, five downloads, stale versions blocked, C7 preview and cancellation without submit');
}

async function unpublished(dialog){
 for(const selector of ['.ps-lessons','.ps-original'])assert.equal(await dialog.locator(selector).count(),0);
 for(const name of ['下载 PPTX','下载讲解 Markdown'])assert.equal(await button(dialog,name).count(),0);
}

async function runLesson(page,origin,{source,record,single},prior=[]){
 const unexpected=[],requests=[],files=[],confirmations=[],sample=publishedSample(source);
 const layered=record.plan.document.layered===1,kind=layered?'分层讲解':'教学讲解';
 assert.equal(new Set(['思维导图','课件PPT','教学讲解','分层讲解'].map(k=>planId(me,source,sample,k))).size,4);
 assert.equal(planId(me,source,sample,kind),record.id);
 let checks=0,latest=source,submitted=false,saved;
 const fail=Promise.withResolvers(),finish=Promise.withResolvers();
 const partial=(state,n,attempt=1)=>({...record,artifact:undefined,steps:record.steps.slice(0,n),state,attempt});
 const writes=layered?2:1;
 page.on('download',file=>files.push(file.suggestedFilename()));
 page.on('dialog',async d=>{
  confirmations.push(d.message());
  if(d.type()==='confirm'&&/一次生成教学讲解|分层生成教学计划|仅重试失败步骤/u.test(d.message()))await d.accept();
  else await d.dismiss();
 });
 const dialog=await openReader(page,origin,source,unexpected,async(route,body)=>{
  if(!body){checks++;return route.fulfill({json:latest})}
  requests.push(body);
  if(body.op==='restore'){
   const existing=body.id===record.id?saved:prior.find(r=>r.id===body.id);
   return existing?route.fulfill({json:existing}):route.fulfill({status:404,json:{error:'未找到记录'}});
  }
  if(body.op==='submit'&&body.id===record.id&&!submitted){
   submitted=true;
   saved=layered?partial('waiting',1):record;
   return route.fulfill({json:{}});
  }
  if(layered&&body.id===record.id&&body.digest===record.digest){
   if(body.op==='resume'&&saved.state==='failed'&&body.attempt===1){
    saved=partial('waiting',2,2);
    return route.abort('failed'); // Accepted, but the acknowledgement is lost.
   }
   if(body.op==='read'){
    const {id,digest,steps}=record,from=body.from;
    const view=(state,to)=>({id,digest,state,from,steps:steps.slice(from,to),events:[],attempt:saved.attempt});
    if(from===1&&saved.attempt===1){
     saved=partial('running',2);
     // Drop the SSE connection after the first chapter. Reconnect by
     // restoring the saved steps. A progress frame cannot publish an artifact.
     const data={...view('running',2),artifact:record.artifact};
     return route.fulfill({contentType:'text/event-stream',body:'event: progress\ndata: '+JSON.stringify(data)+'\n\n'});
    }
    if(from===2&&saved.attempt===1){
     await fail.promise;
     saved={...partial('failed',2),error:'本章讲解和各步骤要点不能重复'};
     return route.fulfill({json:view('failed',2)});
    }
    if(from===2&&saved.attempt===2){
     saved=partial('running',steps.length-1,2);
     return route.fulfill({json:view('running',steps.length-1)});
    }
    if(from===steps.length-1&&saved.attempt===2){
     await finish.promise;
     saved={...record,attempt:2};
     return route.fulfill({json:view('completed',steps.length)});
    }
   }
  }
  unexpected.push(body.op);
  return route.fulfill({status:400,json:{error:'Unexpected request'}});
 });
 const ready=()=>button(dialog,'刷新记录').and(page.locator(':enabled')).waitFor();
 const goal=dialog.getByLabel('学习目标（可选）');
 if(prior.some(r=>r.plan.kind==='思维导图'))await dialog.locator('svg.studio-map').waitFor();
 else await goal.fill('仅用于普通导图的目标');
 await button(dialog,kind).click();
 await ready();
 assert.equal(await button(dialog,'对比上一版').count(),0);
 assert.equal(requests.at(-1).id,record.id);
 assert.equal(submitted,false);
 assert.equal(await goal.inputValue(),'');
 const progress=dialog.locator('.ps-layered');
 if(layered){
  assert.equal(record.plan.count,record.plan.sources.length+2);
  assert.match(await progress.textContent(),/教学计划.*仅自动修复当前步骤一次.*合计两次用量.*本步不扣积分.*不会重复扣除已通过步骤的积分/u);
  assert.equal(await progress.locator('progress').getAttribute('max'),String(record.plan.count));
 }
 await goal.fill(record.plan.goal);
 await button(dialog,'确认生成').click();
 const reader=dialog.locator('.ps-lessons'),lesson=reader.locator('article'),notes=record.artifact.output;
 if(layered){
  await progress.locator('progress[value="2"]').waitFor();
  await progress.locator('summary').click();
  const rows=progress.locator('li');
  await rows.nth(1).filter({hasText:'积分'}).waitFor();
  assert.match(await rows.nth(2).textContent(),/乙册\.docx · 检验/u);
  assert.equal(await rows.nth(2).getAttribute('aria-current'),'step');
  assert.equal(await button(dialog,'重试失败步骤').count(),0);
  await unpublished(dialog);
  fail.resolve();
  await button(dialog,'重试失败步骤').and(page.locator(':enabled')).waitFor();
  await unpublished(dialog);
  assert.equal(await rows.filter({hasText:'积分'}).count(),2);
  await button(dialog,'教学讲解').click();
  await lesson.waitFor();
  await button(dialog,kind).click();
  await ready();
  await unpublished(dialog);
  assert.equal(requests.filter(r=>r.op==='resume').length,0);
  await button(dialog,'重试失败步骤').click();
  await progress.locator('progress[value="'+(record.plan.count-1)+'"]').waitFor();
  assert.match(await progress.getByRole('status').textContent(),/综合对照与问答/u);
  await unpublished(dialog);
  finish.resolve();
 }
 await lesson.waitFor();
 assert.equal(confirmations.length,writes);
 assert.equal(checks,writes);
 if(layered){
  assert.match(confirmations[1],/已通过的步骤不会重复扣费/u);
  assert.deepEqual(requests.filter(r=>r.op==='read').map(r=>r.from),[1,2,2,record.plan.count-1]);
  assert.equal(await progress.locator('li').filter({hasText:'积分'}).count(),record.plan.count);
  assert.equal(await progress.locator('progress').getAttribute('value'),String(record.plan.count));
 }
 const submit=requests.find(b=>b.op==='submit');
 assert.equal(submit.digest,record.digest);
 assert.equal(submit.plan.kind,'课件PPT');
 assert.equal(submit.plan.document.teaching,1);
 assert.ok(!submit.plan.document.outline&&!submit.plan.document.semantic&&!submit.plan.document.patch);
 assert.deepEqual(submit.plan,record.plan);
 assert.match(await reader.textContent(),/模型草稿 · 待教师审核/u);
 const {lessons,comparisons}=notes.teaching,choice=reader.getByRole('combobox',{name:'选择讲解'});
 const select=async id=>{
  await choice.selectOption(String(lessons.findIndex(l=>l.topic===id)));
  await reader.locator('article[data-lesson="'+id+'"]').waitFor();
 };
 const topic=id=>notes.outline.find(t=>t.id===id);
 const row=id=>dialog.locator('.ps-original > details[data-topic="'+id+'"]');
 const verify=async id=>{
  await row(id).locator('summary:focus').waitFor();
  const t=topic(id),s=record.plan.sources.find(src=>src.id===t.source);
  assert.equal(await row(id).locator('mark').textContent(),t.evidence);
  assert.equal(await row(id).locator('small').textContent(),s.material+' · '+s.section);
 };
 const count=requests.length;
 for(const l of lessons){
  await select(l.topic);
  assert.equal(await lesson.locator('h3').textContent(),topic(l.topic).heading);
  const text=await lesson.textContent();
  assert.ok(text.includes(displayFormula(l.explain))&&text.includes(displayFormula(l.application)));
  if(!l.derivation)continue;
  const steps=await lesson.locator('.ps-derivation li').allTextContents();
  assert.equal(steps.length,5);
  for(const [i,key] of ['condition','symbols','start','step','result'].entries())
   assert.ok(steps[i].endsWith(displayFormula(l.derivation[key])));
  await button(lesson,'核对推导原文').click();
  await verify(l.topic);
  await button(row(l.topic),'定位讲解').click();
 }
 assert.ok(lessons.some(l=>l.derivation)&&comparisons.length);
 for(const [i,id] of notes.slides[0].bulletTopics.entries()){
  await select(id);
  await lesson.locator('.ps-review summary').click();
  assert.equal(await lesson.locator('.ps-review details p').textContent(),displayFormula(notes.slides.at(-1).bullets[i]));
 }
 await page.setViewportSize({width:390,height:820});
 const pair=comparisons[0];
 await select(pair.left);
 assert.equal(await reader.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
 assert.ok(await lesson.locator(':scope > p').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize)>=15));
 const comparison=lesson.locator('.ps-comparison');
 assert.ok((await comparison.textContent()).includes(displayFormula(pair.difference)));
 for(const id of [pair.left,pair.right]){
  await comparison.locator('[data-endpoint="'+id+'"] button').first().click();
  await verify(id);
 }
 await button(comparison,'查看该讲').click();
 assert.equal(await lesson.getAttribute('data-lesson'),pair.right);
 await page.setViewportSize({width:1280,height:850});
 await button(row(pair.right),'定位课件').click();
 const deck=reader.locator('.studio-deck');
 await deck.getByRole('img',{name:topic(pair.right).heading,exact:true}).waitFor();
 await deck.locator('.ps-citation').click();
 await verify(pair.right);
 await button(row(pair.right),'定位导图节点').click();
 const map=reader.locator('.studio-map-shell');
 await map.getByRole('heading',{name:topic(pair.right).heading,exact:true}).waitFor();
 await map.locator('.ps-citation').click();
 await verify(pair.right);
 assert.equal(await deck.count(),0);
 const svg=await download(page,'导出 SVG'),mapText=await download(page,'导出 Markdown');
 assert.match(svg.bytes.toString(),/<svg\b/u);
 assert.match(mapText.bytes.toString(),/^# 教学导图/u);
 for(const c of comparisons){
  await button(reader,'讲解路径').click();
  await select(c.right);
  await button(lesson,'查看对比课件').click();
  const name=topic(c.topic).heading;
  await deck.getByRole('img',{name,exact:true}).waitFor();
  for(const viewer of [deck,map]){
   if(viewer===map){
    await button(reader,'教学导图').click();
    await map.getByRole('heading',{name,exact:true}).waitFor();
   }
   const links=viewer.locator('.ps-citation');
   assert.equal(await links.count(),2);
   for(const [i,id] of [c.left,c.right].entries()){
    await links.nth(i).click();
    await verify(id);
   }
  }
 }
 const pptx=await download(page,'下载 PPTX'),md=await download(page,'下载讲解 Markdown');
 assert.equal(pptx.name,kind+'-v'+source.model.revision+'.pptx');
 assert.equal(md.name,kind+'-v'+source.model.revision+'.md');
 assert.ok(Object.keys(unzipSync(pptx.bytes)).filter(k=>/^ppt\/slides\/slide\d+\.xml$/.test(k)).length>=notes.slides.length);
 const content=md.bytes.toString();
 assert.match(content,/模型草稿 · 待教师审核/u);
 for(const l of lessons){
  const t=topic(l.topic),s=record.plan.sources.find(src=>src.id===t.source);
  for(const value of [s.material,s.section,t.evidence,l.application,l.explain,...Object.values(l.derivation??{})])
   assert.ok(content.includes(markdownInline(value)));
 }
 for(const c of comparisons)for(const value of [c.axis,c.common,c.difference])assert.ok(content.includes(markdownInline(value)));
 assert.ok(content.includes(markdownInline(record.plan.goal)));
 assert.match(content,/\[第\d+讲\]\(#第\d+讲\)/u);
 assert.equal(requests.length,count,'the three views must use one receipt');
 assert.equal(checks,writes+4);
 await button(dialog,'关闭').click();
 await button(page,'已发布教材').click();
 await button(dialog,kind).click();
 await lesson.waitFor();
 assert.equal(requests.at(-1).op,'restore');
 assert.equal(requests.at(-1).id,record.id);
 assert.deepEqual(requests.filter(r=>!['restore','read'].includes(r.op)).map(r=>r.op),layered?['submit','resume']:['submit']);
 assert.equal(confirmations.length,writes);
 latest=structuredClone(source);latest.model.revision++;latest.studio.review.revision++;
 await button(dialog,'下载讲解 Markdown').click();
 await dialog.getByRole('alert').filter({hasText:'知识图谱已更新'}).waitFor();
 assert.equal(checks,writes+5);
 assert.deepEqual(files,[svg.name,mapText.name,pptx.name,md.name]);
 if(single){
  await page.reload();
  await page.evaluate(async({entry,props})=>(await import(entry)).show(props),{entry,props:{source:single,me}});
  await button(page,'已发布教材').click();
  assert.equal(await button(dialog,'教学讲解').isDisabled(),true);
  assert.equal(await button(dialog,'分层讲解').isDisabled(),true);
 }
 assert.deepEqual(unexpected,[]);
 console.log(kind,lessons.length,'chapters, one submit,',writes-1,'resume, linked derivations, comparisons, map and slides, four downloads, stale Markdown blocked');
}

async function runLayeredArchive(page,origin,{source,record}){
 const {id,digest,plan,steps}=record,unexpected=[],writes=[],prompts=[];
 const {course}=plan.document.coverage,order=courseOrder(course),archive=Promise.withResolvers();
 assert.equal(steps.length,14);
 assert.ok(order.indexOf(6)<order.indexOf(3),'the reviewed prerequisite must be taught first');
 let saved={...record,state:'failed',artifact:undefined},observed;
 page.on('dialog',async d=>{
  prompts.push(d.message());
  if(d.type()==='confirm'&&d.message().includes('继续保存成品'))await d.accept();
  else await d.dismiss();
 });
 const dialog=await openReader(page,origin,source,unexpected,async(route,body)=>{
  if(!body)return route.fulfill({json:source});
  if(body.op==='restore')return body.id===id?route.fulfill({json:saved}):
   route.fulfill({status:404,json:{error:'未找到记录'}});
  if(body.id===id&&body.digest===digest&&body.op==='read'){
   observed=body.from;
   await archive.promise;
   saved={...record,attempt:2};
   return route.fulfill({json:{id,digest,state:'completed',steps:[],events:[],attempt:2}});
  }
  writes.push(body.op);
  if(body.id===id&&body.digest===digest&&body.op==='resume'&&body.attempt===1){
   saved={...saved,state:'running',attempt:2};
   return route.fulfill({json:{}});
  }
  unexpected.push(body.op);
  return route.fulfill({status:400,json:{error:'Unexpected request'}});
 },[]); // The original model has been retired.
 await button(dialog,'分层讲解').click();
 const status=dialog.locator('.ps-layered'),receipts=status.locator('li');
 await button(dialog,'继续保存成品').and(page.locator(':enabled')).waitFor();
 await status.locator('summary').click();
 assert.equal(await receipts.count(),steps.length);
 for(const [i,chapter] of order.entries()){
  const {material,section}=plan.sources[course.ids.indexOf(chapter)];
  assert.ok((await receipts.nth(i+1).textContent()).startsWith('章节 '+chapter+' · '+material+' · '+section));
 }
 assert.equal(await receipts.filter({hasText:'积分'}).count(),steps.length);
 await page.setViewportSize({width:390,height:820});
 assert.ok(await status.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await unpublished(dialog);
 // A missing receipt would require a model dispatch. A save-only
 // confirmation must never authorize that work.
 saved={...saved,steps:steps.slice(0,-1)};
 await button(dialog,'继续保存成品').click();
 await dialog.getByRole('alert').filter({hasText:'云端生成记录与原任务不匹配'}).waitFor();
 assert.deepEqual(writes,[]);
 await button(dialog,'刷新记录').click();
 await dialog.getByText('原任务的模型版本已变更，请核对生成记录。').waitFor();
 assert.equal(await button(dialog,'继续保存成品').count(),0);
 assert.equal(await button(dialog,'重试失败步骤').count(),0);
 saved={...saved,steps};
 await button(dialog,'刷新记录').click();
 await button(dialog,'继续保存成品').click();
 await dialog.getByRole('status').filter({hasText:'生成中'}).waitFor();
 await unpublished(dialog);
 archive.resolve();
 await dialog.locator('.ps-lessons article').waitFor();
 assert.equal(observed,steps.length);
 assert.equal(prompts.length,2);
 for(const prompt of prompts)assert.match(prompt,/不重复扣费/u);
 // A subsequent incomplete restore must also hide an already cached deck.
 saved={...saved,steps:steps.slice(0,-1)};
 await button(dialog,'刷新记录').click();
 await dialog.getByRole('alert').filter({hasText:'云端学习产物不完整'}).waitFor();
 await unpublished(dialog);
 saved=record;
 await button(dialog,'刷新记录').click();
 await dialog.locator('.ps-lessons article').waitFor();
 assert.deepEqual(writes,['resume']);
 assert.deepEqual(unexpected,[]);
 console.log('Layered archive: 12 reviewed chapters in prerequisite order, 14 receipts, save-only resume and incomplete restore blocked');
}

async function testReader(){
 const cache=await studioBrowserCache();
 let vite,browser;
 try{
  vite=await createServer({configFile:false,envFile:false,cacheDir:cache.cacheDir,logLevel:'error',esbuild:{jsx:'automatic'},
   optimizeDeps:studioReactDeps('src/remote-teaching/PublishedStudio.tsx'),
   server:{host:'127.0.0.1',port:0,hmr:false,ws:false,watch:null},
   plugins:[{name:'student-reader',resolveId(id){if(id===entry)return id},load(id){
    if(id===entry)return `
     import {createElement} from 'react';
     import {createRoot} from 'react-dom/client';
     import '/src/style.css';
     import '/src/workbench.css';
     import {PublishedStudio} from '/src/remote-teaching/PublishedStudio.tsx';
     import {schoolSession} from '/src/school-session.ts';
     export async function show(props){
      await schoolSession.check(new AbortController().signal);
      createRoot(document.querySelector('main')).render(createElement(PublishedStudio,props));
     }
    `;
   }}]});
  await vite.listen();
  browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
  const origin=new URL(vite.resolvedUrls.local[0]).origin;
  async function exercise(flow,...args){
   const page=await browser.newPage(),fatal=Promise.withResolvers();
   page.on('pageerror',fatal.reject);
   try{await Promise.race([fatal.promise,flow(page,origin,...args)])}
   finally{await page.close()}
  }
  const original=await lessonBrowserCase();
  await exercise(runLesson,original);
  await exercise(runLesson,await layeredBrowserCase(),[original.record]);
  if(existsSync('local-data/studio-semantic-books/paired.json')){
   const data=await fixtures();
   await exercise(run,data);
   const {lessonFixture}=await import('./studio-lesson-replay.mjs');
   const prior=await lessonFixture();
   await exercise(runLesson,prior,data.records);
   await exercise(runLayeredArchive,await layeredBrowserCase(prior));
   if(process.argv[2]){
    const live=await lessonFixture(process.argv[2]);
    assert.equal(live.evidence?.gateway.state,'completed');
    await exercise(runLesson,live,data.records);
    console.log('Verified live lesson, references and exports:',live.requestHash);
   }
  }else console.log('SKIP paired textbook replays: local paired books unavailable');
 }finally{
  await browser?.close();
  await vite?.close();
  await cache.close();
 }
}

await testReader();
