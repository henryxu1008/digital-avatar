import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {createServer} from 'vite';
import {studioBrowserCache} from './studio-browser-cache.mjs';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const cache=await studioBrowserCache();
const vite=await createServer({cacheDir:cache.cacheDir,logLevel:'error',
 optimizeDeps:{entries:['src/studio-outline-input.ts','src/studio-outline-worker.ts']},
 server:{host,port,strictPort:true,hmr:false,ws:false}});
let browser;
try{
 await vite.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const context=await browser.newContext({serviceWorkers:'block'});
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
  return route.continue();
 });
 const page=await context.newPage();
 page.setDefaultNavigationTimeout(120_000);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/fixture');
 const observed=await page.evaluate(async()=>{
  const {saveCourseDraft}=await import('/src/course-file-store.ts');
  const {previewOutline,sampleOutline}=await import('/src/studio-outline-input.ts');
  const {createOutlineSampler}=await import('/src/studio-outline-sources.ts');
  const {textId}=await import('/src/learning-summary.ts');
  const materialAssets={},versions={},materials=['长课件.pptx','补充课件.pptx'];
  const sampler=createOutlineSampler({course:true,semantic:true,part:22});
  for(const [i,name] of materials.entries()){
   const id=crypto.randomUUID();
   const sections=Array.from({length:i?2:261},(_,n)=>({
    label:'第 '+(n+1)+' 页',text:'样本分析需要核对原始记录，并标记数据来源。第 '+(i?1:n+1)+' 次观测用于数据复核。'
   }));
   // Split a large selected section at an astral character. The worker must
   // rejoin the UTF-16 slices before sampling, including across the batch cut.
   if(!i)sections[256].text=' '.repeat(262143)+'📘'+sections[256].text;
   materialAssets[name]={id,kind:'pptx',originalName:name,size:1234};
   versions[name]=id;
   await saveCourseDraft(id,{blob:new Blob(['slides']),sections});
   sampler.add({name,assetId:id,sections});
  }
  const expected=sampler.result(),course={materialAssets},task={materials,versions,outlinePart:22,courseVersion:2};
  const signal=new AbortController().signal,Base=window.Worker,events=[];
  let cancel;
  window.Worker=class extends Base{
   postMessage(msg,...rest){
    events.push(msg.op==='add'?msg.file.sections.length:msg.op);
    super.postMessage(msg,...rest);
    if(cancel&&msg.op==='add'&&msg.last)setTimeout(()=>cancel.abort(),0);
   }
   terminate(){events.push('terminate');super.terminate()}
  };
  const preview=await previewOutline(course,materials,signal,22);
  const actual=await sampleOutline(course,task,signal);
  const normal=events.splice(0);
  await sampleOutline(course,{materials,versions},signal);
  await sampleOutline(course,{...task,courseVersion:undefined},signal);
  // Even without a cross-part index, current tasks preserve identical
  // passages in distinct chapters. Older requests keep their original dedup.
  const short={...task,materials:materials.slice(1),outlinePart:0};
  const previewShort=await previewOutline(course,short.materials,signal,0);
  const currentShort=await sampleOutline(course,short,signal);
  const earlierShort=await sampleOutline(course,{...short,courseVersion:undefined},signal);
  const oldAndSmall=events.splice(0);
  cancel=new AbortController();
  const cancellation=await previewOutline(course,materials,cancel.signal,22).then(()=>'',e=>e.name);
  const cancelled=events.splice(0);
  window.Worker=class{constructor(){throw Error('Worker unavailable')}};
  const fallback=await sampleOutline(course,task,signal);
  window.Worker=Base;
  return {normal,oldAndSmall,cancellation,cancelled,
   short:[previewShort.coverage.sentChunks,currentShort.sources.length,earlierShort.sources.length],
   shortDigest:previewShort.digest===textId(JSON.stringify([currentShort.sources,currentShort.coverage])),
   same:JSON.stringify(expected)===JSON.stringify(actual)&&JSON.stringify(actual)===JSON.stringify(fallback),
   digest:textId(JSON.stringify([expected.sources,expected.coverage]))===preview.digest,
   ranges:JSON.stringify(preview.ranges)===JSON.stringify(sampler.ranges()),
   index:JSON.stringify(preview.courseIndex)===JSON.stringify(expected.courseIndex)};
 });
 const run=['start',256,'prefix',5,2,'finish','terminate'];
 assert.deepEqual(observed.normal,[...run,...run]);
 assert.deepEqual(observed.oldAndSmall,[]);
 assert.deepEqual(observed.short,[2,2,1]);
 assert.ok(observed.shortDigest);
 assert.equal(observed.cancellation,'AbortError');
 assert.deepEqual(observed.cancelled,['start',256,'prefix',5,'terminate']);
 assert.ok(observed.same&&observed.digest&&observed.ranges&&observed.index);
 assert.deepEqual(errors,[]);
 console.log('Studio course worker sampling, cancellation, fallback and legacy parity verified');
}finally{await browser?.close();await vite.close();await cache.close()}
