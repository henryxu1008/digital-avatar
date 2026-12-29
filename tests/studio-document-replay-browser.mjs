import {browserShardFlag} from './browser-reaper.mjs';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {studioBrowserCache} from './studio-browser-cache.mjs';
import {text} from 'node:stream/consumers';
import {strFromU8,unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {displayFormula} from '../src/studio-lesson-text.ts';

// Usage: node --experimental-strip-types tests/studio-document-replay-browser.mjs [accepted.json|-] [output-directory]
// Only the accepted {id,output} snapshots are needed. No login or generation.
const [input,destination]=process.argv.slice(2).filter(arg=>arg!==browserShardFlag);
const samples=input?JSON.parse((input==='-'?await text(process.stdin):await readFile(input,'utf8')).replace(/^\uFEFF/u,'')):
 await import('./studio-document-replay.mjs').then(m=>m.replayDocuments());
assert.ok(Array.isArray(samples)&&samples.length,'No accepted Studio documents to replay');
const entry='/studio-document-replay.js';
function replayServer(cacheDir){
 return createServer({configFile:false,envFile:false,cacheDir,
 logLevel:'error',esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:0,hmr:false,ws:false,watch:null},
 plugins:[{name:'studio-document-replay',resolveId(id){if(id===entry)return id},load(id){
  if(id===entry)return `
   import {createElement as el} from 'react';
   import {createRoot} from 'react-dom/client';
   import {flushSync} from 'react-dom';
   import '/src/style.css';
   import '/src/workbench.css';
   import {legacySeedStore} from '/tests/legacy-demo-store.ts';
   import {StudioArtifactView,ArtifactDownload} from '/src/studio-workbench.tsx';
   import {deckPages} from '/src/studio-deck-layout.ts';
   const root=createRoot(document.querySelector('main'));
   export function show({id,output},key){
    const store=legacySeedStore(),user=store.users.find(u=>u.id==='S001');
    const item={id,kind:output.kind,title:output.outline[0].heading,studio:output,courseId:1,sourceId:id,content:'',
     createdAt:new Date().toISOString(),materials:[...new Set(output.cards.map(c=>c.source))]};
    store.personal[user.id].learningArtifacts=[item];
    const props={item,store,user,notify:msg=>{throw Error(msg)}};
    flushSync(()=>root.render(el('div',{key,className:'modal experiment-modal'},
     el(StudioArtifactView,props),el('div',{className:'modal-actions'},el(ArtifactDownload,props)))));
    return output.slides?deckPages(output):[];
   }`;
 }}]});
}

const flat=s=>s.replace(/\s/gu,'');
const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function download(page,dir,label,name){
 const [file]=await Promise.all([page.waitForEvent('download'),button(page,label).click()]);
 assert.ok(file.suggestedFilename().endsWith('.'+name.split('.').at(-1)));
 const data=await readFile(await file.path());
 if(dir)await writeFile(join(dir,name),data);
 return data;
}

// Measure real rendered glyphs with browser font fallback. The layout engine
// separately checks the logical text boxes before exporting the document.
async function inspect(svg,expected,where,items=[]){
 // DeckGraphic paints branch elements after the page's other elements.
 const boxes=items.filter(item=>item.kind==='text').sort((a,b)=>Number(!!a.branch)-Number(!!b.branch));
 const {labels,issues}=await svg.evaluate(async(el,boxes)=>{
  await document.fonts.ready;
  const frame=el.getBoundingClientRect(),issues=[];
  const inside=(r,b)=>r.width>0&&r.height>0&&r.left>=b.left-1&&r.right<=b.right+1&&r.top>=b.top-1&&r.bottom<=b.bottom+1;
  const rows=[...el.querySelectorAll('text')].map((t,i)=>{
   const label=t.textContent,rect=t.getBoundingClientRect();
   const node=t.closest('.studio-map-topic')?.querySelector('rect[stroke]:not(.studio-map-ring)')?.getBoundingClientRect();
   if(!inside(rect,node??frame)||node&&!inside(node,frame))issues.push(['overflow',i,label]);
   if(t.childElementCount>1&&/^\p{Script=Han}$/u.test(t.lastElementChild.textContent.trim()))
    issues.push(['isolated final character',i,label]);
   return {label,box:node??rect};
  });
  if(boxes.length){
   const texts=[...el.querySelectorAll('text')].filter(t=>!t.closest('.studio-deck-chart'));
   if(texts.length!==boxes.length)issues.push(['missing textbox',boxes.length,texts.length]);
   // SVG getBBox includes unused ascender/descender space. Check actual ink
   // for the individual lines against the editable PowerPoint box.
   const context=document.createElement('canvas').getContext('2d');
   for(const [i,{x,y,w,h}] of boxes.entries()){
    if(!texts[i])continue;
    const style=getComputedStyle(texts[i]);
    context.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
    context.textAlign=style.textAnchor==='middle'?'center':style.textAnchor==='end'?'right':'left';
    for(const span of texts[i].querySelectorAll('tspan')){
     const px=span.x.baseVal.getItem(0).value,py=span.y.baseVal.getItem(0).value;
     const m=context.measureText(span.textContent);
     if(px-m.actualBoundingBoxLeft<x-2||px+m.actualBoundingBoxRight>x+w+2||
      py-m.actualBoundingBoxAscent<y-2||py+m.actualBoundingBoxDescent>y+h+2)
      issues.push(['text outside textbox',i,span.textContent]);
    }
   }
  }
  if(el.matches('.studio-deck-page')&&rows[0]?.label===rows[1]?.label)issues.push(['duplicate title']);
  for(const [i,{box:a}] of rows.entries())for(let j=0;j<i;j++){
   const b=rows[j].box;
   if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)
    issues.push(['overlap',i,j]);
  }
  const modal=el.closest('.modal');
  if(modal.scrollWidth>modal.clientWidth+1)issues.push(['dialog width',modal.scrollWidth,modal.clientWidth]);
  return {labels:rows.map(r=>r.label),issues};
 },boxes);
 assert.deepEqual(issues,[],where+' '+JSON.stringify(issues));
 const actual=labels.map(flat);
 for(const value of expected)assert.ok(actual.includes(flat(value)),where+' missing '+value);
}

