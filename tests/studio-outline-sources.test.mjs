import test from 'node:test';
import assert from 'node:assert/strict';
import {createOutlineSampler,outlinePartSize} from '../src/studio-outline-sources.ts';

function book(name,count){
 return {name,assetId:name+'-v1',sections:Array.from({length:count},(_,i)=>({
  label:'第'+(i+1)+'章',text:name+'正文'+(i+1)
 }))};
}

test('cooperative reads preserve synchronous results, range boundaries and digests byte for byte',async()=>{
 const sources=[book('前册',17),book('后册',11)];
 sources[0].sections[4].text='一个完整的学习目标是了解分类算法。'.repeat(3100);
 for(const options of [{course:true},{course:true,part:2},{part:1},{legacy:true}]){
  const sync=createOutlineSampler(options),deferred=createOutlineSampler(options);
  for(const file of sources){
   sync.add(file);
   await deferred.addAsync(file,new AbortController().signal);
  }
  assert.equal(JSON.stringify(deferred.result()),JSON.stringify(sync.result()));
  assert.deepEqual(deferred.ranges(),sync.ranges());
 }
});

test('a scheduled cancellation interrupts a single long file between chapters',async()=>{
 const file=book('教材',5000),sampler=createOutlineSampler({course:true});
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),0);
 try{
  await assert.rejects(sampler.addAsync(file,controller.signal),{name:'AbortError'});
  await assert.rejects(sampler.addAsync(file,controller.signal),{name:'AbortError'});
 }finally{clearTimeout(timer)}
});

test('outline quotas sample the entire length of both books, including the final chapters',()=>{
 const sampler=createOutlineSampler();
 sampler.add(book('甲',120));
 sampler.add(book('乙',120));
 const {sources,coverage}=sampler.result();
 assert.deepEqual(sources.map(s=>s.id),Array.from({length:12},(_,i)=>'D'+(i+1)));
 assert.equal(coverage.totalChunks,240);
 assert.equal(coverage.sentChunks,12);
 assert.equal(coverage.sectionCount,240);
 assert.equal(coverage.files.length,2);
 for(const file of coverage.files){
  const chapters=[1,25,49,72,96,120];
  assert.equal(file.totalChunks,120);
  assert.equal(file.sentChunks,6);
  assert.deepEqual(file.sections,chapters.map(i=>'第'+i+'章'));
  assert.deepEqual(sources.filter(s=>s.material===file.material).map(s=>s.text),chapters.map(i=>file.material+'正文'+i));
 }
 assert.doesNotMatch(JSON.stringify(coverage),/正文|-v1/);
});

test('empty files remain visible and unused slots from short or duplicate text are reassigned',()=>{
 const sampler=createOutlineSampler();
 assert.deepEqual(sampler.result(),{sources:[],coverage:{totalChunks:0,sentChunks:0,sectionCount:0,files:[]}});
 sampler.add({name:'扫描件',assetId:'a',sections:[{label:'空白',text:'  \n '}]});
 const short=book('短文',2);
 short.sections.push({label:'重复页',text:' '+short.sections[0].text+' '});
 sampler.add(short);
 sampler.add(book('长文',90));
 const {sources,coverage}=sampler.result();
 assert.deepEqual(coverage.files[0],{material:'扫描件',totalChunks:0,sentChunks:0,sections:[]});
 assert.deepEqual(coverage.files[1],{material:'短文',totalChunks:3,sentChunks:2,sections:['第1章','第2章']});
 assert.equal(coverage.sectionCount,93);
 assert.equal(coverage.totalChunks,93);
 assert.equal(coverage.files[2].sentChunks,10);
 assert.equal(new Set(sources.map(s=>s.text)).size,12);
 assert.equal(sources.at(-1).section,'第90章');
});

