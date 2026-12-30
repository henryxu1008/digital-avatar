import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {studioBrowserCache,studioReactDeps} from './studio-browser-cache.mjs';
import {graphPath} from '../shared/knowledge-api.ts';
import {teachingBase} from '../shared/request-limits.mjs';
import {me,config,fixtures} from './studio-revision-cases.mjs';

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

async function run(page,origin,{source,records,changed}){
 const reads=[],unexpected=[],files=[];
 let checks=0,latest=source,compared=0,confirmed=0;
 page.on('download',d=>files.push(d.suggestedFilename()));
 page.on('dialog',async d=>{
  if(latest===changed.source&&d.type()==='confirm'&&d.message().includes('只修订列出的章节'))confirmed++;
  else unexpected.push(d.type());
  await d.dismiss();
 });
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(path==='/reader')return route.fulfill({contentType:'text/html',
   body:'<!doctype html><meta charset="utf-8"><meta name="school-login" content="oidc"><main></main>'});
  if(!path.startsWith('/api/'))return route.continue();
  if(path==='/api/school/session')return route.fulfill({json:{
   authenticated:true,sessionTag:'student-browser-test',expiresAt:Math.floor(Date.now()/1000)+300}});
  if(req.headers()['x-school-session']!=='student-browser-test')unexpected.push('missing school session');
  if(path===teachingBase+graphPath(source.courseId)&&req.method()==='GET'){
   checks++;
   return route.fulfill({json:latest});
  }
  if(path==='/api/skill-gateway'&&req.method()==='POST'){
   const {action,op,id,ownerId,courseId}=req.postDataJSON();
   if(action==='course-ai-available')return route.fulfill({json:{
    managed:true,configs:[config],studioBatch:true,studioLibrary:true,studioOutlineBatch:true}});
   const record=records.find(r=>r.id===id);
   if(latest===changed.source&&action==='course-ai-studio-batch'&&ownerId===me.userId&&courseId===source.courseId){
    if(op==='restore'&&!record)return route.fulfill({status:404,json:{error:'未找到记录'}});
    const {kind,revision,part}=req.postDataJSON();
    if(op==='previous'&&revision===latest.model.revision&&part===0&&kind==='思维导图'){
     compared++;
     return route.fulfill({json:{record:records[0],chapters:source.studio.catalogue}});
    }
   }
   if(action==='course-ai-studio-batch'&&ownerId===me.userId&&courseId===source.courseId&&op==='restore'&&record){
    reads.push(record.plan.kind);
    return route.fulfill({json:record});
   }
   unexpected.push({action,op});
  }else unexpected.push(path);
  return route.fulfill({status:400,json:{error:'Unexpected request'}});
 });
 await page.goto(origin+'/reader');
 await page.evaluate(async({entry,props})=>(await import(entry)).show(props),{entry,props:{source,me}});
 await button(page,'已发布教材').click();
 const dialog=page.getByRole('dialog',{name:'已发布教材'});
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

async function testReader(){
 const data=await fixtures(),cache=await studioBrowserCache();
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
  const page=await browser.newPage(),fatal=Promise.withResolvers();
  page.on('pageerror',fatal.reject);
  await Promise.race([fatal.promise,run(page,new URL(vite.resolvedUrls.local[0]).origin,data)]);
 }finally{
  await browser?.close();
  await vite?.close();
  await cache.close();
 }
}

if(existsSync('local-data/studio-semantic-books/paired.json'))await testReader();
else console.log('SKIP published student reader: local paired books unavailable');
