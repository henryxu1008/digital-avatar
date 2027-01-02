import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {studioBrowserCache} from './studio-browser-cache.mjs';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {waitForStored} from './persisted-store.mjs';

const nodes=[
 {topic:'K1',heading:'智能体工作流程',text:'智能体通过感知环境、规划任务、调用工具并检查结果完成目标。'},
 {topic:'K2',heading:'规划与行动',text:'智能体感知环境之后规划任务。'},
 {topic:'K3',heading:'工具调用',text:'调用工具后还需要检查结果。'},
 {topic:'K4',heading:'工程实践',text:'权限校验、任务回执和人工确认是实践中的关键环节。'}
];
const slides=[
 {topic:'K1',type:'objective',heading:'认识智能体',bullets:['说明智能体如何完成目标','理解检查结果的作用']},
 {topic:'K2',type:'concept',heading:'从感知到规划',bullets:['感知环境','根据目标规划任务']},
 {topic:'K3',type:'example',heading:'调用工具的例子',bullets:['调用工具执行任务','检查工具返回的结果']},
 {topic:'K4',type:'summary',heading:'两组任务回执的人工复核率',bullets:['甲组：42%','乙组：57%']}
];
const bookName='智能体实践教材.docx',chapters=Array.from({length:25},(_,i)=>i===2?'Embedding':'流程模块 '+(i+1));
const chapterEvidence={12:'本章以《流程模块 1》为基础。',13:'练习细节参见《流程模块 2》。'};
function textbook(){
 // The chapter names carry no textual markers. Splitting depends on
 // preserving the original DOCX heading styles during source selection.
 const body=chapters.map((name,i)=>'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>'+name+'</w:t></w:r></w:p>'+
  '<w:p><w:r><w:t>'+nodes[0].text+'</w:t></w:r></w:p>'+
  '<w:p><w:r><w:t>'+nodes[3].text+'任务回执的人工复核率：甲组：42%，乙组：57%。</w:t></w:r></w:p>'+
  (chapterEvidence[i]?'<w:p><w:r><w:t>'+chapterEvidence[i]+'</w:t></w:r></w:p>':'')+
  (i===12?'<w:p><w:r><w:t>提取文本的向量表示时会用到 Embedding 模型。</w:t></w:r></w:p>':'')).join('');
 return Array.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>')}));
}
async function seedCourse(page,origin,store){
 // Add the comparison to the actual DOCX before import. A gateway-only
 // edit would bypass the source sampler and invalidate the evidence check.
 const fixture=origin+'/studio-outline-fixture';
 await page.route(fixture,route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
 await page.goto(fixture);
 const course=store.courses[0],name=course.materials.find(m=>m.endsWith('.docx'));
 const bytes=await page.evaluate(async asset=>{
  const {loadCourseFile}=await import('/src/course-files.ts');
  const {blob}=await loadCourseFile(asset);
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
 },course.materialAssets[name]);
 const doc=unzipSync(Uint8Array.from(bytes)),file='word/document.xml';
 doc[file]=strToU8(strFromU8(doc[file]).replace('关键环节。','关键环节。任务回执的人工复核率：甲组：42%，乙组：57%。'));
 return page.evaluate(async({key,session,store,name,bytes,bookName,book})=>{
  const {prepareCourseFile,releaseCourseFile}=await import('/src/course-files.ts');
  const asset=await prepareCourseFile(new File([Uint8Array.from(bytes)],name));
  const long=await prepareCourseFile(new File([Uint8Array.from(book)],bookName));
  const course=store.courses[0];
  course.materialAssets[name]=asset;
  course.materials.push(bookName);
  course.materialAssets[bookName]=long;
  localStorage.setItem(key,JSON.stringify(store));
  sessionStorage.setItem(session,'S001');
  sessionStorage.setItem('course-workbench:S001',JSON.stringify({courseId:course.id,mode:'课堂答疑',sources:[name]}));
  releaseCourseFile(asset);
  releaseCourseFile(long);
  return long;
 },{key:STORE_KEY,session:SESSION_KEY,store,name,bytes:Array.from(zipSync(doc)),bookName,book:textbook()});
}
function makeOutline(source){
 const [,workflow,practice]=source.text.split('\n');
 // Keep the plan distinguishable from both renderings. Reconstructing it
 // from the visible node headings must fail the second request assertion.
 return ['目标与流程','任务规划','执行与检查','实践要点'].map((heading,i)=>({
  id:'K'+(i+1),parent:[null,'K1','K2','K1'][i],heading,text:nodes[i].text,
  source:source.id,evidence:i===3?practice:workflow
 }));
}

const button=(root,name)=>root.getByRole('button',{name,exact:true});
async function courseOutline(surface,selector){
 const course=surface.locator('.studio-course-outline');
 const summary=course.locator(':scope > summary');
 await summary.filter({hasText:'全课程大纲 · 25 章 · 3 册'}).click();
 const topics=course.locator('.studio-course-topic');
 assert.equal(await topics.count(),12);
 if(selector){
  await button(course,'下一册').click();
  assert.equal(await selector.inputValue(),'0','Browsing must not silently change the generation range');
 }else assert.equal(await button(course,'设为生成范围').count(),0);
 await course.getByText('上一册末章 · '+chapters[11],{exact:true}).waitFor();
 await course.getByText('下一册首章 · '+chapters[24],{exact:true}).waitFor();
 const links=course.locator('.studio-course-body'),first=topics.first();
 await first.getByText('第2册第1项',{exact:true}).waitFor();
 await first.focus();
 await first.press('Enter');
 await links.getByText('本章重点',{exact:true}).waitFor();
 await links.getByText('重复回顾 · 首讲',{exact:true}).waitFor();
 await links.getByText('共同概念',{exact:true}).waitFor();
 await links.getByText('「Embedding」',{exact:true}).waitFor();
 assert.equal(await links.locator('[data-kind=requires]').count(),1);
 if(selector){
  await links.getByText('共同概念',{exact:true}).scrollIntoViewIfNeeded();
  assert.ok(await course.evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&
   [el,el.querySelector('.studio-course-pages')].every(n=>n.scrollWidth<=n.clientWidth+1)));
  const previous=await selector.page().evaluate(key=>{
   const id=sessionStorage.getItem(key);sessionStorage.removeItem(key);return id;
  },SESSION_KEY);
  await button(course,'下载全课程大纲 Markdown').click();
  await course.getByRole('alert').filter({hasText:'原资料已不可访问'}).waitFor();
  await selector.page().evaluate(({key,id})=>sessionStorage.setItem(key,id),{key:SESSION_KEY,id:previous});
 }
 const md=(await download(surface.page(),course,'下载全课程大纲 Markdown','.md')).toString('utf8');
 assert.equal(md.match(/^### 第\d+册第\d+项$/gm)?.length,25);
 assert.equal(md.match(/^## 第\d+册$/gm)?.length,3);
 assert.ok(md.includes('### 第2册第1项\n\n- 章节：'+chapters[12]+'\n- 资料：'+bookName));
 assert.ok(md.includes('- 先修章节：[第1册第1项](#第1册第1项)'));
 assert.ok(md.includes('- 本章引用：[第1册第2项](#第1册第2项)'));
 assert.ok(md.includes('- 重复回顾 · 首讲：[第1册第1项]'));
 assert.ok(md.includes('- 共同概念「Embedding」：[第1册第3项]'));
 assert.ok(md.includes('- 依据（第2册第1项）：'+chapterEvidence[12]));
 assert.ok(md.includes('- 本章重点：')&&md.includes(chapters[24]));
 for(const [i,kind,caption] of [[0,'requires','先修章节'],[1,'reference','本章引用']]){
  if(i)await topics.nth(i).click();
  const connection=links.locator('strong[data-kind="'+kind+'"]').locator('..');
  await connection.getByText(caption,{exact:true}).waitFor();
  await connection.locator('summary').click();
  assert.ok((await connection.locator('blockquote').innerText()).includes(chapterEvidence[12+i]));
  assert.equal(await connection.locator('cite').innerText(),bookName+' · '+chapters[12+i]);
 }
 assert.equal(await links.locator('[data-kind=requires]').count(),0);
 const target=links.locator('.studio-course-link').filter({hasText:'本章引用'}).getByRole('button');
 assert.ok((await target.innerText()).includes(bookName));
 await target.click();
 await links.getByText('引用本章',{exact:true}).waitFor();
 await course.locator('.studio-course-topic:focus').filter({hasText:chapters[1]}).waitFor();
 if(selector){
  await button(course,'下一册').click();
  await button(course,'设为生成范围').click();
  assert.equal(await selector.inputValue(),'2');
 }else await summary.click();
}
// Wait for the runner's final write, then read the actual IndexedDB row.
// A snapshot that exists only in the localStorage journal is insufficient.
async function storedTask(page,id){
 return page.evaluate(async({key,id})=>{
  await navigator.locks.request('studio:S001',{signal:AbortSignal.timeout(30000)},()=>{});
  const {space}=JSON.parse(localStorage.getItem(key)).__learning;
  const {useTable}=await import('/src/history-storage.ts');
  const {get}=await import('/node_modules/idb-keyval/dist/index.js');
  const row=await get([space,'task:'+JSON.stringify(['S001',id])],useTable);
  return row?.value;
 },{key:STORE_KEY,id});
}
async function download(page,dialog,label,suffix){
 const control=button(dialog,label);
 await control.waitFor();
 const [file]=await Promise.all([page.waitForEvent('download').catch(error=>{
  throw new Error('Download did not start for '+label,{cause:error});
 }),control.click()]);
 assert.ok(file.suggestedFilename().endsWith(suffix),file.suggestedFilename());
 return readFile(await file.path());
}
const mapSelector='svg.studio-map[aria-label="思维导图画布"]';
async function checkMapFrame(dialog){
 // Check the initial geometry before any export click can scroll a clipped
 // shell or hide an overlap between the SVG and its neighboring controls.
 const bounds=await dialog.locator('.studio-map-shell').evaluate(shell=>{
  const box=el=>el.getBoundingClientRect().toJSON();
  return {shell:box(shell),canvas:box(shell.querySelector('svg.studio-map')),
   zoom:box(shell.querySelector('.studio-map-controls')),
   footer:box(shell.querySelector('.studio-map-footer')),
   files:Array.from(shell.querySelectorAll('.studio-map-files button'),box)};
 });
 const {shell,canvas,zoom,footer,files}=bounds;
 assert.ok(canvas.bottom<=zoom.top+1&&zoom.bottom<=footer.top+1,JSON.stringify(bounds));
 assert.equal(files.length,3);
 for(const box of [canvas,zoom,footer,...files]){
  assert.ok(box.width>0&&box.height>0&&box.top>=shell.top-1&&box.bottom<=shell.bottom+1&&
   box.left>=shell.left-1&&box.right<=shell.right+1,JSON.stringify(bounds));
 }
}
async function checkLayout(dialog,axis){
 const canvas=dialog.locator(mapSelector);
 const boxes=await Promise.all(nodes.map(n=>button(canvas,n.heading).boundingBox()));
 const frame=await canvas.boundingBox();
 assert.equal(await canvas.locator('.studio-map-layer path').count(),nodes.length-1);
 for(const box of boxes){
  assert.ok(box&&box.width>0&&box.height>0);
  assert.ok(box.x>=frame.x-1&&box.y>=frame.y-1&&
   box.x+box.width<=frame.x+frame.width+1&&box.y+box.height<=frame.y+frame.height+1,
   'Fit should keep every node inside the canvas');
 }
 const pairs=axis==='center'?[[3,0],[0,1],[1,2]]:[[0,1],[1,2],[0,3]];
 if(axis==='center')axis='x';
 for(const [parent,child] of pairs){
  const extent=axis==='x'?'width':'height';
  assert.ok(boxes[parent][axis]+boxes[parent][extent]<=boxes[child][axis],
   'Separate parent and child along '+axis);
 }
}
async function checkMap(dialog,source,axis='x'){
 const canvas=dialog.locator(mapSelector),detail=dialog.locator('.studio-map-detail');
 const node=i=>button(canvas,nodes[i].heading);
 await node(2).waitFor();
 await checkMapFrame(dialog);
 await button(dialog,'适应画布').click();
 await checkLayout(dialog,axis);
 await node(1).click();
 await detail.getByText(nodes[1].text,{exact:true}).waitFor();
 const description=await detail.innerText();
 for(const text of [makeOutline(source)[1].evidence,source.material,source.section])
  assert.ok(description.includes(text),'Missing map citation: '+text);
 assert.ok(await node(2).isVisible(),'Selecting a branch must not collapse it');
 await button(detail,'收起分支').click();
 await node(2).waitFor({state:'hidden'});
 await node(3).waitFor();
 await button(detail,'展开分支').click();
 await node(2).waitFor();
 await button(dialog,'收起全部').click();
 await node(1).waitFor({state:'hidden'});
 await dialog.getByRole('combobox',{name:'定位节点'}).selectOption('2');
 await node(1).waitFor();
 await node(2).waitFor();
 await detail.getByText(nodes[2].text,{exact:true}).waitFor();
 await button(dialog,'收起全部').click();
 await button(dialog,'展开全部').click();
 await node(2).waitFor();
 await node(3).waitFor();
}
async function checkMapKeyboard(page,dialog){
 const canvas=dialog.locator(mapSelector);
 const node=i=>button(canvas,nodes[i].heading);
 async function selected(i){
  await dialog.locator('.studio-map-detail').getByRole('heading',{name:nodes[i].heading,exact:true}).waitFor();
  assert.equal(await node(i).getAttribute('aria-pressed'),'true');
  assert.ok(await node(i).evaluate(el=>document.activeElement===el));
 }
 await node(1).press('Enter');
 await selected(1);
 await page.keyboard.press('Minus');
 await node(2).waitFor({state:'hidden'});
 assert.equal(await node(1).getAttribute('aria-expanded'),'false');
 await page.keyboard.press('Shift+Equal');
 await node(2).waitFor();
 assert.equal(await node(1).getAttribute('aria-expanded'),'true');
 for(const [key,i] of [['ArrowRight',2],['End',3],['Home',0],['ArrowDown',1],['ArrowUp',0]]){
  await page.keyboard.press(key);
  await selected(i);
 }
 await node(3).press('Space');
 await selected(3);
}
async function checkNodeDrag(page,dialog){
 const canvas=dialog.locator(mapSelector),leaf=button(canvas,nodes[2].heading);
 const geometry=()=>canvas.evaluate(svg=>({
  positions:Array.from(svg.querySelectorAll('g[role="button"]'),el=>el.getAttribute('transform')),
  paths:Array.from(svg.querySelectorAll('path'),el=>el.getAttribute('d'))
 }));
 const before=await geometry();
 await leaf.hover();
 const box=await leaf.boundingBox();
 await page.mouse.down();
 await page.mouse.move(box.x+box.width/2-25,box.y+box.height/2+32,{steps:5});
 await page.mouse.up();
 const reset=button(dialog,'重置节点位置');
 await reset.waitFor();
 const after=await geometry();
 assert.deepEqual(after.positions.map((value,i)=>value!==before.positions[i]),[false,false,true,false]);
 assert.equal(after.paths.filter((value,i)=>value!==before.paths[i]).length,1);
 await reset.click();
 await reset.waitFor({state:'hidden'});
 assert.deepEqual(await geometry(),before);
}
async function checkMapControls(page,dialog){
 const canvas=dialog.locator(mapSelector),layer=canvas.locator(':scope > g.studio-map-layer');
 const matrix=()=>layer.evaluate(el=>{
  const {a,e,f}=el.getCTM();
  return {scale:a,x:e,y:f};
 });
 await button(dialog,'适应画布').click();
 const before=await matrix();
 await button(dialog,'放大').click();
 const larger=await matrix();
 assert.ok(larger.scale>before.scale);
 await button(dialog,'缩小').click();
 assert.ok((await matrix()).scale<larger.scale);
 await button(dialog,'适应画布').click();
 await canvas.hover({position:{x:12,y:12}});
 await page.mouse.wheel(0,-120);
 await page.waitForFunction(({selector,scale})=>document.querySelector(selector)?.getCTM().a>scale,
  {selector:mapSelector+' > g.studio-map-layer',scale:before.scale});
 const zoomed=await matrix(),frame=await canvas.boundingBox();
 await page.mouse.down();
 await page.mouse.move(frame.x+58,frame.y+39,{steps:5});
 await page.mouse.up();
 const panned=await matrix();
 assert.ok(Math.hypot(panned.x-zoomed.x,panned.y-zoomed.y)>10,'Dragging should move the map');
 await button(dialog,'适应画布').click();
 const fitted=await matrix();
 assert.ok(Math.abs(fitted.scale-before.scale)<0.01&&Math.hypot(fitted.x-before.x,fitted.y-before.y)<1);
 await button(dialog,'切换纵向布局').click();
 await button(dialog,'适应画布').click();
 await checkLayout(dialog,'y');
 await button(dialog,'切换横向布局').click();
 await button(dialog,'中心布局').click();
 await checkLayout(dialog,'center');
 await button(dialog,'中心布局').click();
 await checkLayout(dialog,'x');
 await checkNodeDrag(page,dialog);
 await button(dialog,'全屏查看').click();
 await button(page,'退出全屏').waitFor();
 await checkMapFrame(dialog);
 await dialog.locator('.studio-map-detail .wb-citation').click();
 const documentViewer=page.getByRole('dialog',{name:'课程资料预览'});
 await documentViewer.waitFor();
 await page.keyboard.press('Escape');
 await documentViewer.waitFor({state:'hidden'});
 await button(page,'退出全屏').waitFor();
 await page.keyboard.press('Escape');
 await button(dialog,'全屏查看').waitFor();
 await dialog.waitFor();
}
async function checkMapDownloads(page,dialog){
 // Export while the only visible node is the root. All files must retain
 // the complete tree independently of collapse state and current zoom.
 await button(dialog,'收起全部').click();
 const canvas=dialog.locator(mapSelector);
 await button(canvas,nodes[1].heading).waitFor({state:'hidden'});
 await button(dialog,'放大').click();
 for(const [name,suffix] of [['下载文本','.txt'],['导出 Markdown','.md']]){
  const lines=(await download(page,dialog,name,suffix)).toString('utf8').split(/\r?\n/);
  assert.deepEqual(lines.filter(line=>/^ *- /.test(line)).map(line=>line.trimEnd()),
   [0,1,2,1].map((depth,i)=>'  '.repeat(depth)+'- '+nodes[i].heading));
 }
 const svg=(await download(page,dialog,'导出 SVG','.svg')).toString('utf8');
 const png=await download(page,dialog,'导出 PNG','.png');
 assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 const report=await page.evaluate(async({svg,png})=>{
  const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
  const labels=[...doc.querySelectorAll('text')].map(t=>t.textContent.replace(/\s/g,''));
  const vector=new Image(),raster=new Image();
  vector.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  raster.src='data:image/png;base64,'+png;
  await Promise.all([vector.decode(),raster.decode()]);
  // Compare low-resolution renderings so font rasterization can vary across
  // systems while a blank, clipped or viewport-only PNG still fails.
  function sample(image){
   const c=document.createElement('canvas');
   c.width=96;c.height=64;
   const ctx=c.getContext('2d');
   ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
   ctx.drawImage(image,0,0,c.width,c.height);
   return ctx.getImageData(0,0,c.width,c.height).data;
  }
  const a=sample(vector),b=sample(raster);
  const ink=a.reduce((s,v)=>s+255-v,0);
  const difference=b.reduce((s,v,i)=>s+Math.abs(a[i]-v),0);
  return {labels,edges:doc.querySelectorAll('path').length,ink,difference,
   width:raster.naturalWidth,height:raster.naturalHeight,
   ratio:vector.naturalWidth/vector.naturalHeight};
 },{svg,png:png.toString('base64')});
 assert.equal(report.edges,nodes.length-1);
 for(const n of nodes)assert.ok(report.labels.some(label=>label.includes(n.heading)),n.heading);
 assert.ok(report.width>0&&report.height>0&&Math.abs(report.width/report.height-report.ratio)<0.02);
 assert.ok(report.ink>10000&&report.difference<report.ink*0.5,JSON.stringify(report));
 assert.equal(await canvas.getByRole('button').count(),1,'Downloads should preserve the collapsed view');
}
async function closeDuringExport(page,dialog){
 // Pause the browser's real PNG encoder callback, then close the owner view.
 await page.evaluate(()=>{
  const encode=HTMLCanvasElement.prototype.toBlob,click=HTMLAnchorElement.prototype.click;
  window.lateDownloads=[];
  HTMLAnchorElement.prototype.click=function(){
   if(this.download)window.lateDownloads.push(this.download);
   else click.call(this);
  };
  HTMLCanvasElement.prototype.toBlob=function(callback,...args){
   HTMLCanvasElement.prototype.toBlob=encode;
   encode.call(this,blob=>{
    window.finishMapExport=async()=>{
     callback(blob);
     await new Promise(resolve=>setTimeout(resolve,0));
     HTMLAnchorElement.prototype.click=click;
     return window.lateDownloads;
    };
   },...args);
  };
 });
 await button(dialog,'导出 PNG').click();
 await page.waitForFunction(()=>!!window.finishMapExport);
 await button(dialog,'关闭产物').click();
 await dialog.waitFor({state:'hidden'});
 assert.deepEqual(await page.evaluate(()=>window.finishMapExport()),[]);
}
async function checkSlide(deck,i){
 const slide=slides[i];
 const svg=deck.locator('svg.studio-deck-page[data-layout="'+slide.type+'"]');
 await svg.waitFor();
 const {texts,overflow,overlap}=await svg.evaluate(async el=>{
  await document.fonts.ready;
  const frame=el.getBoundingClientRect();
  const labels=Array.from(el.querySelectorAll('text'),t=>({
   text:t.textContent.trim(),rect:t.getBoundingClientRect()
  })).filter(t=>t.text);
  const overflow=labels.filter(({rect:r})=>r.width<=0||r.height<=0||r.top<frame.top-1||
   r.left<frame.left-1||r.right>frame.right+1||r.bottom>frame.bottom+1).map(t=>t.text);
  const overlap=[];
  for(const [pos,a] of labels.entries())for(const b of labels.slice(pos+1)){
   const x=a.rect,y=b.rect;
   const w=Math.min(x.right,y.right)-Math.max(x.left,y.left);
   const h=Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top);
   if(w>0&&h>0&&w*h>0.25*Math.min(x.width*x.height,y.width*y.height))overlap.push([a.text,b.text]);
  }
  return {texts:labels.map(t=>t.text),overflow,overlap};
 });
 assert.deepEqual(overflow,[],'Text outside slide '+(i+1)+': '+JSON.stringify(overflow));
 assert.deepEqual(overlap,[],'Overlapping text on slide '+(i+1)+': '+JSON.stringify(overlap));
 for(const text of [slide.heading,...slide.bullets])
  assert.ok(texts.some(label=>label.includes(text)),'Missing preview text on slide '+(i+1)+': '+text);
 if(i===0){
  const branch=await svg.locator('.studio-deck-branch').textContent();
  for(const label of ['目标与流程','任务规划'])assert.ok(branch.includes(label),branch);
 }
 if(i===3){
  const chart=await svg.locator('.studio-deck-chart').textContent();
  for(const label of ['甲组','乙组','42','57'])assert.ok(chart.includes(label),chart);
 }
}
function checkDeckFile(files,source){
 assert.ok(files['[Content_Types].xml']&&files['ppt/presentation.xml']);
 assert.equal(Object.keys(files).filter(k=>/^ppt\/slides\/slide\d+\.xml$/.test(k)).length,slides.length);
 for(const [i,slide] of slides.entries()){
  const xml=strFromU8(files['ppt/slides/slide'+(i+1)+'.xml']);
  for(const text of [slide.heading,...slide.bullets,'来源',source.material,source.section])
   assert.ok(xml.includes(text),'Missing '+text+' on slide '+(i+1));
  assert.ok(xml.replace(/\s/g,'').includes((i+1)+'/'+slides.length),'Missing page number on slide '+(i+1));
  if(i===0){
   assert.match(xml,/<a:prstGeom prst="line"/);
   for(const heading of ['目标与流程','任务规划'])assert.ok(xml.includes(heading),heading);
  }
  if(i===3)assert.match(xml,/<c:chart\b/);
 }
 // Check the links as well as the native chart cache and editable workbook.
 const charts=Object.keys(files).filter(k=>/^ppt\/charts\/chart\d+\.xml$/.test(k));
 assert.equal(charts.length,1);
 const chartName=charts[0].split('/').at(-1);
 assert.ok(strFromU8(files['ppt/slides/_rels/slide4.xml.rels']).includes(chartName));
 const chart=strFromU8(files[charts[0]]);
 assert.match(chart,/<c:barChart>/);
 for(const label of ['甲组','乙组','42','57'])assert.ok(chart.includes('<c:v>'+label+'</c:v>'),label);
 const workbooks=Object.keys(files).filter(k=>/^ppt\/embeddings\/.*\.xlsx$/.test(k));
 assert.equal(workbooks.length,1);
 const rels=strFromU8(files['ppt/charts/_rels/'+chartName+'.rels']);
 assert.ok(rels.includes(workbooks[0].split('/').at(-1)));
 const workbook=unzipSync(files[workbooks[0]]),sheet=strFromU8(workbook['xl/worksheets/sheet1.xml']);
 for(const value of ['42','57'])assert.ok(sheet.includes('<v>'+value+'</v>'),value);
}
async function checkDeck(page,dialog,source){
 const deck=dialog.locator('.studio-deck');
 await deck.waitFor();
 assert.ok(await button(deck,'上一页').isDisabled());
 for(const i of slides.keys()){
  if(i)await button(deck,'下一页').click();
  await checkSlide(deck,i);
 }
 assert.ok(await button(deck,'下一页').isDisabled());
 await button(deck,'上一页').click();
 await checkSlide(deck,2);
 await deck.getByRole('combobox',{name:'跳转到课件页'}).selectOption('0');
 await checkSlide(deck,0);
 await button(deck,'全屏放映').click();
 await button(page,'退出放映').waitFor();
 await page.keyboard.press('ArrowRight');
 await checkSlide(deck,1);
 await page.keyboard.press('ArrowLeft');
 await checkSlide(deck,0);
 await page.keyboard.press('Escape');
 await button(deck,'全屏放映').waitFor();
 await checkSlide(deck,0);
 checkDeckFile(unzipSync(await download(page,dialog,'下载PPT','.pptx')),source);
}

const host='127.0.0.1',port=await getPort({host});
const cache=await studioBrowserCache();
const vite=await createServer({cacheDir:cache.cacheDir,logLevel:'error',optimizeDeps:{entries:['index.html']},
 server:{host,port,strictPort:true,hmr:false,ws:false}});
let browser;
try{
 await vite.listen();
 const origin=new URL(vite.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
 const store=legacySeedStore(),model=store.models[0];
 Object.assign(model,{name:'fixture',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
 const config={modelId:model.id,model:model.name,revision:1,enabled:true,...model.pointRates};
 const calls=[],errors=[],deckRequests=[];
 let lostReceipt,mapId,failedPart,studioOutlineBatch=false;
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(!url.pathname.startsWith('/api/'))return route.continue();
  if(url.pathname!=='/api/skill-gateway'||req.method()!=='POST')return route.abort();
  const b=req.postDataJSON();
  if(b.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[config],
   studioBatch:true,studioLibrary:true,...(studioOutlineBatch?{studioOutlineBatch:true}:{})}});
  if(b.action==='course-ai-status')return route.fulfill({json:{config}});
  if(b.action!=='course-ai-studio')return route.abort();
  const input=JSON.parse(b.input);
  calls.push(input);
  if(input.kind==='思维导图')mapId=b.id;
  if(input.kind==='思维导图'&&input.sources[0].material===bookName&&!failedPart){
   failedPart=b.id;
   return route.fulfill({status:503,json:{error:'分册回执传输中断'}});
  }
  if(input.kind==='课件PPT'){
   deckRequests.push({id:b.id,input:b.input});
   if(b.id===deckRequests[0].id&&lostReceipt){
    if(b.input!==deckRequests[0].input)return route.fulfill({status:409,json:{error:'原请求内容不一致'}});
    return route.fulfill({json:lostReceipt});
   }
  }
  const output={...(!input.outline?{outline:makeOutline(input.sources[0])}:{}),
   ...(input.kind==='思维导图'?{nodes}:{slides})};
  const receipt={model:model.name,inputTokens:100,outputTokens:50,points:0.2,
   ...model.pointRates,text:JSON.stringify(output)};
  if(input.kind==='课件PPT'&&!lostReceipt){
   lostReceipt=receipt;
   return route.fulfill({status:503,json:{error:'课件回执传输中断'}});
  }
  return route.fulfill({json:receipt});
 });
 const page=await context.newPage();
 page.setDefaultNavigationTimeout(120000);
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)});
 page.on('requestfailed',request=>{
  if(request.resourceType()==='script')console.error('Failed module',new URL(request.url()).pathname,request.failure()?.errorText);
 });
 const dialog=page.getByRole('dialog',{name:'学习产物详情'});
 // Preloaded and newly generated cards deliberately have the same display
 // name upstream. Scope assertions to newly generated tasks, not label text.
 const tasks=kind=>page.locator('.studio-task-row[data-studio-origin=generated]').filter({hasText:kind});
 async function generate(kind,options){
  const count=await tasks(kind).count();
  await button(page.locator('.wb-studio'),kind).click();
  const form=page.getByRole('dialog',{name:'生成学习资源'});
  const coverage=form.getByText(/资料覆盖 · 1\/1 份资料 · 1\/1 个片段/);
  await coverage.click();
  await form.getByText(/已包含提取出的全部文本片段/).waitFor();
  await form.getByText('文档正文',{exact:true}).waitFor();
  await coverage.click();
  const reuse=form.getByRole('checkbox',{name:/优先复用/});
  assert.equal(await reuse.isChecked(),true);
  if(options){
   await form.getByLabel(/学习目标/).fill(options.goal);
   await form.getByRole('combobox',{name:'难度'}).selectOption(options.difficulty);
   if(!options.reuse)await reuse.uncheck();
  }
  await button(form,'生成').click();
  // Do not mistake the previous completed deck for a new one.
  await tasks(kind).nth(count).waitFor();
 }
 async function show(kind){
  const row=tasks(kind).first();
  await row.getByText(/已完成|失败/).first().waitFor();
  assert.match(await row.innerText(),/已完成/);
  const hints=row.locator('.studio-run-history');
  await hints.locator('summary').filter({hasText:'教学质量初筛'}).click();
  await hints.getByText('未检出常见问题',{exact:true}).waitFor();
  await hints.locator('summary').click();
  await button(row,'查看').click();
  try{
   await dialog.getByText(/资料覆盖 · 1\/1 份资料 · 1\/1 个片段 · 引用 1 份资料/).waitFor();
  }catch(cause){
   const state=await page.locator('body').innerText();
   throw Error('Studio failed to open '+kind+' '+JSON.stringify(errors)+' '+state.slice(-800),{cause});
  }
 }
 const book=await seedCourse(page,origin,store);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
 await button(page,'Studio 创作').click();
 const preloaded=page.locator('.studio-task-row[data-studio-origin=preloaded]');
 await preloaded.filter({hasText:'思维导图'}).waitFor();
 assert.equal(await preloaded.filter({hasText:'课件PPT'}).count(),2);
 assert.equal(await tasks('思维导图').count(),0);
 assert.equal(await tasks('课件PPT').count(),0);
 await generate('思维导图');
 await show('思维导图');
 assert.equal(calls[0].outlineVersion,2);
 assert.equal(calls[0].outline,undefined);
 assert.deepEqual(calls[0].sources.map(s=>s.material),store.courses[0].materials.filter(m=>m.endsWith('.docx')));
 await checkMap(dialog,calls[0].sources[0]);
 await checkMapKeyboard(page,dialog);
 await checkMapControls(page,dialog);
 await checkMapDownloads(page,dialog);
 await closeDuringExport(page,dialog);

 // Reload before making the companion deck. Reuse must survive the loss
 // of the map dialog, its state and all in-memory generation responses.
 await waitForStored(page,s=>s.personal.S001.learningArtifacts?.some(a=>a.taskId===mapId));
 await page.reload();
 await page.setViewportSize({width:390,height:844});
 await button(page.locator('.wb-mobile-tabs'),'Studio创作').click();
 await show('思维导图');
 await checkMap(dialog,calls[0].sources[0],'y');
 assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&
  el.getBoundingClientRect().right<=innerWidth+1&&el.getBoundingClientRect().left>=-1));
 await button(dialog,'关闭产物').click();
 await page.setViewportSize({width:1440,height:900});
 await button(page,'Studio 创作').click();
 await generate('课件PPT');
 const deck=tasks('课件PPT');
 await button(deck,'重试').waitFor();
 assert.match(await deck.innerText(),/失败[\s\S]*课件回执传输中断/);
 assert.deepEqual(calls.map(c=>[c.kind,c.outlineVersion]),[['思维导图',2],['课件PPT',2]]);
 assert.deepEqual(calls[1].sources,calls[0].sources);
 assert.deepEqual(calls[1].outline,makeOutline(calls[0].sources[0]));
 assert.ok(calls[1].outline[3].evidence.includes('甲组：42%，乙组：57%'));
 const {id}=deckRequests[0],failed=await storedTask(page,id);
 assert.equal(failed.status,'失败');
 assert.deepEqual(failed.pendingOutline.outline,calls[1].outline);
 assert.equal(failed.pendingOutline.scope,failed.outlineScope);
 assert.ok(failed.pendingOutline.sourceDigest);

 // A retry cannot reconstruct its input from the original map once deleted.
 await button(tasks('思维导图'),'删除').click();
 await button(page.getByRole('dialog',{name:'删除生成记录'}),'确认删除').click();
 await waitForStored(page,s=>!s.personal.S001.studioTasks.some(t=>t.id===mapId)&&
  !s.personal.S001.learningArtifacts?.some(a=>a.taskId===mapId));
 await page.reload();
 await button(page,'Studio 创作').click();
 await button(deck,'重试').waitFor();
 assert.equal(await tasks('思维导图').count(),0);
 assert.equal(deckRequests.length,1);
 // Rolling forward after a direct request must never change its paid ID.
 studioOutlineBatch=true;
 await button(deck,'重试').click();
 await show('课件PPT');
 studioOutlineBatch=false;
 assert.equal(deckRequests.length,2);
 assert.deepEqual(deckRequests[1],deckRequests[0]);
 const recovered=await storedTask(page,id);
 assert.equal(recovered.status,'已完成');
 assert.equal(recovered.attempts,2);
 assert.equal(recovered.pendingOutline,undefined);
 const saved=await waitForStored(page,s=>s.personal.S001.learningArtifacts?.some(a=>a.taskId===id));
 assert.equal(saved.personal.S001.learningArtifacts.filter(a=>a.taskId===id).length,1);
 assert.equal(saved.tokenUsage.filter(t=>t.id==='studio-cards-'+id).length,1);
 await checkDeck(page,dialog,calls[0].sources[0]);
 // Change one dimension at a time. The final request deliberately declines
 // a matching outline, even though the same goal and difficulty are saved.
 const goal='梳理智能体调用工具时的检查环节';
 for(const options of [
  {goal,difficulty:'基础',reuse:true},
  {goal,difficulty:'进阶',reuse:true},
  {goal,difficulty:'进阶',reuse:false}
 ]){
  await button(dialog,'关闭产物').click();
  const before=calls.length;
  await generate('课件PPT',options);
  await show('课件PPT');
  assert.equal(calls.length,before+1);
  const input=calls.at(-1);
  assert.deepEqual([input.kind,input.outlineVersion,input.goal,input.difficulty],
   ['课件PPT',2,options.goal,options.difficulty]);
  assert.deepEqual(input.sources,calls[0].sources);
  assert.equal(input.outline,undefined,'Unexpected outline reuse for '+JSON.stringify(options));
 }
 await button(dialog,'关闭产物').click();
 await page.evaluate(name=>sessionStorage.setItem('course-workbench:S001',JSON.stringify({
  courseId:1,mode:'课堂答疑',sources:[name]
 })),bookName);
 await page.reload();
 await button(page,'Studio 创作').click();
 // A task dispatched before this feature still extracts a single Word body.
 const legacy=await page.evaluate(async({book,bookName})=>{
  const {sampleOutline}=await import('/src/studio-outline-input.ts');
  const {loadCourseSections}=await import('/src/course-files.ts');
  const {createOutlineSampler}=await import('/src/studio-outline-sources.ts');
  const old=createOutlineSampler({legacy:true});
  old.add({name:bookName,assetId:book.id,sections:await loadCourseSections(book)});
  const task={materials:[bookName],versions:{[bookName]:book.id},pendingOutline:{sourceDigest:'saved'}};
  const sample=await sampleOutline({materialAssets:{[bookName]:book}},task,new AbortController().signal);
  return {sample,expected:old.result()};
 },{book,bookName});
 assert.deepEqual(legacy.sample,legacy.expected);
 assert.deepEqual(legacy.sample.coverage.files[0].sections,['文档正文']);
 const form=page.getByRole('dialog',{name:'生成学习资源'});
 const selector=form.getByRole('combobox',{name:'生成范围'});
 const summary=form.locator('.studio-outline-coverage summary');
 async function selectPart(kind,part){
  await button(page.locator('.wb-studio'),kind).click();
  await selector.waitFor();
  await form.getByText('选入的章节或页面可能不会全部讲到。',{exact:true}).waitFor();
  const expected=chapters.slice((part-1)*12,part*12);
  if(kind==='思维导图'){
   assert.equal(await selector.inputValue(),'0');
   await summary.filter({hasText:'全书概览 · 章节或页面 · 选入 12/25'}).waitFor();
   const options=await selector.locator('option').allTextContents();
   assert.equal(options.length,4);
   assert.ok(options[1].includes(chapters[0])&&options[1].endsWith(chapters[11]));
   assert.ok(options[2].includes(chapters[12])&&options[2].endsWith(chapters[23]));
   assert.ok(options[3].endsWith(chapters[24]));
   await courseOutline(form,selector);
  }else await selector.selectOption(String(part));
  await summary.filter({hasText:'分册 '+part+' · 章节或页面 · 选入 '+expected.length+'/25'}).click();
  await form.getByText(expected.join('、'),{exact:true}).waitFor();
  await form.getByRole('checkbox',{name:/优先复用/}).check();
  await button(form,'生成').click();
  const row=tasks(kind).filter({hasText:'分册 '+part}).first();
  await row.getByText(/已完成|失败/).first().waitFor();
  assert.deepEqual(calls.at(-1).sources.map(s=>s.section),expected);
  return row;
 }
 await page.setViewportSize({width:390,height:844});
 await button(page.locator('.wb-mobile-tabs'),'Studio创作').click();
 const partRow=await selectPart('思维导图',2);
 const sent=calls.at(-1);
 assert.match(await partRow.innerText(),/分册回执传输中断/);
 const pendingPart=await storedTask(page,failedPart);
 assert.equal(pendingPart.outlinePart,2);
 assert.match(pendingPart.outlinePreviewDigest,/^[0-9a-f]{64}$/);
 assert.ok(!JSON.stringify(sent).includes(pendingPart.outlinePreviewDigest));
 assert.ok(!JSON.stringify(sent).includes(chapters[24]));
 assert.ok(!JSON.stringify(sent).includes('courseIndex'));
 await page.setViewportSize({width:1440,height:900});
 await page.reload();
 await button(page,'Studio 创作').click();
 await button(partRow,'重试').click();
 await button(partRow,'查看').waitFor();
 assert.equal(mapId,failedPart);
 assert.deepEqual(calls.at(-1),sent);
 assert.equal((await storedTask(page,mapId)).attempts,2);
 await button(partRow,'查看').click();
 await courseOutline(dialog);
 const detail=dialog.locator('.studio-outline-coverage').first();
 await detail.locator('summary').filter({hasText:'分册 2 · 章节或页面 · 选入 12/25 · 实际引用 1 · 已选未引用 11'}).click();
 await detail.getByText('引用位置 · '+chapters[12],{exact:true}).waitFor();
 await detail.getByText('已选未引用 · '+chapters.slice(13,24).join('、'),{exact:true}).waitFor();
 await button(dialog,'关闭产物').click();
 for(const part of [2,3]){
  const row=await selectPart('课件PPT',part);
  assert.match(await row.innerText(),/已完成/);
  assert.deepEqual(calls.at(-1).outline,part===2?makeOutline(sent.sources[0]):undefined);
  if(part===2){
   await button(row,'查看').click();
   await courseOutline(dialog);
   await button(dialog,'关闭产物').click();
  }
 }
 assert.deepEqual(errors,[]);
 console.log('Studio map controls and exports, outline recovery and PowerPoint export verified');
}finally{await browser?.close();await vite.close();await cache.close()}