test('more files than slots report every omitted file, with no guessed chapter labels',()=>{
 const sampler=createOutlineSampler();
 for(let i=1;i<=13;i++)sampler.add(book('资料'+i,1));
 const {sources,coverage}=sampler.result();
 assert.equal(sources.length,12);
 assert.equal(sources[0].material,'资料1');
 assert.equal(sources.at(-1).material,'资料13');
 assert.equal(coverage.files.length,13);
 assert.equal(coverage.totalChunks,13);
 assert.equal(coverage.sentChunks,12);
 const omitted=coverage.files.filter(file=>file.sentChunks===0);
 assert.equal(omitted.length,1);
 assert.equal(omitted[0].totalChunks,1);
 assert.deepEqual(omitted[0].sections,[]);
 assert.ok(sources.every(s=>s.material!==omitted[0].material));
});

test('sentence boundaries and hard cuts preserve exact source text and Unicode pairs',()=>{
 const sampler=createOutlineSampler();
 const first='甲'.repeat(610)+'。',second='乙'.repeat(699)+'🚀'+'丙'.repeat(25);
 const text=first+second,label='章'.repeat(149)+'📕';
 sampler.add({name:'讲义',assetId:'b',sections:[{label,text}]});
 const {sources,coverage}=sampler.result();
 assert.equal(sources[0].text,first);
 assert.equal(sources.map(s=>s.text).join(''),text);
 assert.ok(sources.every(s=>s.text.length<=700&&s.section.length<=150&&!/[\ud800-\udfff]/u.test(s.text+s.section)));
 assert.equal(coverage.sectionCount,1);
 assert.equal(coverage.sentChunks,3);
 assert.deepEqual(coverage.files[0].sections,['章'.repeat(149)]);
});

test('identical text in different files preserves provenance and results are independent snapshots',()=>{
 const sampler=createOutlineSampler(),file=book('原文',1);
 sampler.add(file);
 sampler.add({...file,name:'译本',assetId:'other'});
 file.sections[0].text='已改写';
 const first=sampler.result();
 assert.deepEqual(first.sources.map(s=>[s.material,s.text]),[['原文','原文正文1'],['译本','原文正文1']]);
 first.sources[0].text='改动';
 first.coverage.files[0].sections.length=0;
 const second=sampler.result();
 assert.equal(second.sources[0].text,'原文正文1');
 assert.deepEqual(second.coverage.files[0].sections,['第1章']);
});

const blocks=count=>Array.from({length:count},(_,i)=>String.fromCodePoint(0x4e00+i).repeat(700));

test('a very long opening chapter does not crowd out short chapters, even across materials',()=>{
 const intro='从图书管理入手，先确定书名与书号分别标识什么，再讨论副本与馆藏之间的关系。';
 const heavy=book('长篇',1),short=book('短篇',11);
 heavy.sections[0].text=intro+blocks(120).join('');
 for(const files of [[heavy,short],[short,heavy],[{...heavy,sections:[...heavy.sections,...short.sections]}]]){
  const sampler=createOutlineSampler();
  files.forEach(sampler.add);
  const {sources,coverage}=sampler.result();
  assert.equal(sources.length,12);
  assert.equal(coverage.sectionCount,12);
  assert.equal(coverage.selection,undefined);
  assert.equal(sampler.ranges().length,1);
  assert.deepEqual(new Set(sources.map(s=>s.text)),new Set([intro,...short.sections.map(s=>s.text)]));
 }
});

test('spare slots are redistributed fairly after chapter coverage and keep the first and last excerpts',()=>{
 const sampler=createOutlineSampler(),body=blocks(50);
 for(const name of ['甲','短','乙']){
  const file=book(name,name==='短'?2:1);
  if(name!=='短')file.sections[0].text=body.join('');
  sampler.add(file);
 }
 const {sources,coverage}=sampler.result();
 assert.deepEqual(coverage.files.map(f=>f.sentChunks),[5,2,5]);
 for(const name of ['甲','乙'])assert.deepEqual(
  sources.filter(s=>s.material===name).map(s=>s.text),[0,12,25,37,49].map(i=>body[i]));
});

