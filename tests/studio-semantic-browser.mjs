import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {studioBrowserCache,studioReactDeps} from './studio-browser-cache.mjs';

// The production preview and saved-artifact views share a private index.
// Reopen a serialized fixture without a gateway, browser session or API key.
const entry='/studio-semantic-fixture.js',cache=await studioBrowserCache();
const server=await createServer({configFile:false,envFile:false,cacheDir:cache.cacheDir,logLevel:'error',
 esbuild:{jsx:'automatic'},optimizeDeps:studioReactDeps('src/studio-outline-view.tsx'),
 server:{host:'127.0.0.1',port:0,hmr:false,ws:false,watch:null},
 plugins:[{name:'studio-semantic-fixture',resolveId(id){if(id===entry)return id},load(id){
  if(id===entry)return `
   import {createElement as el} from 'react';
   import {createRoot} from 'react-dom/client';
   import {flushSync} from 'react-dom';
   import {OutlinePartSelector,OutlineDetails} from '/src/studio-outline-view.tsx';
   import '/src/studio.css';
   const root=createRoot(document.querySelector('main'));
   export function render({mode,output}){
    const coverage=output.coverage;
    const preview={part:0,ranges:[],data:{courseIndex:coverage.courseIndex,coverage}};
    flushSync(()=>root.render(mode==='preview'?el(OutlinePartSelector,{preview}):el(OutlineDetails,{key:mode,output,allowed:()=>true})));
   }`;
 }}]});
const chapters=['斜率与方向','损失函数','参数更新'].map((section,i)=>({id:i+1,part:1,section,
 material:i===2?'实训手册.pdf':'统计导论.docx',focus:'章节重点 '+section}));
const left='梯度指向函数增长最快的方向。',right='使用 gradient 计算参数更新量。';
const term={name:'梯度',aliases:['gradient','GD'],mentions:[
 {chapter:1,term:'梯度',evidence:left},{chapter:3,term:'gradient',evidence:right}
]};
const index={chapters,terms:[term],links:[{from:1,to:2,kind:'requires',evidence:'学习损失函数需要先掌握斜率。'}],repeats:[]};
const semantic=['infer','same','related'].map(kind=>({from:1,to:3,kind,left,right,term:'梯度',other:'参数更新',
 reason:kind==='related'?'向量相近不等于同义。':'模型推测两处概念可能相连。'}));
const output={kind:'思维导图',cards:[],outline:[],nodes:[],semantic,
 coverage:{totalChunks:3,sentChunks:3,sectionCount:3,files:[],courseIndex:index}};
const button=(root,name)=>root.getByRole('button',{name,exact:true});
let browser;
try{
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage({viewport:{width:1060,height:850}}),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400&&r.request().resourceType()==='script')errors.push(r.status()+' '+r.url())});
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/')){external.push(url.pathname);return route.abort()}
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
  return route.continue();
 });
 await page.goto(origin+'/fixture');
 const graph=page.getByRole('region',{name:'课程知识图谱'}),svg=graph.locator('svg.kg-map');
 const search=graph.getByRole('searchbox'),detail=graph.locator('.studio-semantic-detail');
 const kind=graph.getByRole('combobox',{name:'图谱类别'}),picker=graph.getByRole('combobox',{name:'定位图谱节点'});
 async function render(mode,value){
  await page.evaluate(async({entry,mode,value})=>{
   if(value)localStorage.setItem('fixture',JSON.stringify(value));
   (await import(entry)).render({mode,output:JSON.parse(localStorage.getItem('fixture'))});
  },{entry,mode,value});
  assert.deepEqual(errors,[]);
  if(mode==='cloud')return;
  assert.equal(await page.locator('.studio-course-outline > summary').count(),1,'Missing course after synchronous render');
  await page.locator('.studio-course-outline > summary').click();
  await button(page,'课程知识图谱').click();
  await svg.waitFor();
 }
 await render('preview',output);
 assert.equal(await svg.locator('.kg-node').count(),4);
 assert.equal(await svg.locator('.kg-line').count(),2);
 assert.equal(await svg.locator('[data-relation="先修"]').count(),1);
 assert.equal(await kind.locator('option[value="关键词"]').count(),0);
 await search.fill('ｇｄ');
 assert.equal(await picker.locator('option').count(),1);
 assert.match(await detail.innerText(),/gradient、GD/);
 for(const value of [left,right,'统计导论.docx','实训手册.pdf'])assert.ok((await detail.innerText()).includes(value));
 await search.fill('不存在的术语');
 await graph.getByRole('status').waitFor();
 await search.fill('gradient');
 await button(svg,'损失函数').press('Enter');
 await detail.getByText('学习损失函数需要先掌握斜率。',{exact:false}).waitFor();
 await button(svg,'梯度').click();
 await detail.getByRole('button',{name:/参数更新/}).click();
 await page.locator('.studio-course-topic:focus').filter({hasText:'参数更新'}).waitFor();

 await page.reload();
 await page.setViewportSize({width:390,height:844});
 await render('saved');
 await button(graph,'关系建议 · 待核实 3').click();
 await detail.getByText('证据复核',{exact:true}).waitFor();
 const [file]=await Promise.all([page.waitForEvent('download'),button(page,'导出待复核关系').click()]);
 const raw=await readFile(await file.path(),'utf8');
 assert.deepEqual(JSON.parse(raw).candidates,[[1,3,'infer'],[1,3,'same'],[1,3,'related']]);
 assert.doesNotMatch(raw,/统计导论|梯度|实训手册|个人任务/);
 assert.equal(await kind.inputValue(),'关键词');
 assert.equal(await picker.locator('option').count(),3);
 await detail.getByText('模型建议 · 待核实',{exact:true}).waitFor();
 assert.match(await detail.innerText(),/隐含先修 · 梯度 → 参数更新/);
 for(const value of [left,right,semantic[0].reason])assert.ok((await detail.innerText()).includes(value));
 // One document-backed arrow only. Suggested links are not prerequisites.
 assert.equal(await svg.locator('[data-relation="先修"]').count(),1);
 assert.ok(await graph.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().right<=innerWidth+1));
 await picker.selectOption({index:1});
 assert.match(await detail.innerText(),/可能同义/);
 await picker.selectOption({index:2});
 assert.match(await detail.innerText(),/向量相近不等于同义/);
 await search.fill('梯度');
 assert.equal(await picker.locator('option').count(),3);
 await button(graph,'放大图谱').click();
 await button(graph,'适应画布').click();
 await render('cloud',{...output,coverage:{...output.coverage,courseIndex:undefined}});
 assert.equal(await button(page,'课程知识图谱').count(),0);
 assert.ok(!(await page.locator('main').innerText()).includes(left));

 const terms=Array.from({length:400},(_,i)=>({...term,name:'主题 '+i,aliases:['专属代称'+i]}));
 await render('large',{...output,coverage:{...output.coverage,courseIndex:{...index,terms}}});
 assert.ok(await svg.locator('.kg-node').count()<=7);
 assert.equal(await picker.locator('option').count(),24);
 await search.fill('专属代称399');
 await detail.getByRole('heading',{name:'主题 399'}).waitFor();
 assert.deepEqual(errors,[]);
 assert.deepEqual(external,[]);
 console.log('Studio private graph preview, aliases, sources, suggestions, mobile layout and bounded search passed');
}finally{await browser?.close();await server.close();await cache.close()}
