import type {LearningArtifact} from './learning-artifacts';
import {downloadStudioFile} from './studio-download';

const W=595,H=842,M=45,BOTTOM=H-56,scale=2;
const fontFamily='"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
const hex=(n:number,digits:number)=>n.toString(16).padStart(digits,'0');
const utf16=(s:string)=>s.split('').map(c=>hex(c.charCodeAt(0),4)).join('');
type Line={text:string;x:number;y:number;size:number;width:number};
type Sheet={jpeg:Uint8Array<ArrayBuffer>;lines:Line[]};

function* wrap(ctx:CanvasRenderingContext2D,value:string,maxWidth:number,segmenter:Intl.Segmenter|undefined){
 for(const paragraph of value.split(/\r\n?|\n/)){
  let line='';
  const chars=segmenter?Array.from(segmenter.segment(paragraph),s=>s.segment):Array.from(paragraph);
  for(const ch of chars){
   if(line&&ctx.measureText(line+ch).width>maxWidth){yield line;line=''}
   line+=ch;
  }
  yield line;
 }
}

// Keep a single bitmap surface. Each section, including the source and label,
// flows across pages at its normal font size instead of clipping or shrinking.
function render(item:LearningArtifact){
 const output=item.studio;
 if(output?.kind!=='记忆闪卡'||!output.cards.length)throw Error('没有可导出的闪卡内容。');
 const canvas=document.createElement('canvas');canvas.width=W*scale;canvas.height=H*scale;
 const context=canvas.getContext('2d');if(!context)throw Error('无法准备 PDF 页面，请重试。');
 const ctx=context;ctx.scale(scale,scale);
 const glyphWidths=new Map<string,number>();
 const sheets:Sheet[]=[],seg=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):undefined;
 let lines:Line[]=[],y=0;
 const font=(size:number,weight:number)=>weight+' '+size+'px '+fontFamily;
 const paint=(text:string,x:number,baseline:number,size:number,weight:number,color:string)=>{
  ctx.font=font(size,weight);ctx.fillStyle=color;ctx.fillText(text,x,baseline);
  if(text){
   lines.push({text,x,y:baseline,size,width:ctx.measureText(text).width});
   for(const ch of text)if(!glyphWidths.has(ch))glyphWidths.set(ch,Math.round(ctx.measureText(ch).width*1000/size));
  }
 };
 function start(card:number,continued:boolean){
  lines=[];ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);
  const gradient=ctx.createLinearGradient(0,0,W,0);gradient.addColorStop(0,'#5a49bd');gradient.addColorStop(1,'#c7bbf6');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,W,9);
  paint('学习卡片',M,49,17,700,'#292641');paint('FLASHCARD REVIEW',M,66,8,500,'#6555b1');
  const count=(card+1)+' / '+output!.cards.length+(continued?' · 续页':'');
  ctx.font=font(12,600);paint(count,W-M-ctx.measureText(count).width,50,12,600,'#5244ac');
  ctx.fillStyle='#e8e5f0';ctx.fillRect(M,78,W-2*M,1);
  y=94;
 }
 function finish(){
  paint('第 '+(sheets.length+1)+' 页',M,H-25,9,500,'#6555b1');
  const data=canvas.toDataURL('image/jpeg',.93);
  if(!data.startsWith('data:image/jpeg;base64,'))throw Error('无法生成 PDF 页面。');
  const raw=atob(data.slice(data.indexOf(',')+1)),jpeg=Uint8Array.from(raw,c=>c.charCodeAt(0));
  sheets.push({jpeg,lines});
 }
 function section(card:number,label:string,value:string,size:number,color:string,bg:string){
  const pad=12,left=M+pad,step=Math.ceil(size*1.6),heading=24;
  ctx.font=font(size,400);
  const pieces=wrap(ctx,value,W-2*left,seg);
  let next=pieces.next(),continued=false;
  while(!next.done){
   if(y+heading+step+pad>BOTTOM){finish();start(card,true)}
   const capacity=Math.floor((BOTTOM-y-heading-pad)/step);
   const chunk:string[]=[];
   while(!next.done&&chunk.length<capacity){
    chunk.push(next.value);
    // wrap reads the current canvas font when its generator resumes.
    ctx.font=font(size,400);next=pieces.next();
   }
   const height=heading+chunk.length*step+pad;
   ctx.fillStyle=bg;ctx.fillRect(M,y,W-2*M,height);
   paint(label+(continued?'（续）':''),left,y+16,10,700,color);
   for(const [i,line] of chunk.entries())paint(line,left,y+heading+size+i*step,size,400,'#303045');
   y+=height+9;continued=true;
  }
 }
 try{
  for(const [index,card] of output.cards.entries()){
   start(index,false);
   section(index,'记忆闪卡',[item.courseName||'课程学习',item.title].filter(Boolean).join(' · '),11,'#6555b1','#faf9fd');
   section(index,'回忆问题',card.heading,16,'#6654b8','#f6f4fd');
   section(index,'答案与理解',card.text,13,'#39805d','#f8faf9');
   section(index,'原文依据',card.evidence||'请结合资料章节核对原文。',11,'#428063','#f2f7f4');
   section(index,'资料依据',card.source,11,'#6557a2','#f7f6fb');
   section(index,'来源位置',card.label,11,'#6557a2','#f7f6fb');
   finish();
  }
 }finally{canvas.width=canvas.height=1}
 return {sheets,glyphWidths};
}

