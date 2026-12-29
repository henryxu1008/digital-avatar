import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {studioBrowserCache,studioReactDeps} from './studio-browser-cache.mjs';

const entry='/teacher-graph-review.js',cache=await studioBrowserCache();
const server=await createServer({configFile:false,envFile:false,cacheDir:cache.cacheDir,logLevel:'error',
 esbuild:{jsx:'automatic'},optimizeDeps:studioReactDeps(
  'src/knowledge-graph-dialog.tsx','src/studio-teacher-review.tsx','tests/legacy-demo-store.ts'),
 server:{host:'127.0.0.1',port:0,hmr:false,ws:false,watch:null},
 plugins:[{name:'teacher-review',resolveId(id){if(id===entry)return id},load(id){
  if(id===entry)return `
   import {createElement as el} from 'react';
   import {createRoot} from 'react-dom/client';
   import {flushSync} from 'react-dom';
   import Dialog from '/src/knowledge-graph-dialog.tsx';
   import {legacySeedStore} from '/tests/legacy-demo-store.ts';
   import {saveCourseDraft} from '/src/course-file-store.ts';
   import {createOutlineSampler} from '/src/studio-outline-sources.ts';
   import {writeReviewCandidates} from '/src/studio-review-exchange.ts';
   import {previewOutline,sampleOutline,prepareOutline} from '/src/studio-outline-input.ts';
   import {createStudioTasks,startStudioTask,studioTasksFor} from '/src/studio-tasks.ts';
   const root=createRoot(document.querySelector('main'));
   const files=[
    {name:'统计教材.pptx',assetId:'theory',sections:[
     {label:'第一章 加权平均值',text:'加权平均值是各样本与相应权重乘积之和除以总权重。'},
     {label:'第二章 模型评估',text:'精确率（precision，又称查准率）是正确预测的正例占全部预测正例的比例。人工智能（AI）是模拟人类智能的方法。'}
    ]},
    {name:'实训手册.pptx',assetId:'practice',sections:[
     {label:'第三章 库存成本',text:'结算时采用加权平均值计算每件商品的成本。'},
     {label:'第四章 正例评估',text:'计算 precision 时，只考虑预测为正例的样本。网络数据使用 ai 进行参数更新。'}
    ]}
   ];
   let store=legacySeedStore();
   const course=()=>store.courses.find(c=>c.id===1);
   course().knowledgeModel={revision:1,entities:[{id:'manual',name:'加权平均值',description:'现有的人工定义。'}],relations:[]};
   Object.assign(course(),{materials:[...files.map(f=>f.name),'未上传教材'],materialAssets:Object.fromEntries(
    files.map(f=>[f.name,{id:f.assetId,kind:'pptx',originalName:f.name,size:1,publishedAt:'2026-01-01T00:00:00Z'}]))});
   const sampler=createOutlineSampler({part:0,course:true,semantic:true});
   export async function prepare(){
    for(const f of files){await saveCourseDraft(f.assetId,{blob:new Blob(['fixture']),sections:f.sections});sampler.add(f)}
    const {courseIndex}=sampler.result();
    return writeReviewCandidates(courseIndex,[{from:1,to:3,kind:'infer'}]);
   }
   const guard={current:null};
   export async function studentPlan(){
    const signal=new AbortController().signal;
    const user=store.users.find(u=>u.id==='S001'),materials=files.map(f=>f.name);
    const preview=await previewOutline(course(),materials,signal,0);
    const batchId='review-browser';
    let next=createStudioTasks(store,user,{courseId:1,mode:'课后复习',materials,goal:'',difficulty:'综合',
     kinds:['思维导图','课件PPT'],batchId,courseVersion:2,outlinePreviewDigest:preview.digest});
    const prepared=[];
    for(const t of studioTasksFor(next,user).filter(x=>x.batchId===batchId)){
     next=startStudioTask(next,user,t.id);
     const task=studioTasksFor(next,user).find(x=>x.id===t.id);
     const sample=await sampleOutline(course(),task,signal);
     const {input,courseIndex}=await prepareOutline(next,user,task,sample);
     prepared.push({input,reviewed:courseIndex.reviewed});
    }
    return prepared;
   }
   export const current=()=>({review:course().studioReview,graph:course().knowledgeModel,guard:!!guard.current});
   export function render(id='T001',writable=true){
    const user=store.users.find(u=>u.id===id);
    flushSync(()=>root.render(el(Dialog,{store,user,scope:'course',courseId:1,leaveGuard:guard,
     commitGraph:writable?next=>{store=next;render()}:undefined,onClose:()=>root.render(null)})));
   }
   export function replace(){
    store={...store,courses:store.courses.map(c=>c.id===1?{...c,materialAssets:{}}:c)};
    render();
   }`;
 }}]});
