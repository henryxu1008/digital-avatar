import assert from 'node:assert/strict';
import test from 'node:test';
import {strFromU8,unzipSync} from 'fflate';
import PptxGenJS from 'pptxgenjs';
import {buildPresentation,presentationBlob} from '../src/studio-deck-pptx.ts';

const page=(...items)=>({background:'F2F7FA',layout:'concept',heading:'课程',cardIndex:0,part:0,items});
const text={kind:'text',x:96,y:48,w:480,h:64,size:24,lineHeight:32,align:'center',bold:true,
 color:'263452',text:'课程 <导论> & 方法\n第二行'};
const chart={kind:'chart',x:640,y:144,w:528,h:384,color:'2466B5',unit:'%',labels:['甲组','乙组','丙组'],values:[42,17.5,0]};
async function unpack(pages){
 const blob=await presentationBlob(buildPresentation(PptxGenJS,'教学 & 课件',pages));
 assert.equal(blob.type,'application/vnd.openxmlformats-officedocument.presentationml.presentation');
 return unzipSync(new Uint8Array(await blob.arrayBuffer()));
}

test('deck keeps 16:9 coordinates, native text, line spacing and editable branch shapes in drawing order',async()=>{
 const files=await unpack([page(
  {kind:'rect',x:0,y:0,w:1280,h:30,color:'195344'},
  {kind:'line',x:96,y:144,w:240,h:0,color:'87ACDC',stroke:2},
  {kind:'line',x:336,y:144,w:0,h:96,color:'87ACDC',stroke:2},
  text
 ),page({...text,text:'来源：教学大纲 · 第一节',align:'right'})]);
 assert.match(strFromU8(files['ppt/presentation.xml']),/<p:sldSz cx="12192000" cy="6858000"/);
 assert.match(strFromU8(files['docProps/core.xml']),/<dc:title>教学 &amp; 课件<\/dc:title>/);
 const slide=strFromU8(files['ppt/slides/slide1.xml']);
 assert.doesNotMatch(slide,/<p:pic>/);
 assert.match(slide,/<p:bg>.*?F2F7FA/);
 const shapes=slide.match(/<p:sp>[\s\S]*?<\/p:sp>/g);
 assert.equal(shapes.length,4);
 assert.match(shapes[0],/prst="rect".*?195344.*?<a:ln><\/a:ln>/);
 assert.match(shapes[1],/<a:off x="914400" y="1371600"\/><a:ext cx="2286000" cy="0"\/>.*?prst="line".*?<a:ln w="19050">/);
 assert.match(shapes[2],/<a:off x="3200400" y="1371600"\/><a:ext cx="0" cy="914400"\/>.*?prst="line"/);
 assert.match(shapes[3],/<a:off x="914400" y="457200"\/><a:ext cx="4572000" cy="609600"\/>/);
 assert.match(shapes[3],/wrap="none" lIns="0" tIns="0" rIns="0" bIns="0".*?anchor="ctr"/);
 assert.match(shapes[3],/<a:pPr algn="ctr".*?<a:rPr [^>]*sz="1800"[^>]*b="1".*?<a:ea typeface="Microsoft YaHei"/);
 assert.equal(shapes[3].match(/<a:lnSpc><a:spcPts val="2400"\/><\/a:lnSpc>/g)?.length,2);
 assert.match(shapes[3],/<a:t>课程 &lt;导论&gt; &amp; 方法<\/a:t>.*?<a:t>第二行<\/a:t>/);
 assert.match(strFromU8(files['ppt/slides/slide2.xml']),/algn="r".*?来源：教学大纲 · 第一节/);
});

test('each native bar chart keeps its order, literal units and editable worksheet including zeros',async()=>{
 const input=[chart,{...chart,unit:'万元',labels:['甲','乙'],values:[0,0.125]}];
 const copy=structuredClone(input);
 const files=await unpack(input.map(item=>page(item)));
 assert.deepEqual(input,copy);
 for(const [index,{labels,values,unit}] of input.entries()){
  const slide=strFromU8(files['ppt/slides/slide'+(index+1)+'.xml']);
  assert.match(slide,/<p:graphicFrame>.*?<a:off x="6096000" y="1371600"\/><a:ext cx="5029200" cy="3657600"\/>.*?<c:chart /);
  const rels=strFromU8(files['ppt/slides/_rels/slide'+(index+1)+'.xml.rels']);
  const id=rels.match(/charts\/chart(\d+)\.xml/)[1];
  const xml=strFromU8(files['ppt/charts/chart'+id+'.xml']);
  assert.match(xml,/<c:barDir val="bar"\/>.*?2466B5/);
  assert.match(xml,/<c:catAx>.*?<c:orientation val="maxMin"/);
  assert.match(xml,/<c:showVal val="1"\/>.*?<c:showPercent val="0"\/>/);
  assert.ok(xml.includes('formatCode="General&quot;'+unit+'&quot;"'));
  const chartRels=strFromU8(files['ppt/charts/_rels/chart'+id+'.xml.rels']);
  const book=unzipSync(files['ppt/'+chartRels.match(/(embeddings\/[^"]+\.xlsx)/)[1]]);
  const strings=strFromU8(book['xl/sharedStrings.xml']);
  const cells=strFromU8(book['xl/worksheets/sheet1.xml']);
  const table=strFromU8(book['xl/tables/table1.xml']);
  assert.ok(table.includes('ref="A1:B'+(values.length+1)+'"'));
  assert.ok(cells.includes('<tableParts count="1"><tablePart r:id="rId1"/></tableParts>'));
  assert.match(strFromU8(book['xl/worksheets/_rels/sheet1.xml.rels']),/Id="rId1".*Target="\.\.\/tables\/table1.xml"/);
  assert.ok(table.includes('name="类别"')&&strings.includes('<t>类别</t>'));
  assert.match(strFromU8(book['xl/styles.xml']),/<cellStyleXfs .*<cellXfs .*<cellStyle name="Normal" xfId="0"/);
  assert.ok(strings.includes('<t>'+unit+'</t>'));
  for(const [i,value] of values.entries()){
   assert.ok(xml.includes('<c:pt idx="'+i+'"><c:v>'+value+'</c:v></c:pt>'));
   assert.ok(xml.includes('<c:pt idx="'+i+'"><c:v>'+labels[i]+'</c:v></c:pt>'));
   assert.ok(strings.includes('<t>'+labels[i]+'</t>'));
   assert.ok(cells.includes('<c r="B'+(i+2)+'"><v>'+value+'</v></c>'));
  }
 }
});

test('export rejects invalid page bounds, overflowing lines and mismatched chart data before writing',()=>{
 for(const item of [{...text,x:1270},{...text,h:63},{...chart,values:[1]},{...chart,values:[42,NaN,0]}]){
  assert.throws(()=>buildPresentation(PptxGenJS,'课程',[page(item)]),/排版检查/);
 }
});