async function checkMap(page,output,dir,mobile){
 const svg=page.locator('svg.studio-map');
 await button(page,'适应画布').click();
 const labels=output.nodes.map(n=>n.heading);
 await inspect(svg,labels,'mind map');
 assert.equal(await svg.locator('path').count(),labels.length-1);
 if(!mobile&&dir)await page.locator('.studio-map-shell').screenshot({path:join(dir,'preview.png')});
 const locate=page.getByRole('combobox',{name:'定位节点'});
 const detail=page.getByRole('region',{name:'节点详情'});
 for(const [i,node] of output.nodes.entries()){
  await locate.selectOption(String(i));
  assert.equal(await detail.locator('h3').textContent(),node.heading);
  assert.equal(await detail.locator('p').textContent(),node.text);
  assert.ok(await detail.locator('.studio-citation').count());
 }
 if(mobile)return;
 // After collapsing the interactive view the downloads must still be whole.
 await button(page,'收起全部').click();
 assert.equal(await svg.locator('.studio-map-topic').count(),1);
 const vector=await download(page,dir,'导出 SVG','map.svg');
 const raster=await download(page,dir,'导出 PNG','map.png');
 const markdown=await download(page,dir,'导出 Markdown','map.md');
 assert.equal(markdown.toString().split('\n').filter(line=>/^ *- /u.test(line)).length,labels.length);
 const info=await page.evaluate(async({xml,png})=>{
  const doc=new DOMParser().parseFromString(xml,'image/svg+xml');
  const image=new Image();
  image.src='data:image/png;base64,'+png;
  await image.decode();
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const ink=ctx.getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===0&&v<220);
  const view=doc.documentElement.viewBox.baseVal;
  return {labels:[...doc.querySelectorAll('text')].map(t=>t.textContent),edges:doc.querySelectorAll('path').length,
   ink,dimensionsMatch:Math.abs(image.width*view.height/image.height/view.width-1)<.01};
 },{xml:vector.toString(),png:raster.toString('base64')});
 assert.deepEqual(info.labels.map(flat),labels.map(flat));
 assert.equal(info.edges,labels.length-1);
 assert.ok(info.ink&&info.dimensionsMatch,'Blank or clipped map PNG');
}

async function checkPptx(page,dir,pages){
 const files=unzipSync(await download(page,dir,'下载PPT','deck.pptx'));
 assert.ok(files['ppt/presentation.xml']);
 assert.equal(Object.keys(files).filter(n=>/^ppt\/slides\/slide\d+\.xml$/u.test(n)).length,pages.length);
 for(const [index,slide] of pages.entries()){
  const xml=strFromU8(files['ppt/slides/slide'+(index+1)+'.xml']);
  const shapes=await page.evaluate(xml=>{
   const doc=new DOMParser().parseFromString(xml,'application/xml');
   const elements=(root,tag)=>[...root.getElementsByTagNameNS('*',tag)];
   if(doc.querySelector('parsererror'))throw Error('Invalid PPTX slide XML');
   return [...elements(doc,'spTree')[0].children].filter(n=>['sp','graphicFrame'].includes(n.localName)).map(shape=>{
    const xfrm=elements(shape,'xfrm')[0],off=elements(xfrm,'off')[0],ext=elements(xfrm,'ext')[0];
    return {box:[off.getAttribute('x'),off.getAttribute('y'),ext.getAttribute('cx'),ext.getAttribute('cy')].map(Number),
     text:elements(shape,'t').map(n=>n.textContent).join(''),chart:elements(shape,'chart').length};
   });
  },xml);
  assert.equal(shapes.length,slide.items.length);
  for(const [i,item] of slide.items.entries()){
   const where='PPTX slide '+(index+1)+' shape '+(i+1),shape=shapes[i];
   // One 96 dpi CSS pixel equals 9,525 OOXML English Metric Units.
   const box=[item.x,item.y,item.w,item.h];
   assert.ok(shape.box.every((v,j)=>Math.abs(v-box[j]*9525)<=1),where+' position');
   if(item.kind==='text')assert.equal(shape.text,item.text.replace(/\n/gu,''),where+' editable text');
   assert.equal(shape.chart,Number(item.kind==='chart'),where+' editable chart');
  }
 }
}