test('volumes partition distinct chapters across files, including duplicates before and after the cut',()=>{
 assert.equal(outlinePartSize,12);
 const a=book('上册',13),b=book('下册',12);
 a.sections.splice(2,0,{label:'空白',text:'  \n '},{label:'重印',text:a.sections[0].text});
 a.sections.push({label:'再印',text:' '+a.sections[11].text+' '});
 const tail=blocks(20);
 b.sections.at(-1).text=tail.join('');
 const expected=[...book('上册',13).sections,...b.sections].map(s=>s.label);
 const seen=[];
 for(const part of [0,1,2,3]){
  const sampler=createOutlineSampler({part});
  sampler.add(a);sampler.add(b);
  const ranges=sampler.ranges();
  assert.deepEqual(ranges,[
   {first:'上册 · 第1章',last:'上册 · 第12章'},
   {first:'上册 · 第13章',last:'下册 · 第11章'},
   {first:'下册 · 第12章',last:'下册 · 第12章'}
  ]);
  ranges[1].first='覆盖';
  assert.equal(sampler.ranges()[1].first,'上册 · 第13章');
  const {sources,coverage}=sampler.result();
  assert.deepEqual(coverage.selection,{available:25,part});
  assert.equal(coverage.sectionCount,27);
  assert.equal(coverage.totalChunks,46);
  assert.equal(coverage.sentChunks,12);
  assert.deepEqual(coverage.files.map(f=>f.sentChunks),[[6,6],[12,0],[1,11],[0,12]][part]);
  assert.deepEqual(sources.map(s=>s.id),Array.from({length:12},(_,i)=>'D'+(i+1)));
  assert.doesNotMatch(JSON.stringify(coverage),/上册 · |下册 · |重印|再印/);
  if(part)seen.push(...coverage.files.flatMap(f=>f.sections));
  if(part===3){
   assert.ok(sources.every(s=>s.section==='第12章'&&s.material==='下册'&&tail.includes(s.text)));
   assert.equal(sources[0].text,tail[0]);
   assert.equal(sources.at(-1).text,tail.at(-1));
  }
 }
 assert.deepEqual(seen,expected);
});

test('a partial final volume never takes extra chapters from adjacent volumes',()=>{
 const sampler=createOutlineSampler({part:2});
 for(let i=1;i<=14;i++)sampler.add(book('材料'+i,1));
 const {sources,coverage}=sampler.result();
 assert.deepEqual(sources.map(s=>s.material),['材料13','材料14']);
 assert.equal(coverage.files.length,14);
 assert.equal(coverage.sentChunks,2);
 assert.deepEqual(coverage.selection,{available:14,part:2});
 for(const part of [-1,0.5,NaN,Infinity,3,'1']){
  const invalid=createOutlineSampler({part});
  invalid.add(book('材料',14));
  assert.throws(()=>invalid.result(),RangeError);
 }
 assert.throws(()=>createOutlineSampler({part:1}).result(),RangeError);
});

test('colliding chapter titles remain distinct across volumes even after Unicode-safe shortening',()=>{
 const file=book('讲义',14),long='章'.repeat(146)+'📕'.repeat(2);
 file.sections[0].label='练习';
 file.sections[1].label='练习（2）';
 file.sections[2].label='练习';
 file.sections[11].label=long+'上';
 file.sections[12].label=long+'下';
 const labels=[];
 for(const part of [1,2]){
  const sampler=createOutlineSampler({part});
  sampler.add(file);
  const {sources,coverage}=sampler.result();
  assert.deepEqual(sources.map(s=>s.section),coverage.files[0].sections);
  labels.push(...coverage.files[0].sections);
 }
 assert.equal(new Set(labels).size,14);
 assert.deepEqual(labels.slice(0,3),['练习','练习（2）','练习（3）']);
 assert.equal(labels[11],long);
 assert.ok(labels.every(label=>label.length<=150&&!/[\ud800-\udfff]/u.test(label)));
});

