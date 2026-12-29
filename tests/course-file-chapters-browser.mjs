import assert from 'node:assert/strict';
import {strToU8,zipSync} from 'fflate';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {createOutlineSampler} from '../src/studio-outline-sources.ts';
import {studioBrowserCache} from './studio-browser-cache.mjs';

function sample(sections,legacy=false){
 const sampler=createOutlineSampler({legacy});
 sampler.add({name:'课程目录',assetId:'course-file',sections});
 return sampler.result();
}

const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const paragraph=(value,style='',level)=>'<w:p><w:pPr>'+
 (style?'<w:pStyle w:val="'+style+'"/>':'')+
 (level===undefined?'':'<w:outlineLvl w:val="'+level+'"/>')+
 '</w:pPr><w:r><w:t>'+value+'</w:t></w:r></w:p>';
function wordFile(body,styles){
 const relation='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
 const relationships=(name,target)=>strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+relation+name+'" Target="'+target+'"/></Relationships>');
 const contentType='application/vnd.openxmlformats-officedocument.wordprocessingml.';
 return zipSync({
  '[Content_Types].xml':strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
   '<Override PartName="/word/document.xml" ContentType="'+contentType+'document.main+xml"/>'+
   (styles?'<Override PartName="/word/styles.xml" ContentType="'+contentType+'styles+xml"/>':'')+'</Types>'),
  '_rels/.rels':relationships('officeDocument','word/document.xml'),
  'word/document.xml':strToU8('<w:document xmlns:w="'+w+'"><w:body>'+body+'</w:body></w:document>'),
  ...styles&&{'word/_rels/document.xml.rels':relationships('styles','styles.xml'),
   'word/styles.xml':strToU8('<w:styles xmlns:w="'+w+'">'+styles+'</w:styles>')}
 });
}

