import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {studioOutputFromPublication} from '../src/learning-artifacts.ts';
import {outlineText,slideCitations} from '../src/studio-outline.ts';
import {strFromU8,unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import PptxGenJS from 'pptxgenjs';
import {buildPresentation,presentationBlob} from '../src/studio-deck-pptx.ts';
import {comparisonDeck,deck,publish,topics} from './studio-citation-fixture.mjs';

test('each citation is clickable and long page references still resolve after pagination and PPTX export',async t=>{
 const entry='/citation-check.js';
 const vite=await createServer({configFile:false,envFile:false,cacheDir:'node_modules/.vite-studio-citations',
  logLevel:'error',esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:0,hmr:false,watch:null},
  plugins:[{name:'citation-check',resolveId(id){if(id===entry)return id},load(id){
   if(id===entry)return `
    import {createElement as el} from 'react';
    import {createRoot} from 'react-dom/client';
    import {flushSync} from 'react-dom';
    import StudioDeck from '/src/studio-deck.tsx';
    import {deckPages} from '/src/studio-deck-layout.ts';
    const root=createRoot(document.querySelector('main'));
    export function show(output,key){
     window.clicked=[];
     const source=c=>el('button',{className:'origin',onClick:()=>window.clicked.push(c)},c.source+' · '+c.label);
     flushSync(()=>root.render(el(StudioDeck,{output,source,key})));
     return deckPages(output);
    }`;
  }}]});
 t.after(()=>vite.close());
 await vite.listen();
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const page=await browser.newPage(),origin=new URL(vite.resolvedUrls.local[0]).origin;
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/deck')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
  return route.continue();
 });
 await page.goto(origin+'/deck');
 const show=(output,key)=>page.evaluate(async args=>(await import(args.entry)).show(args.output,args.key),{entry,output,key});
 const output=deck();
 await show(output,'short');
 const origins=page.locator('.studio-deck .origin');
 assert.equal(await origins.count(),4);
 for(const button of await origins.all())await button.click();
 assert.deepEqual(await page.evaluate(()=>window.clicked),slideCitations(output,0));
 const select=page.getByRole('combobox',{name:'跳转到课件页'});
 await select.selectOption('6');
 assert.deepEqual(await origins.allTextContents(),['事务讲义.pdf · 回滚','查询讲义.pdf · 排序']);
 const long=topics.map((_,i)=>({source:'课'.repeat(245)+'甲乙丙丁戊'[i]+'.pdf',label:'节'.repeat(149)+'甲乙丙丁戊'[i]}));
 const large=deck(long),pages=await show(large,'large');
 assert.equal(await origins.count(),5);
 assert.ok(pages.filter(p=>p.cardIndex===1).length>1,'The first lesson must have a continuation');
 const blob=await presentationBlob(buildPresentation(PptxGenJS,'多处引用',pages));
 const files=unzipSync(new Uint8Array(await blob.arrayBuffer()));
 const flat=s=>s.replace(/\s/gu,'');
 const xml=i=>flat(strFromU8(files['ppt/slides/slide'+(i+1)+'.xml']).replace(/<[^>]+>/gu,''));
 const numbers=long.map((ref,i)=>{
  const index=pages.findIndex(p=>p.cardIndex===i+1);
  assert.ok(xml(index).includes(ref.source+'·'+ref.label));
  return index+1;
 });
 const marker='来源：详见第'+numbers.join('、')+'页';
 assert.ok(xml(0).includes(marker));
 assert.ok(flat(await page.locator('svg.studio-deck-page').textContent()).includes(marker));
 const publicDeck=studioOutputFromPublication(publish(large));
 assert.equal(outlineText(publicDeck),outlineText(large));
 assert.ok((await show(publicDeck,'public')).length>=large.cards.length);

 async function checkComparisons(output,key){
  const slides=await show(output,key);
  const pptx=await presentationBlob(buildPresentation(PptxGenJS,'章节对照',slides));
  const zip=unzipSync(new Uint8Array(await pptx.arrayBuffer()));
  const branch=page.locator('svg.studio-deck-page .studio-deck-branch text');
  const heading=id=>output.outline[id-1].heading;
  const parents=output.outline.filter(t=>t.parent==='K1').map(t=>t.heading);
  assert.deepEqual((await branch.allTextContents()).map(flat),[heading(1),...parents].map(flat));
  for(const [cardIndex,first,last] of [[2,3,7],[8,9,13]]){
   const index=slides.findIndex(p=>p.cardIndex===cardIndex);
   await select.selectOption(String(index));
   const expected=[heading(cardIndex),heading(first),heading(last)].map(flat);
   assert.deepEqual((await branch.allTextContents()).map(flat),expected);
   const refs=[first,last].map(i=>({source:output.cards[i].source,label:output.cards[i].label}));
   const labels=refs.map(r=>r.source+' · '+r.label);
   assert.deepEqual(await origins.allTextContents(),labels);
   for(const button of await origins.all())await button.click();
   assert.deepEqual(await page.evaluate(()=>window.clicked.slice(-2)),refs);
   const footer=flat('来源：'+labels.join('；'));
   assert.ok(flat(await page.locator('svg.studio-deck-page').textContent()).includes(footer));
   const slide=strFromU8(zip['ppt/slides/slide'+(index+1)+'.xml']);
   // Check individual native shapes, not mentions of both names in the question.
   const shapes=[...slide.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/gu)].map(m=>flat(m[0].replace(/<[^>]+>/gu,'')));
   for(const text of [...expected,footer])assert.ok(shapes.includes(text),text);
  }
 }
 await checkComparisons(comparisonDeck(),'comparisons');
 if(existsSync('local-data/studio-semantic-books/paired.json')){
  const {replayRevision}=await import('./studio-revision-replay.mjs');
  const {results}=await replayRevision();
  await checkComparisons(results.find(r=>r.output.slides).output,'textbooks');
 }
});