test('legacy Word paragraphs split only at explicit standalone headings and retain the preface',()=>{
 const preface='课程说明\r\n第一章介绍了数据库。\r\nChapter 5 explains the indexes.\r\n';
 const first='第 一 章 基础\r\n讲解第一章与第二章的区别。\r\n';
 const second='Chapter II: Indexes\n正文包含 # 记号\n';
 const third='## 练习题 ##\n#不是标题\n第三章总结上面的例子';
 for(const text of [preface,preface+first,preface+first+second+third]){
  const sampler=createOutlineSampler();
  sampler.add({name:'课本.docx',sections:[{label:'文档正文',text}]});
  const {sources,coverage}=sampler.result();
  if(text.endsWith(third)){
   assert.deepEqual(coverage.files[0].sections,['文档正文','第 一 章 基础','Chapter II: Indexes','练习题']);
   assert.deepEqual(sources.map(s=>s.text),[preface.trim(),first.trim(),second.trim(),third]);
  }else assert.deepEqual(sources,[{id:'D1',material:'课本.docx',section:'文档正文',text:text.trim()}]);
 }
});

test('native PDF bookmarks group all their pages without merging distinct same-name Word chapters',()=>{
 const sampler=createOutlineSampler(),chapter='机器学习 · 第 1–20 页';
 sampler.add({name:'讲义.pdf',sections:[
  ...Array.from({length:20},(_,i)=>({label:'第 '+(i+1)+' 页',chapterId:1,chapter,text:'页正文'+(i+1)})),
  {label:'第 21 页',chapter:'小结 · 第 21 页',chapterId:2,text:'本章小结'}
 ]});
 sampler.add({name:'教案.docx',sections:[
  {label:'练习',chapter:'练习',chapterId:1,text:'第一个练习'},
  {label:'练习',chapter:'练习',chapterId:2,text:'第二个练习'}
 ]});
 const {sources,coverage}=sampler.result();
 assert.equal(coverage.sectionCount,4);
 assert.equal(coverage.totalChunks,23);
 assert.equal(coverage.selection,undefined);
 assert.equal(sources.length,12);
 assert.deepEqual(coverage.files.map(f=>f.sections),[[chapter,'小结 · 第 21 页'],['练习','练习（2）']]);
 assert.ok(sources.slice(0,9).every(s=>s.section===chapter));
 assert.equal(sources[0].text,'页正文1');
 assert.equal(sources[8].text,'页正文20');
 assert.deepEqual(sampler.ranges(),[{first:'讲义.pdf · '+chapter,last:'教案.docx · 练习（2）'}]);
});

test('legacy retries exactly replay flat quotas, original Word labels and page provenance',()=>{
 const sampler=createOutlineSampler({legacy:true}),body=blocks(31);
 const file=book('讲义',1);
 file.sections[0].text=body.join('');
 sampler.add(file);
 const contents='第一章 入门\n正文一\n第二章 实践\n正文二';
 const word=createOutlineSampler({legacy:true});
 word.add({name:'讲义.docx',sections:[{label:'文档正文',text:contents}]});
 assert.deepEqual(word.result().sources,[{id:'D1',material:'讲义.docx',section:'文档正文',text:contents}]);
 sampler.add({name:'课程',sections:[
  {label:'文档正文',text:contents},
  ...Array.from({length:10},(_,i)=>({label:'第'+i+'页',chapter:'同一章节',chapterId:1,text:'页'+i}))
 ]});
 const {sources,coverage}=sampler.result();
 assert.deepEqual(sources.map(s=>s.text),[...[0,6,12,18,24,30].map(i=>body[i]),contents,'页1','页3','页5','页7','页9']);
 assert.deepEqual(coverage,{files:[
  {material:'讲义',totalChunks:31,sentChunks:6,sections:['第1章']},
  {material:'课程',totalChunks:11,sentChunks:6,sections:['文档正文','第1页','第3页','第5页','第7页','第9页']}
 ],totalChunks:42,sentChunks:12,sectionCount:12});
 assert.deepEqual(sampler.ranges(),[]);
});
