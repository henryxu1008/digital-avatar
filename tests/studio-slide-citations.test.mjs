import assert from 'node:assert/strict';
import test from 'node:test';
import {strFromU8,unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import PptxGenJS from 'pptxgenjs';
import {readOutlineResult,publicOutlineContent} from '../shared/studio-outline.mjs';
import {publicationContentForArtifact,studioOutputFromPublication} from '../src/learning-artifacts.ts';
import {outlineText,slideCitations} from '../src/studio-outline.ts';
import {buildPresentation,presentationBlob} from '../src/studio-deck-pptx.ts';

const topics=['左连接','多列排序','分组过滤','窗口统计','事务保存点'];
const locations=[
 {source:'查询讲义.pdf',label:'连接'},{source:'查询讲义.pdf',label:'排序'},
 {source:'统计讲义.pdf',label:'统计'},{source:'统计讲义.pdf',label:'统计'},
 {source:'事务讲义.pdf',label:'回滚'}
];
function deck(refs=locations){
 const sources=refs.map(({source:material,label:section},i)=>({
  id:'D'+(i+1),material,section,text:'教师核对原文：'+topics[i]+'的使用条件。'
 }));
 const outline=topics.map((heading,i)=>({id:'K'+(i+1),parent:i?'K1':null,heading,
  text:heading+'的使用条件',source:sources[i].id,evidence:sources[i].text}));
 const body=outline.map(({id:topic,heading,text})=>({topic,heading,type:'concept',bullets:[text]}));
 if(refs!==locations)body[0].bullets=topics.map(s=>s+'与左连接的使用条件如何区别？请结合讲义中的案例，逐一解释判断依据及注意事项。');
 const slides=[
  {topic:'K1',type:'objective',heading:'学习目标',bulletTopics:outline.map(t=>t.id),bullets:topics.map(s=>'理解'+s)},
  ...body,
  {topic:'K5',type:'summary',heading:'要点回顾',bulletTopics:['K5','K2','K5'],bullets:['使用保存点','排序条件','回滚操作']}
 ];
 const result=readOutlineResult({kind:'课件PPT',sources},JSON.stringify({outline,slides}));
 assert.equal(result.issue,null);
 return result.output;
}
const publish=studio=>publicationContentForArtifact({kind:studio.kind,studio});

test('citations follow the bullets and deduplicate by file and location, including repeated topics',()=>{
 const output=deck();
 assert.deepEqual(slideCitations(output,0),[locations[0],locations[1],locations[2],locations[4]]);
 assert.deepEqual(slideCitations(output,2),[locations[1]]);
 assert.deepEqual(slideCitations(output,6),[locations[4],locations[1]]);
 const pages=outlineText(output).split('\n\n');
 assert.ok(pages[0].endsWith('来源：查询讲义.pdf · 连接；查询讲义.pdf · 排序；统计讲义.pdf · 统计；事务讲义.pdf · 回滚'));
 assert.ok(pages.at(-1).endsWith('来源：事务讲义.pdf · 回滚；查询讲义.pdf · 排序'));
 assert.doesNotMatch(outlineText(output,true),/来源：/);
});

test('public V1 snapshots retain the locations without quoting or publishing private structure',()=>{
 const output=deck(),before=structuredClone(output);
 const raw=publish(output),view=studioOutputFromPublication(raw);
 assert.equal(publicOutlineContent(raw,output.kind),raw);
 assert.doesNotMatch(raw,/教师核对原文|K[1-5]|D[1-5]|evidence|bulletTopics|outline|slides/);
 assert.deepEqual(output,before);
 assert.equal(view.cards[1].source,locations[0].source);
 assert.equal(view.cards[1].label,locations[0].label);
 assert.equal(outlineText(view),outlineText(output));
});

test('legacy or stale projections fall back to the current location',()=>{
 const output=deck(),legacy={kind:output.kind,cards:[output.cards[0]]};
 assert.deepEqual(slideCitations(legacy,0),[locations[0]]);
 assert.deepEqual(slideCitations(legacy,8),[]);
 assert.equal(studioOutputFromPublication(publish(legacy)).cards[0].label,locations[0].label);
 for(const edit of [
  o=>{delete o.slides[0].bulletTopics},o=>{o.slides[0].bulletTopics.pop()},
  o=>{o.slides[0].bulletTopics[1]='K9'},o=>{o.cards[2].text='已修改的内容'},
  o=>{o.slides[0].bulletTopics.reverse()}
 ]){
  const changed=structuredClone(output);
  edit(changed);
  assert.deepEqual(slideCitations(changed,0),[locations[0]]);
 }
});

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
});