// Five real pages, one wrapper bookmark, direct and named local destinations.
function pdfFile(mode='normal'){
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R '+(mode==='none'?'':'/Outlines 14 0 R /Names << /Dests << /Names [(review) [10 0 R /Fit]] >> >>')+' >>',
  '<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R 10 0 R 12 0 R] /Count 5 >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
 ];
 for(const title of ['Cover','Theory','Example','Review','Practice']){
  const content='BT /F1 12 Tf 20 200 Td ('+title+') Tj ET';
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(objects.length+2)+' 0 R >>',
   '<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream');
 }
 if(mode!=='none')objects.push(
  '<< /Type /Outlines /First 15 0 R /Last 15 0 R /Count 4 >>',
  '<< /Title (Book) /Parent 14 0 R /First 16 0 R /Last 18 0 R /Count 3 /Dest [4 0 R /Fit] >>',
  '<< /Title (Learning) /Parent 15 0 R /Next 17 0 R /Dest [6 0 R /Fit] >>',
  '<< /Title (Learning) /Parent 15 0 R /Prev 16 0 R /Next 18 0 R /A << /S /GoTo /D (review) >> >>',
  '<< /Title ('+'X'.repeat(180)+') /Parent 15 0 R /Prev 17 0 R /Dest ['+(mode==='ambiguous'?10:12)+' 0 R /Fit] >>'
 );
 let file='%PDF-1.4\n',xref='0000000000 65535 f \n';
 objects.forEach((value,i)=>{
  xref+=String(file.length).padStart(10,'0')+' 00000 n \n';
  file+=i+1+' 0 obj\n'+value+'\nendobj\n';
 });
 const count=objects.length+1;
 return strToU8(file+'xref\n0 '+count+'\n'+xref+'trailer\n<< /Size '+count+' /Root 1 0 R >>\nstartxref\n'+file.length+'\n%%EOF\n');
}

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const cache=await studioBrowserCache();
const server=await createServer({
 configFile:false,envFile:false,cacheDir:cache.cacheDir,logLevel:'error',
 optimizeDeps:{entries:['src/course-files.ts','src/course-file-archive.ts']},server:{host,port,strictPort:true,hmr:false}
});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage();
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Chapters</title>'});
  return route.continue();
 });
 await page.goto(origin+'/fixture');
 async function check(bytes,extension='docx',legacy){
  const {before,chapters,after,repeat,archiveUnchanged}=await page.evaluate(async({data,extension,legacy})=>{
   const api=await import('/src/course-files.ts');
   const {exportCourseFile}=await import('/src/course-file-archive.ts');
   const file=new File([new Uint8Array(data)],'课程.'+extension);
   const asset=await api.prepareCourseFile(file);
   const archive=async()=>JSON.stringify(await Array.fromAsync(exportCourseFile(asset)));
   if(legacy){
    await api.discardCourseFile(asset);
    const {saveCourseDraft}=await import('/src/course-file-store.ts');
    await saveCourseDraft(asset.id,{blob:file,sections:legacy});
   }
   try{
    const before=await api.loadCourseSections(asset);
    const original=await archive();
    const chapters=await api.loadCourseChapterSections(asset);
    const after=(await api.loadCourseFile(asset)).sections;
    const repeat=await api.loadCourseChapterSections(asset);
    return {before,chapters,after,repeat,archiveUnchanged:original===await archive()};
   }finally{await api.discardCourseFile(asset)}
  },{data:[...bytes],extension,legacy});
  assert.deepEqual(before,after,'提取章节不能改变预览和检索的原始记录');
  assert.ok(archiveUnchanged,'提取章节不能改变资料备份');
  assert.deepEqual(chapters,repeat,'相同资料重试必须得到相同的章节边界');
  assert.equal(chapters.map(s=>s.text).join('\n'),before.map(s=>s.text).join('\n'));
  return {before,chapters};
 }

 const styled=wordFile(
  paragraph('导读')+paragraph('向量表示','Heading1')+paragraph('向量正文')+
  paragraph('低级标题','Heading2')+paragraph('仍为正文','Heading1',9)+paragraph('基向量','custom')+
  paragraph('线性组合','cycle')+paragraph('运算规则','',0)+paragraph('内积与外积')+
  paragraph('向量表示','标题1')+paragraph('复习材料'),
  '<w:style w:type="paragraph" w:styleId="21"><w:name w:val="标题 1"/></w:style>'+
  '<w:style w:type="paragraph" w:styleId="custom"><w:basedOn w:val="21"/></w:style>'+
  '<w:style w:type="paragraph" w:styleId="cycle"><w:basedOn w:val="cycle"/></w:style>'
 );
 const word=await check(styled);
 assert.deepEqual(word.before.map(s=>s.label),['文档正文']);
 assert.deepEqual(word.chapters,[
  {label:'文档正文',text:'导读'},
  {label:'向量表示',chapter:'向量表示',chapterId:1,text:'向量表示\n向量正文\n低级标题\n仍为正文'},
  {label:'基向量',chapter:'基向量',chapterId:2,text:'基向量\n线性组合'},
  {label:'运算规则',chapter:'运算规则',chapterId:3,text:'运算规则\n内积与外积'},
  {label:'向量表示',chapter:'向量表示',chapterId:4,text:'向量表示\n复习材料'}
 ]);
 assert.deepEqual(sample(word.before,true).sources.map(s=>s.section),['文档正文']);
 assert.deepEqual(sample(word.chapters).sources.map(s=>s.section),['文档正文','向量表示','基向量','运算规则','向量表示（2）']);
 const child=await check(wordFile(paragraph('总标题','Heading1')+paragraph('向量','unit')+paragraph('矩阵','Heading2'),
  '<w:style w:type="paragraph" w:styleId="unit"><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>'));
 assert.deepEqual(child.chapters.map(s=>s.label),['文档正文','向量','矩阵']);
 const single=await check(wordFile(paragraph('仅一个标题','Heading1')+paragraph('第一章 原始正文')));
 assert.deepEqual(single.chapters,single.before);
 const legacy=[{label:'文档正文',text:'旧版解析器保存的不同正文'}];
 assert.deepEqual((await check(styled,'docx',legacy)).chapters,legacy);

 const pdf=await check(pdfFile(),'pdf');
 assert.deepEqual(pdf.before,['Cover','Theory','Example','Review','Practice'].map((text,i)=>({label:'第 '+(i+1)+' 页',text})));
 const suffix=' · 第 5 页';
 assert.deepEqual(pdf.chapters,[
  pdf.before[0],
  {...pdf.before[1],chapter:'Learning · 第 2–3 页',chapterId:1},
  {...pdf.before[2],chapter:'Learning · 第 2–3 页',chapterId:1},
  {...pdf.before[3],chapter:'Learning · 第 4 页',chapterId:2},
  {...pdf.before[4],chapter:'X'.repeat(150-suffix.length)+suffix,chapterId:3}
 ]);
 const {coverage,sources}=sample(pdf.chapters);
 assert.equal(coverage.sectionCount,4);
 assert.deepEqual(sources.map(s=>[s.section,s.text]),pdf.chapters.map(s=>[s.chapter??s.label,s.text]));
 assert.deepEqual(sample(pdf.before,true).sources.map(s=>s.section),pdf.before.map(s=>s.label));
 for(const mode of ['none','ambiguous']){
  const {before,chapters}=await check(pdfFile(mode),'pdf');
  assert.deepEqual(chapters,before);
 }
 console.log('Course file native DOCX headings, PDF outline destinations, page ranges and legacy sections passed');
}finally{
 await browser?.close();
 await server.close();
 await cache.close();
}