// The raster layer preserves the browser's actual CJK/emoji shaping offline.
// An embedded, non-painting Type 3 font maps its selection layer to Unicode,
// so copying/searching needs neither a network font nor an installed PDF font.
function toPdf({sheets,glyphWidths}:ReturnType<typeof render>){
 const encoder=new TextEncoder(),objects:BlobPart[][]=[[]];
 const object=(...parts:BlobPart[])=>{objects.push(parts);return objects.length-1};
 const stream=(extra:string,body:Uint8Array<ArrayBuffer>)=>object(
  '<< '+extra+' /Length '+body.byteLength+' >>\nstream\n',body,'\nendstream');
 const catalog=object(),pages=object(),glyphs=new Map<number,number>();
 const chars=[...glyphWidths.keys()].sort(),alphabet=new Map(chars.map((ch,i)=>[ch,i])),fonts:number[]=[],groupSize=250;
 for(let i=0;i<chars.length;i+=groupSize){
  const group=chars.slice(i,i+groupSize),mapping:string[]=[];
  for(let j=0;j<group.length;j+=100){
   const batch=group.slice(j,j+100);
   mapping.push(batch.length+' beginbfchar',...batch.map((ch,k)=>'<'+hex(j+k+1,2)+'> <'+utf16(ch)+'>'),'endbfchar');
  }
  const cmap=stream('',encoder.encode(['/CIDInit /ProcSet findresource begin','12 dict begin','begincmap',
   '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
   '/CMapName /FlashcardUnicode def','/CMapType 2 def','1 begincodespacerange','<01> <FA>','endcodespacerange',
   ...mapping,'endcmap','CMapName currentdict /CMap defineresource pop','end end'].join('\n')));
  const widths=group.map(ch=>glyphWidths.get(ch)!);
  const procedures=[...new Set(widths)].map(w=>{
   if(!glyphs.has(w))glyphs.set(w,stream('',encoder.encode(w+' 0 d0')));
   return '/g'+w+' '+glyphs.get(w)+' 0 R';
  });
  fonts.push(object('<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] '+
   '/CharProcs << '+procedures.join(' ')+' >> /Encoding << /Type /Encoding /Differences [1 '+widths.map(w=>'/g'+w).join(' ')+'] >> '+
   '/FirstChar 1 /LastChar '+group.length+' /Widths ['+widths.join(' ')+'] /Resources << >> /ToUnicode '+cmap+' 0 R >>'));
 }
 const pageIds=sheets.map(sheet=>{
  const img=stream('/Type /XObject /Subtype /Image /Width '+W*scale+' /Height '+H*scale+
   ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',sheet.jpeg);
  const commands=['q '+W+' 0 0 '+H+' 0 0 cm /PageImage Do Q','BT 3 Tr'];
  const used=new Set<number>();
  for(const line of sheet.lines){
   const letters=Array.from(line.text);if(!letters.length||!line.width)continue;
   const nominal=letters.reduce((sum,ch)=>sum+glyphWidths.get(ch)!,0)*line.size/1000;
   const stretch=(nominal>0?100*line.width/nominal:100).toFixed(3);
   commands.push(stretch+' Tz','1 0 0 1 '+line.x.toFixed(3)+' '+(H-line.y)+' Tm');
   let group=-1,run='';
   for(const ch of letters){
    const id=alphabet.get(ch)!,g=Math.floor(id/groupSize);
    if(g!==group){if(run)commands.push('<'+run+'> Tj');commands.push('/F'+g+' '+line.size+' Tf');used.add(g);group=g;run=''}
    run+=hex(id%groupSize+1,2);
   }
   if(run)commands.push('<'+run+'> Tj');
  }
  commands.push('ET');
  const contents=stream('',encoder.encode(commands.join('\n')));
  const resources=[...used].map(g=>'/F'+g+' '+fonts[g]+' 0 R').join(' ');
  return object('<< /Type /Page /Parent '+pages+' 0 R /MediaBox [0 0 '+W+' '+H+'] /Resources << /XObject << /PageImage '+img+
   ' 0 R >> /Font << '+resources+' >> >> /Contents '+contents+' 0 R >>');
 });
 objects[catalog]=['<< /Type /Catalog /Pages '+pages+' 0 R >>'];
 objects[pages]=['<< /Type /Pages /Count '+pageIds.length+' /Kids ['+pageIds.map(id=>id+' 0 R').join(' ')+'] >>'];
 const chunks:BlobPart[]=[],offsets:number[]=[];let length=0;
 const add=(chunk:Blob)=>{chunks.push(chunk);length+=chunk.size};
 add(new Blob(['%PDF-1.4\n',new Uint8Array([37,226,227,207,211,10])]));
 for(let id=1;id<objects.length;id++){offsets.push(length);add(new Blob([id+' 0 obj\n',...objects[id],'\nendobj\n']))}
 const xref=length;
 chunks.push('xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+
  'trailer\n<< /Size '+objects.length+' /Root '+catalog+' 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 return new Blob(chunks,{type:'application/pdf'});
}

export function prepareFlashcardsPdf(item:LearningArtifact){
 const filename=(item.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80)||'记忆闪卡')+'.pdf';
 return {file:toPdf(render(item)),filename};
}

export function exportFlashcardsPdf(item:LearningArtifact){
 const {file,filename}=prepareFlashcardsPdf(item);
 downloadStudioFile(file,filename);
}
