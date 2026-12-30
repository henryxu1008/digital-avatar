import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {zipSync,strToU8} from 'fflate';
import {createFile} from 'mp4box';
import {fragmentLimit,fragmentSchema,indexedFragmentSchema,searchResultSchema} from '../shared/resource-search.ts';
import {splitText,parseResource} from '../server/teaching/resource-parser.ts';
import {indexResourceFragments,searchResources} from '../server/teaching/resource-search.ts';

const parse=(name,bytes)=>parseResource({name,size:bytes.byteLength,bytes});
const plain=async()=>undefined;
const sample=rows=>rows.map(([title,text],i)=>({
 resourceId:randomUUID(),revision:4,location:'第 '+(i+1)+' 页',title,text,
}));
const source=sample([
 ['概率论','均值与方差描述正态分布。'],
 ['Inference','A confidence interval estimates uncertainty.'],
 ['Measurement','用仪器重复测量得到数据。'],
]);
const valid=result=>{
 assert.equal(result.status,'ready');
 assert.ok(result.fragments.length);
 for(const item of result.fragments)fragmentSchema.parse(item);
 return result.fragments;
};

test('line numbers survive CRLF, blank lines and Unicode chunk boundaries',async()=>{
 const input='a'.repeat(1023)+'😀数值';
 const fragments=splitText(input+'\r\n\r\n第三行');
 assert.equal(fragments[0].text+fragments[1].text,input);
 assert.equal(fragments[1].location,'第 1 行 · 1024–1027');
 assert.equal(fragments[2].location,'第 3 行');
 assert.deepEqual(valid(await parse('notes.md',Buffer.from(input+'\r\n\r\n第三行'))),fragments);
 assert.equal((await parse('overview.txt',Buffer.from([0xff,0xfe]))).status,'failed');
 assert.equal((await parse('empty.txt',new Uint8Array())).status,'failed');
 assert.equal((await parse('legacy.doc',Buffer.from('old'))).status,'unsupported');
 assert.equal((await parse('invalid.json',Buffer.from('{'))).status,'failed');
 assert.equal((await parse('vtt.vtt',Buffer.from('WEBVTT\n\n00:00:10.100 --> 00:00:11.100\n课程'))).fragments[0].location,
  '00:00:10.100–00:00:11.100');
});

test('an incomplete, oversized or unavailable source never produces a partial index',async()=>{
 const tooLong=Buffer.from('x\n'.repeat(fragmentLimit+1));
 for(const result of [
  await parse('long.txt',tooLong),
  await parseResource({name:'large.pdf',size:64*1024**2+1,bytes:new Uint8Array()}),
  await parseResource({name:'large.mp4',size:500_000_001,bytes:new Uint8Array()}),
 ]){
  assert.equal(result.status,'unsupported');assert.deepEqual(result.fragments,[]);
 }
 assert.equal((await parseResource({name:'a.md',size:10,bytes:Buffer.from('x')})).status,'failed');
 async function* offline(){yield Buffer.from('x');throw Error('Source unavailable')}
 await assert.rejects(parseResource({name:'a.md',size:10,bytes:offline()}),/Source unavailable/);
});

test('Office XML uses original paragraph, slide part and sheet/row locations',async()=>{
 const office=(kind,files)=>parse('教材.'+kind,zipSync(Object.fromEntries(
  Object.entries(files).map(([key,value])=>[key,strToU8(value)]))));
 const doc=await office('docx',{
  'word/document.xml':'<w:document xmlns:w="urn:example"><w:p/><w:p><w:r><w:t>中文</w:t><w:t> &amp; English</w:t></w:r></w:p></w:document>',
  'word/media/unused.png':'unused',
 });
 assert.deepEqual(valid(doc),[{location:'第 2 段',text:'中文 & English'}]);
 const slide=await office('pptx',{'ppt/slides/slide10.xml':'<slide><p><t>十</t></p></slide>',
  'ppt/slides/slide2.xml':'<slide><p><t>二</t></p></slide>'});
 assert.deepEqual(valid(slide).map(r=>r.location),['幻灯片 2','幻灯片 10']);
 const table=await office('xlsx',{'xl/sharedStrings.xml':'<sst><si><t>结果</t></si></sst>',
  'xl/worksheets/sheet1.xml':'<sheet><row r="7"><c t="s"><v>0</v></c><c><v>12</v></c></row></sheet>'});
 assert.deepEqual(valid(table),[{location:'工作表 1 · 第 7 行',text:'结果 | 12'}]);
 assert.equal((await office('docx',{'word/document.xml':'<document><p>'})).status,'failed');
 assert.equal((await office('docx',{'unrelated.xml':'<p>bad</p>'})).status,'failed');
});