async function checkDeck(page,output,pages,dir,mobile){
 const deck=page.locator('.studio-deck');
 const fallback=page.locator('.studio-deck-plain [role="status"]');
 await deck.or(fallback).waitFor();
 if(await fallback.count())throw Error('Deck preview failed: '+await fallback.textContent());
 const select=deck.getByRole('combobox',{name:'跳转到课件页'});
 assert.equal(await select.locator('option').count(),pages.length);
 for(const [index,slide] of output.slides.entries()){
  const parts=pages.filter(p=>p.cardIndex===index);
  assert.ok(parts.length&&parts.every(p=>p.layout===slide.type&&p.heading===slide.heading));
  const body=parts.flatMap(p=>p.items.filter(item=>item.body).map(item=>item.text));
  const sentence=slide.bullets.join('');
  const rendered=output.coverage?.course?.version===2&&['concept','example'].includes(slide.type)?
   displayFormula(sentence):sentence;
  assert.equal(flat(body.join('')),flat(rendered),'Missing body on input slide '+(index+1));
 }
 if(!mobile)await button(deck,'全屏放映').click();
 for(const [index,slide] of pages.entries()){
  const cards=slide.items.filter(item=>item.branch&&item.kind==='rect').slice(1);
  for(const [i,card] of cards.entries())if(i)assert.ok(cards[i-1].y<card.y,
   'Diagram must follow the same sibling order as the lesson on slide '+(index+1));
  await select.selectOption(String(index));
  const svg=deck.locator('svg.studio-deck-page');
  const expected=slide.items.flatMap(item=>item.kind==='text'?[item.text]:
   item.kind==='chart'?[...item.labels,...item.values.map(v=>v+item.unit)]:[]);
  expected.push(slide.heading,(index+1)+'/'+pages.length);
  await inspect(svg,expected,'slide '+(index+1),slide.items);
  if(!mobile&&dir){
   // The toolbar can leave a half-pixel vertical offset. Round the clip
   // origin so the resulting slide has exactly the original 16:9 dimensions.
   const box=await svg.boundingBox();
   assert.equal(Math.round(box.width),1280);
   assert.equal(Math.round(box.height),720);
   await page.screenshot({path:join(dir,'slide-'+String(index+1).padStart(2,'0')+'.png'),
    clip:{x:Math.round(box.x),y:Math.round(box.y),width:1280,height:720}});
  }
 }
 if(!mobile){
  await button(deck,'退出放映').click();
  await checkPptx(page,dir,pages);
 }
}

async function replay(page,origin){
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/replay')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main class="overlay"></main>'});
  return route.continue();
 });
 await page.goto(origin+'/replay');
 for(const [index,sample] of samples.entries()){
  const {id,output}=sample;
  assert.ok(typeof id==='string'&&id&&output?.cards?.length&&output.outline?.length,'Incomplete accepted sample '+index);
  const map=output.kind==='思维导图';
  assert.ok(map?output.nodes?.length===output.cards.length:output.kind==='课件PPT'&&output.slides?.length===output.cards.length,id);
  const name=String(index+1).padStart(2,'0')+'-'+id.replace(/[^\p{L}\p{N}._-]/gu,'_').slice(0,90);
  const dir=destination&&join(destination,name);
  if(dir)await mkdir(dir,{recursive:true});
  for(const mobile of [false,true]){
   await page.setViewportSize(mobile?{width:390,height:844}:{width:1280,height:840});
   const pages=await page.evaluate(async({entry,sample,key})=>(await import(entry)).show(sample,key),{entry,sample,key:name+mobile});
   if(map)await checkMap(page,output,dir,mobile);
   else await checkDeck(page,output,pages,dir,mobile);
   console.log(name,mobile?'mobile':'desktop',map?output.nodes.length+' nodes':pages.length+' slides');
  }
 }
}

// Concurrent full and single-course replays must not invalidate a browser's
// optimized dependencies while it is loading the slide viewer on demand.
const cache=await studioBrowserCache();

let browser,vite;
try{
 vite=await replayServer(cache.cacheDir);
 await vite.listen();
 const origin=new URL(vite.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage(),failure=Promise.withResolvers();
 // React cannot mount a lazy component if the module fails to load. Report
 // that exception immediately instead of timing out on a missing selector.
 page.on('pageerror',failure.reject);
 page.on('requestfailed',request=>{
  const url=new URL(request.url());
  if(request.resourceType()==='script'&&url.origin===origin)
   failure.reject(Error('Could not load '+url.pathname+': '+request.failure()?.errorText));
 });
 await Promise.race([failure.promise,replay(page,origin)]);
}finally{
 await browser?.close();
 await vite?.close();
 await cache.close();

}