const button=(root,name)=>root.getByRole('button',{name,exact:true});
let browser,page;
const errors=[],external=[],workers=[];
try{
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 page=await browser.newPage({viewport:{width:1150,height:820}});
 page.on('pageerror',e=>errors.push(e.message));page.on('worker',w=>workers.push(w.url()));
 page.on('response',r=>{if(r.status()>=400&&r.request().resourceType()==='script')errors.push(r.status()+' '+r.url())});
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/')){external.push(url.pathname);return route.abort()}
  // Keep the real module worker and ranking logic. Stand in for the optional
  // local model package with one unambiguous cross-textbook match.
  if(url.pathname==='/studio-vectors/transformers.min.js')return route.fulfill({contentType:'text/javascript',body:`
   export const env={backends:{onnx:{wasm:{}}}};
   export const pipeline=async()=>async rows=>({tolist:()=>rows.map((_,i)=>[i])});
   export const cos_sim=([a],[b])=>a===0&&b===2?0.937:0;
  `});
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
  return route.continue();
 });
 await page.goto(origin+'/fixture');
 const file=await page.evaluate(async entry=>{window.app=await import(entry);return window.app.prepare()},entry);
 const render=async(...args)=>{
  await page.evaluate(args=>window.app.render(...args),args);
  assert.deepEqual(errors,[]);
  assert.equal(await page.locator('.kg-overlay').count(),1,'Missing graph after synchronous render');
 };
 const snapshot=()=>page.evaluate(()=>window.app.current());
 const launch=button(page,'复核教材关系'),desk=page.getByRole('region',{name:'复核教材关系'});
 await render('S001');assert.equal(await launch.count(),0);
 await render('T001',false);assert.equal(await launch.count(),0);
 await render();
 async function open(){
  await launch.click();
  await desk.waitFor();
  assert.equal(await desk.getByRole('checkbox').count(),2);
  assert.ok(await button(desk,'读取教材').isDisabled());
  for(const box of await desk.getByRole('checkbox').all())await box.check();
 }
 const pick=desk.getByLabel('候选来源'),save=button(desk,'保存复核');
 await open();
 assert.equal(workers.length,0);
 await button(desk,'读取教材').click();
 await pick.waitFor();
 assert.equal(await pick.inputValue(),'infer');
 assert.equal(await pick.locator('option[value=infer]').textContent(),'隐含先修 · 1','Do not present ai as AI');
 const originalCitations=await pick.locator('option[value=links]').textContent();
 assert.equal(await desk.locator('.str-source').count(),2);
 assert.match(await desk.innerText(),/统计教材.*第一章/);
 assert.match(await desk.innerText(),/实训手册.*第三章/);
 assert.match(await desk.innerText(),/结算时采用加权平均值/);
 assert.equal(await desk.locator('.str-check').getAttribute('data-status'),'supported');
 assert.ok(await save.isDisabled());
 assert.equal(await desk.getByLabel('甲章规范名').inputValue(),'');
 await button(desk,'确认先修').click();
 await desk.getByRole('alert').filter({hasText:/知识点重名/}).waitFor();
 assert.ok(await save.isDisabled());
 await desk.getByText('本机向量检索',{exact:true}).click();
 await button(desk,'查找语义相近章节').click();
 await button(desk,'查看向量候选').waitFor();
 assert.equal(await pick.inputValue(),'infer');
 await button(desk,'查看向量候选').click();
 assert.match(await desk.innerText(),/本机向量余弦相似度 0\.937/);
 assert.equal(await pick.inputValue(),'vector');
 assert.ok(await save.isDisabled());
 await pick.selectOption('infer');
 await button(desk,'切换方向').click();
 assert.equal(await desk.locator('.str-source select').first().inputValue(),'3');
 assert.equal(await desk.locator('.str-check').getAttribute('data-status'),'conflict');
 await desk.locator('.str-source select').first().selectOption('4');
 assert.equal(await desk.locator('.str-source select').first().inputValue(),'4');
 await pick.selectOption('terms');
 await button(desk,'合并同义').click();
 await desk.getByText(/已合并/).waitFor();
 await desk.getByLabel('乙章规范名').fill('实训查准率');
 await button(desk,'拆分知识点').click();
 await button(desk,'撤销拒绝').waitFor();
 await button(desk,'撤销上一步').click();
 await desk.getByText(/已合并/).waitFor();
 await button(desk,'撤销上一步').click();
 assert.ok(await save.isDisabled());
 const upload=data=>desk.locator('input[type=file]').setInputFiles({name:'review.json',mimeType:'application/json',buffer:Buffer.from(data)});
 await upload('{}');await desk.getByRole('alert').waitFor();
 await upload(file);
 await desk.getByText(/从候选文件导入/).waitFor();
 await button(desk,'拒绝建议').click();await button(desk,'撤销拒绝').click();
 for(const [label,text] of [['甲章规范名','加权平均值'],['乙章规范名','库存成本'],['定义','按权重求平均。'],['别名（逗号分隔）','加权均值，weighted mean'],['适用条件','总权重非零'],['反例','所有权重均为零']]){
  await desk.getByLabel(label,{exact:true}).fill(text);
 }
 await button(desk,'确认先修').click();
 await desk.getByText(/已设先修/).waitFor();
 assert.ok((await snapshot()).guard);
 page.once('dialog',d=>d.dismiss());
 await button(desk,'返回图谱').click();
 assert.ok(await desk.isVisible());
 await save.click();await launch.waitFor();
 const saved=await snapshot();
 assert.deepEqual(saved.review.declined,[]);
 assert.deepEqual(saved.review.points[0].aliases,['加权均值','weighted mean']);
 assert.equal(saved.review.points[0].conditions,'总权重非零');
 assert.equal(saved.review.points[0].counterexample,'所有权重均为零');
 assert.equal(saved.graph.entities[0].description,'按权重求平均。');
 assert.equal(saved.graph.entities[0].id,'manual');
 assert.equal(saved.graph.relations.length,1);
 const plans=await page.evaluate(()=>window.app.studentPlan());
 assert.equal(plans.length,2);
 assert.deepEqual(plans[0].input.course,plans[1].input.course);
 for(const plan of plans){
  assert.deepEqual(plan.reviewed.prerequisites,[[1,3]]);
  assert.ok(plan.input.course.links.some(([a,b,k])=>a===1&&b===3&&k==='requires'));
  assert.doesNotMatch(JSON.stringify(plan.input),/weighted mean|所有权重均为零|按权重求平均|manual/);
 }
 assert.equal(saved.graph.relations[0].relation,'先修');
 assert.ok(!saved.guard);
 await page.setViewportSize({width:360,height:720});
 await open();await button(desk,'读取教材').click();await pick.waitFor();
 // Reading the files again must not turn the saved decision into a citation.
 assert.equal(await pick.locator('option[value=links]').textContent(),originalCitations);
 await desk.getByText(/已设先修/).waitFor();
 assert.equal(await desk.getByLabel('甲章规范名').inputValue(),'加权平均值');
 assert.ok(await desk.evaluate(el=>Array.from(el.querySelectorAll('.str-scroll,.str-footer,.str-main')).every(x=>x.scrollWidth<=x.clientWidth+1)));
 await desk.getByLabel('定义',{exact:true}).fill('新版定义');
 await button(desk,'应用知识点编辑').click();
 await render('S001');
 assert.equal(await desk.count(),0);assert.equal(await launch.count(),0);
 await render();await open();await button(desk,'读取教材').click();await pick.waitFor();
 assert.equal(await desk.getByLabel('定义',{exact:true}).inputValue(),'按权重求平均。');
 await page.evaluate(()=>window.app.replace());
 assert.equal(await desk.count(),0);
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 console.log('Teacher graph review passed: local reading, evidence, import, draft, persistence, phone and revocation.');
}catch(error){
 if(page)console.error(errors,external,(await page.locator('body').innerText()).slice(-1200));
 throw error;
}finally{await browser?.close();await server.close();await cache.close()}