// Use a real text layer and xref table, not a string masquerading as a PDF.
function pdfFile(words){
 const body='BT /F1 12 Tf 20 200 Td ('+words+') Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
  '<< /Length '+body.length+' >>\nstream\n'+body+'\nendstream'];
 let file='%PDF-1.4\n',xref='0000000000 65535 f \n';
 for(const [i,body] of objects.entries()){
  xref+=String(file.length).padStart(10,'0')+' 00000 n \n';
  file+=i+1+' 0 obj\n'+body+'\nendobj\n';
 }
 return Buffer.from(file+'xref\n0 6\n'+xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+file.length+'\n%%EOF\n');
}
test('PDF pages distinguish searchable text, OCR needed, and failed parsing',async()=>{
 const first=await parse('book.pdf',pdfFile('Normal distribution'));
 assert.deepEqual(valid(first),[{location:'第 1 页',text:'Normal distribution'}]);
 assert.equal((await parse('scan.pdf',pdfFile(''))).status,'ocr');
 assert.equal((await parse('bad.pdf',Buffer.from('not a document'))).status,'failed');
});

test('MP4Box reads a split stream and preserves duration without inventing transcript text',async()=>{
 const file=createFile();
 file.addTrack({type:'avc1',timescale:1000,duration:3000});
 file.moov.mvhd.duration=3000;file.moov.mvhd.timescale=1000;
 const movie=new Uint8Array(file.getBuffer().buffer);
 async function* stream(){for(let i=0;i<movie.length;i+=17)yield movie.subarray(i,i+17)}
 const result=await parseResource({name:'lecture.mp4',size:movie.length,bytes:stream()});
 assert.equal(result.status,'media');
 assert.equal(result.fragments[0].location,'0–3.000 秒');
 assert.equal((await parse('bad.mp4',Buffer.from('not a video'))).status,'failed');
});

test('both engines and RRF see the same per-request authorized revision set',async()=>{
 for(const mode of ['text','vector','hybrid']){
  for(const [query,i] of [['正态分布',0],['confidence interval',1]]){
   const result=searchResultSchema.parse(await searchResources(source,query,mode,2,plain));
   assert.deepEqual(result.degraded,mode==='text'?[]:['vector']);
   const {score,...citation}=result.items[0];
   assert.ok(score>0);
   assert.deepEqual(citation,source[i]);
   const restricted=source.filter(r=>r.resourceId!==source[i].resourceId);
   const next=await searchResources(restricted,query,mode,2,plain);
   assert.ok(next.items.every(hit=>hit.resourceId!==source[i].resourceId));
   assert.ok(!JSON.stringify(next).includes(source[i].text));
   assert.deepEqual((await searchResources([],query,mode,2,plain)).items,[]);
  }
 }
});

test('incremental model vectors stay private and missing or mixed versions signal fallback',async()=>{
 const calls=[];
 const encoder=async()=>async texts=>{
  calls.push(texts.slice());
  return texts.map(t=>Array.from({length:384},(_,i)=>i===(t.includes('正态')||t==='normal distribution'?0:1)?100:0));
 };
 const fragments=source.map(({location,text})=>({location,text}));
 const features=await indexResourceFragments(fragments,encoder);
 assert.equal(calls.length,1);
 for(const f of features)indexedFragmentSchema.parse(f);
 const indexed=source.map((value,i)=>({...value,...features[i]}));
 const hit=await searchResources(indexed,'normal distribution','hybrid',1,encoder);
 assert.equal(hit.items[0].resourceId,source[0].resourceId);
 assert.deepEqual(hit.degraded,[]);
 assert.equal('vector' in hit.items[0],false);
 assert.equal('model' in hit.items[0],false);
 assert.deepEqual(calls[1],['normal distribution']);
 const old=[{...indexed[0],model:'older-model'},...indexed.slice(1)];
 const mixed=await searchResources(old,'正态分布','hybrid',2,encoder);
 assert.deepEqual(mixed.degraded,['vector']);
 assert.equal(calls.length,2);
 const failed=async()=>{throw Error('unavailable')};
 assert.deepEqual(await indexResourceFragments(features,failed),fragments);
 const degraded=await searchResources(indexed,'正态分布','hybrid',1,failed);
 assert.deepEqual(degraded.degraded,['vector']);
 assert.equal(degraded.items[0].resourceId,source[0].resourceId);
});
