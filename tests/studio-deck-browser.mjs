import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {strFromU8,unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';

// Exercise real browser font metrics, including a fifth page type and old
// artifacts which predate the gateway's length limits. Mount the same view
// without a model or a second copy of React.
const host='127.0.0.1',port=await getPort({host});
const entry='/studio-deck-test-entry.js';
const vite=await createServer({cacheDir:'node_modules/.vite-studio-deck-check',logLevel:'error',
 server:{host,port,strictPort:true,hmr:false},
 plugins:[{name:'deck-test',resolveId(id){if(id===entry)return id},load(id){
  if(id===entry)return `
   import {createElement} from 'react';
   import {createRoot} from 'react-dom/client';
   import StudioDeck from '/src/studio-deck.tsx';
   import {ArtifactDownload} from '/src/studio-workbench.tsx';
   import {legacySeedStore} from '/tests/legacy-demo-store.ts';
   import {deckPages} from '/src/studio-deck-layout.ts';
   import {buildPresentation,presentationBlob} from '/src/studio-deck-pptx.ts';
   import {downloadStudioFile} from '/src/studio-download.ts';
   import PptxGenJS from 'pptxgenjs';
   const root=createRoot(document.querySelector('#deck'));
   export function show(output){
    const pages=deckPages(output);
    root.render(createElement(StudioDeck,{output,source:card=>createElement('small',null,card.source)}));
    window.save=async()=>downloadStudioFile(await presentationBlob(buildPresentation(PptxGenJS,'分页',pages)),'test.pptx');
    return pages;
   }
   export function showDownloads(){
    const store=legacySeedStore(),teacher=store.users.find(u=>u.id==='T001'),student=store.users.find(u=>u.id==='S001');
    const base={createdAt:'2027-01-01T00:00:00.000Z',materials:[],content:'## 提纲一\\n正文一\\n## 提纲二\\n正文二'};
    const studio={kind:'课件PPT',cards:[{heading:'真实第一张',text:'## 示例\\n实际正文',source:'教师原件',label:'第一章'},
     {heading:'真实第二张',text:'后续内容',source:'教师原件',label:'第二章'}]};
    const teaching={...base,id:'teacher-deck',sourceId:'teacher-deck',title:'教师结构化课件',kind:'教学产物',artifactType:'教学内容',studio};
    const outline={...base,id:'teacher-outline',sourceId:'teacher-outline',title:'教学提纲',kind:'教学产物',artifactType:'教案'};
    const studentDeck={...base,id:'student-deck',sourceId:'student-deck',title:'普通 Studio 课件',kind:'课件PPT',studio};
    store.personal[teacher.id].learningArtifacts=[teaching,outline];store.personal[student.id].learningArtifacts=[studentDeck];
    root.render(createElement('div',null,...[[teaching,teacher],[outline,teacher],[studentDeck,student]].map(([item,user])=>
     createElement('section',{key:item.id,'aria-label':item.title},createElement(ArtifactDownload,{item,user,store,notify:s=>{window.downloadError=s}})))));
   }`;
 }}]});
const practice={
 heading:'小组练习'.repeat(15),source:'工程实践课程讲义'.repeat(30)+'.docx',label:'训练方法和复核步骤'.repeat(16),
 text:['甲','乙','丙','丁','戊'].map(c=>c+'请逐步核实材料中的证据并说明理由。'.repeat(2)+'反复检查结果。').join('\n')
};
const legacy={heading:'历史课件内容',text:'需要复核的完整段落。'.repeat(70)+'最终不遗漏',source:'历史资料',label:'第一章'};
const english={heading:'Long identifiers',text:'W'.repeat(220)+' 结束👩‍💻',source:'Source',label:'Chapter A'};
const output={kind:'课件PPT',cards:[practice,legacy,english],
 slides:[{type:'practice',heading:practice.heading,topic:'K1',bullets:practice.text.split('\n')}]};
const flat=s=>s.replace(/\s/gu,'');
let browser;
try{
 await vite.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage({viewport:{width:1100,height:800}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const origin=new URL(vite.resolvedUrls.local[0]).origin;
 await page.route(origin+'/deck',route=>route.fulfill({contentType:'text/html',
  body:'<!doctype html><meta charset="utf-8"><main id="deck"></main>'}));
 await page.goto(origin+'/deck');
 const pages=await page.evaluate(async ({entry,output})=>(await import(entry)).show(output),{entry,output});
 const frame=page.locator('.studio-deck');
 await frame.waitFor();
 assert.ok(pages.filter(p=>p.cardIndex===0).length>1,'Dense practice should paginate');
 assert.ok(pages.filter(p=>p.cardIndex===1).length>1,'Legacy paragraphs should paginate');
 const select=frame.locator('select');
 assert.equal(await select.locator('option').count(),pages.length);
 for(const [n,card] of output.cards.entries()){
  const list=pages.filter(p=>p.cardIndex===n);
  assert.deepEqual(list.map(p=>p.part),list.map((_,i)=>i));
  assert.equal(flat(list.flatMap(p=>p.items.filter(item=>item.body).map(item=>item.text)).join('')),flat(card.text));
  for(const p of list){
   assert.equal(p.layout,n===0?'practice':'legacy');
   assert.ok(p.items.every(item=>!item.branch&&item.kind!=='chart'));
  }
 }
 const [file]=await Promise.all([page.waitForEvent('download'),page.evaluate(()=>window.save())]);
 const files=unzipSync(await readFile(await file.path()));
 assert.equal(Object.keys(files).filter(k=>/^ppt\/slides\/slide\d+\.xml$/u.test(k)).length,pages.length);
 for(const [i,p] of pages.entries()){
  await select.selectOption(String(i));
  const card=output.cards[p.cardIndex];
  const svg=frame.locator('svg.studio-deck-page');
  const xml=strFromU8(files['ppt/slides/slide'+(i+1)+'.xml']);
  const labels=await svg.evaluate(el=>{
   const frame=el.getBoundingClientRect();
   return [...el.querySelectorAll('text')].map(t=>{
    const r=t.getBoundingClientRect();
    return {label:t.textContent,inside:r.left>=frame.left-1&&r.right<=frame.right+1&&r.top>=frame.top-1&&r.bottom<=frame.bottom+1};
   });
  });
  assert.deepEqual(labels.filter(t=>!t.inside),[]);
  const content=labels.map(t=>flat(t.label));
  const editable=flat(xml.replace(/<[^>]+>/gu,''));
  for(const value of [card.heading,card.source,card.label,(i+1)+'/'+pages.length,...p.items.filter(t=>t.body).map(t=>t.text)]){
   assert.ok(content.some(t=>t.includes(flat(value))),'Missing SVG content on slide '+i);
   assert.ok(editable.includes(flat(value)),'Missing PPTX content on slide '+i);
  }
 }
 await page.setViewportSize({width:390,height:844});
 await select.selectOption('0');
 await frame.locator('.studio-deck-reading').waitFor();
 await frame.getByRole('button',{name:'全屏放映'}).click();
 await frame.locator('.studio-deck-reading').waitFor();
 assert.ok(await frame.evaluate(el=>{
  const svg=el.querySelector('svg.studio-deck-page').getBoundingClientRect();
  const controls=el.querySelector('.studio-deck-toolbar').getBoundingClientRect();
  return svg.width>200&&svg.bottom<=controls.top+1&&el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1;
 }));
 await page.keyboard.press('End');
 assert.equal(await select.inputValue(),String(pages.length-1));
 await page.keyboard.press('Escape');
 await frame.getByRole('button',{name:'全屏放映'}).waitFor();
 // A structured teacher artifact uses the same deck, rather than the
 // plain-text outline parser. Unstructured teaching products retain all
 // three usual export formats. Exercise both buttons, not just the helper.
 await page.evaluate(async entry=>(await import(entry)).showDownloads(),entry);
 for(const name of ['教师结构化课件','普通 Studio 课件']){
  const section=page.getByRole('region',{name}),button=section.getByRole('button',{name:'下载PPT',exact:true});
  const [saved]=await Promise.all([page.waitForEvent('download'),button.click()]);
  assert.equal(saved.suggestedFilename(),name+'.pptx');
  const exported=unzipSync(await readFile(await saved.path()));
  assert.equal(Object.keys(exported).filter(k=>/^ppt\/slides\/slide\d+\.xml$/u.test(k)).length,2);
  const first=strFromU8(exported['ppt/slides/slide1.xml']),second=strFromU8(exported['ppt/slides/slide2.xml']);
  assert.ok(first.includes('真实第一张')&&first.includes('## 示例')&&first.includes('实际正文')&&first.includes('来源：教师原件 · 第一章'));
  assert.ok(second.includes('真实第二张')&&second.includes('后续内容')&&second.includes('来源：教师原件 · 第二章'));
  assert.ok(!first.includes('提纲一')&&!first.includes('真实第二张'));
 }
 const outline=page.getByRole('region',{name:'教学提纲'});
 assert.ok(await outline.getByRole('button',{name:'PDF',exact:true}).isVisible());
 const [word]=await Promise.all([page.waitForEvent('download'),outline.getByRole('button',{name:'Word',exact:true}).click()]);
 assert.equal(word.suggestedFilename(),'教学提纲.docx');
 const doc=strFromU8(unzipSync(await readFile(await word.path()))['word/document.xml']);
 assert.ok(doc.includes('提纲一')&&doc.includes('提纲二'));
 const [outlineFile]=await Promise.all([page.waitForEvent('download'),outline.getByRole('button',{name:'PPT',exact:true}).click()]);
 const outlinePpt=unzipSync(await readFile(await outlineFile.path()));
 assert.equal(Object.keys(outlinePpt).filter(k=>/^ppt\/slides\/slide\d+\.xml$/u.test(k)).length,2);
 assert.ok(strFromU8(outlinePpt['ppt/slides/slide1.xml']).includes('提纲一'));
 assert.ok(strFromU8(outlinePpt['ppt/slides/slide2.xml']).includes('提纲二'));
 assert.equal(await page.evaluate(()=>window.downloadError),undefined);
 assert.deepEqual(errors,[]);
 console.log('Slide pagination, practice and legacy content, mobile projection and editable text passed',pages.length);
}finally{await browser?.close();await vite.close()}
