import {isBrowserShard} from './browser-reaper.mjs';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {courseSample} from './studio-course-cases.mjs';
import {markdownInline,coursePosition} from '../src/studio-course-markdown.ts';
import {studioBrowserCache,studioReactDeps} from './studio-browser-cache.mjs';

// Shards always use synthetic chapters, even on a machine with the optional
// model installed. A direct, provisioned run still checks the paired books.
const runtime='/studio-vectors/transformers.min.js';
const provisioned=!isBrowserShard()&&existsSync('public'+runtime);
async function cases(){
 if(!provisioned)return {combined:{
  chapters:[
   {id:1,part:1,material:'导论.pdf',section:'损失函数',focus:'计算误差'},
   {id:2,part:1,material:'练习.pdf',section:'参数更新',focus:'按梯度更新参数'}
  ],terms:[],links:[{from:1,to:2,kind:'requires',evidence:'更新参数前计算损失函数。'}],repeats:[]
 }};
 const book=JSON.parse(await readFile('local-data/studio-semantic-books/paired.json','utf8'));
 const sample=sources=>courseSample({...book,sources,sampling:{course:true,semantic:true}}).courseIndex;
 const combined=sample(book.sources),single=sample(book.sources.filter(s=>s.material===book.sources[0].material));
 assert.equal(combined.chapters.length,12);
 assert.equal(single.chapters.length,5);
 assert.equal(new Set(combined.chapters.map(c=>c.material)).size,2);
 return {combined,single};
}
const {combined,single}=await cases();
const screenshot='local-data/studio-semantic-graph.png';
const cache=await studioBrowserCache(),entry='/studio-vector-panel-fixture.js';
const server=await createServer({configFile:false,envFile:false,publicDir:provisioned?'public':false,cacheDir:cache.cacheDir,logLevel:'error',
 // The fixture already enumerates the React dependencies. Disable
 // discovery so an on-demand optimizer cannot outlive the short offline test.
 esbuild:{jsx:'automatic'},optimizeDeps:{...studioReactDeps('src/studio-course-view.tsx'),
  include:[...studioReactDeps().include,'react/jsx-dev-runtime'],noDiscovery:true},
 server:{host:'127.0.0.1',port:0,hmr:false,ws:false,watch:null,
  headers:{'Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'"}},
 plugins:[{name:'studio-vector-panel',resolveId(id){if(id===entry)return id},load(id){
  if(id===entry)return [
   "import {createElement} from 'react';",
   "import {createRoot} from 'react-dom/client';",
   "import {flushSync} from 'react-dom';",
   "import {StudioCourseView} from '/src/studio-course-view.tsx';",
   "import '/src/style.css';",
   "import '/src/studio.css';",
   "const root=createRoot(document.querySelector('main'));",
   'export function show(index){',
   ' flushSync(()=>root.render(createElement(StudioCourseView,{index,part:0,available:index.chapters.length,allowed:()=>true})));',
   '}'
  ].join('\n');
 }}]});
const button=(root,name)=>root.getByRole('button',{name,exact:true});
let browser;
const release=Promise.withResolvers();
async function checkPanel(){
try{
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1360,height:980},deviceScaleFactor:1.5});
 const page=await context.newPage(),errors=[],foreign=[],assets=new Set(),missing=[];
 const loading=Promise.withResolvers();
 let hold=true;
 page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/')){
   foreign.push(url.origin+url.pathname);
   return route.abort();
  }
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:
   '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Studio</title><body><main style="margin:0 auto;max-width:1240px;width:96%"></main></body></html>'});
  if(url.pathname.startsWith('/studio-vectors/')){
   assets.add(url.pathname);
   if(!provisioned){
    missing.push(url.pathname);
    return route.fulfill({status:404,body:'Not found'});
   }
  }
  // Pause the first actual load so cancel is deterministic on fast machines.
  if(hold&&url.pathname===runtime){
   hold=false;loading.resolve();
   await release.promise;
   return route.abort();
  }
  return route.continue();
 });
 await page.goto(origin+'/fixture');
 const render=index=>page.evaluate(async({entry,index})=>(await import(entry)).show(index),{entry,index});
 const course=page.locator('.studio-course-outline');
 const graph=course.getByRole('region',{name:'课程知识图谱'});
 const search=button(course,'查找语义相近章节');
 const suggestions=graph.getByRole('button',{name:/关系建议 · 待核实 \d+/});
 const review=graph.locator('.studio-semantic-review');
 const select=graph.getByRole('combobox',{name:'定位图谱节点'});
 const download=async()=>{
  const [file]=await Promise.all([page.waitForEvent('download'),button(course,'下载全课程大纲 Markdown').click()]);
  assert.ok(file.suggestedFilename().endsWith('.md'));
  return readFile(await file.path(),'utf8');
 };
 await render(combined);
 await course.locator(':scope > summary').click();
 await button(course,'课程知识图谱').click();
 await search.waitFor();
 assert.equal(assets.size,0,'Opening the local graph must not start model inference');
 const status=course.locator('.studio-course-export [role="status"]');
 if(!provisioned){
  await search.click();
  await status.waitFor();
  assert.match(await status.innerText(),/本机向量模型不可用，仍可查阅术语和章节关系/);
  await search.waitFor();
  assert.deepEqual(missing,[runtime]);
  assert.equal(await suggestions.count(),0);
  await graph.getByRole('searchbox').fill('参数更新');
  assert.equal(await select.locator('option').count(),1);
  assert.match(await select.innerText(),/参数更新/);
  const text=await download();
  assert.ok(text.includes('参数更新')&&!text.includes('本机向量余弦相似度'));
  await button(graph,'查看章节').click();
  await course.locator('.studio-course-topic:focus').filter({hasText:'参数更新'}).waitFor();
  assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);
  console.log('Offline panel passed. A missing local model leaves filtering, export and chapter navigation available.');
  return;
 }
 const [worker]=await Promise.all([page.waitForEvent('worker'),search.click()]);
 await Promise.race([loading.promise,page.waitForTimeout(30000).then(()=>{throw Error('Local model did not start loading')})]);
 const cancel=course.getByRole('button',{name:/取消检索/});
 await Promise.all([worker.waitForEvent('close'),cancel.click()]);
 release.resolve();
 await search.waitFor();
 assert.deepEqual(combined.inferred.map(t=>[t.from,t.to]),[[6,7],[5,11]]);
 assert.equal(await suggestions.innerText(),'关系建议 · 待核实 2');
 assert.ok(!(await download()).includes('本机向量余弦相似度'));

 await search.click();
 await status.waitFor({timeout:150000});
 const message=await status.innerText();
 assert.match(message,/本机检索完成/);
 const count=Number(message.match(/\d+$/)?.[0]);
 assert.ok(count>0&&count<=12,message);
 for(const file of ['transformers.min.js','ort-wasm-simd-threaded.jsep.wasm','model/tokenizer.json','model/onnx/model_quantized.onnx'])
  assert.ok(assets.has('/studio-vectors/'+file),'Missing real local asset '+file);
 await suggestions.click();
 assert.equal(await select.locator('option').count(),count);
 const seen=new Set();
 let cross=0,chosen;
 for(let i=0;i<count;i++){
  await select.selectOption({index:i});
  await review.getByText('关系建议 · 待核实',{exact:true}).waitFor();
  const note=await review.locator('p').first().innerText();
  if(i<combined.inferred.length){
   const row=combined.inferred[i];
   assert.equal(note,row.reason);
   assert.deepEqual(await review.locator('blockquote').allTextContents(),[row.left,row.right]);
   assert.match(await review.innerText(),/隐含先修/);
   continue;
  }
  assert.match(note,/本机向量余弦相似度 \d\.\d{3} · 仅供对照，不代表同义或先修。/);
  const names=await review.locator('.studio-semantic-source b').allTextContents();
  assert.equal(names.length,2);
  const [a,b]=names.map(name=>combined.chapters.find(c=>c.section===name));
  assert.ok(a&&b&&a.id!==b.id);
  assert.deepEqual(await review.locator('blockquote').allTextContents(),[a.focus||a.section,b.focus||b.section]);
  assert.deepEqual(await review.locator('button small').allTextContents(),[a.material,b.material]);
  const key=[a.id,b.id].sort((x,y)=>x-y).join('-');
  assert.ok(!seen.has(key));seen.add(key);
  if(a.material!==b.material)cross++;
  if(key==='5-12')chosen={i,a,b,note};
 }
 assert.ok(cross>0&&chosen,'Expected a cross-textbook classification metrics comparison');
 await select.selectOption({index:chosen.i});
 const canvas=graph.locator('svg.kg-map');
 await canvas.locator('.kg-node[data-kind="关键词"][aria-pressed=true]').waitFor();
 assert.ok(await canvas.locator('.kg-line.is-linked').count()>=2);
 const fits=()=>course.evaluate(el=>[document.documentElement,el,el.querySelector('.studio-semantic'),el.querySelector('.studio-semantic-detail')]
  .every(node=>node.getBoundingClientRect().right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1));
 assert.ok(await fits(),'Desktop layout overflow');
 const sources=await review.locator('.studio-semantic-source button').evaluateAll(buttons=>buttons.map(button=>{
  const box=button.closest('.studio-semantic-detail').getBoundingClientRect(),rect=button.getBoundingClientRect();
  return {visible:rect.top>=box.top&&rect.bottom<=box.bottom+1,stacked:getComputedStyle(button).display==='block'};
 }));
 assert.deepEqual(sources,[{visible:true,stacked:true},{visible:true,stacked:true}]);
 await course.screenshot({path:screenshot,animations:'disabled'});
 const text=await download();
 assert.match(text,/## 关系建议 · 待核实/);
 assert.equal(text.match(/本机向量余弦相似度/g)?.length,count-combined.inferred.length);
 const suggestion=text.split('### 相关概念 · '+markdownInline(chosen.note))[1]?.split('\n### ')[0];
 for(const chapter of [chosen.a,chosen.b]){
  assert.ok(suggestion?.includes('['+coursePosition(chapter)+']'));
  for(const field of ['material','section','focus'])assert.ok(suggestion.includes(markdownInline(chapter[field])));
 }
 await page.setViewportSize({width:390,height:844});
 await page.waitForFunction(()=>document.querySelectorAll('.studio-semantic .kg-node').length<=7);
 assert.ok(await fits(),'Mobile layout overflow');
 await review.getByText(chosen.note,{exact:true}).waitFor();
 await button(graph,'放大图谱').click();
 await button(graph,'适应画布').click();

 // Update props in the same mounted component. No reload or explicit reset
 // may mask a previous textbook's suggested pairs or evidence.
 await render(single);
 await search.waitFor();
 await status.waitFor({state:'hidden'});
 assert.equal(await suggestions.count(),0);
 assert.equal(await review.count(),0);
 const replacement=await download();
 assert.ok(!replacement.includes('本机向量余弦相似度')&&!replacement.includes(chosen.b.material));
 assert.ok(replacement.includes(single.chapters[0].material));
 assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);
 console.log('Local vector panel passed',{chapters:combined.chapters.length,count,cross,pairs:[...seen],screenshot});
}finally{
 release.resolve();
 await browser?.close();await server.close();await cache.close();
}
}
await checkPanel();
