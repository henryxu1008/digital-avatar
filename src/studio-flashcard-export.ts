import type {LearningArtifact} from './learning-artifacts';

export function exportFlashcardsPdf(item:LearningArtifact){
 const output=item.studio;
 if(output?.kind!=='记忆闪卡'||!output.cards.length)throw new Error('没有可导出的闪卡内容。');
 const width=1240,height=1754,course=item.courseName||'课程学习',pageImages:Uint8Array[]=[];
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const context=canvas.getContext('2d');if(!context)throw new Error('无法准备 PDF 页面，请重试。');
 const wrap=(value:string,font:string,maxWidth:number)=>{
  context.font=font;const lines:string[]=[];
  for(const paragraph of value.split(/\r?\n/)){let line='';for(const character of paragraph){const next=line+character;if(line&&context.measureText(next).width>maxWidth){lines.push(line);line=character}else line=next}lines.push(line)}
  return lines;
 };
 for(const [index,card] of output.cards.entries()){
  context.clearRect(0,0,width,height);context.fillStyle='#fff';context.fillRect(0,0,width,height);
  const top=context.createLinearGradient(0,0,width,0);top.addColorStop(0,'#5a49bd');top.addColorStop(.7,'#8a79e8');top.addColorStop(1,'#c7bbf6');context.fillStyle=top;context.fillRect(0,0,width,28);
  context.fillStyle='#efecff';context.beginPath();context.roundRect(100,100,78,78,20);context.fill();
  context.fillStyle='#5b4abb';context.font='700 48px "Microsoft YaHei",sans-serif';context.textAlign='center';context.fillText('学',139,157);
  context.textAlign='left';context.fillStyle='#292641';context.font='700 31px "Microsoft YaHei",sans-serif';context.fillText('学习卡片',200,135);
  context.fillStyle='#8a879c';context.font='500 18px Arial,sans-serif';context.fillText('FLASHCARD REVIEW',200,167);
  context.textAlign='right';context.fillStyle='#5244ac';context.font='700 30px Arial,sans-serif';context.fillText(`${String(index+1).padStart(2,'0')} / ${String(output.cards.length).padStart(2,'0')}`,1140,148);context.textAlign='left';
  context.strokeStyle='#e8e5f0';context.lineWidth=2;context.beginPath();context.moveTo(100,215);context.lineTo(1140,215);context.stroke();
  context.fillStyle='#6555b1';context.font='600 23px "Microsoft YaHei",sans-serif';context.fillText(`${course} · 记忆闪卡`,100,285);
  const rounded=(x:number,y:number,w:number,h:number,r:number,fill:string,stroke:string)=>{context.beginPath();context.roundRect(x,y,w,h,r);context.fillStyle=fill;context.fill();context.strokeStyle=stroke;context.lineWidth=2;context.stroke()};
  rounded(100,335,1040,350,28,'#f6f4fd','#e1dcf3');context.fillStyle='#6654b8';context.font='700 21px "Microsoft YaHei",sans-serif';context.fillText('●  回忆问题',145,395);
  const headingLines=wrap(card.heading,'600 39px "Microsoft YaHei",sans-serif',950);context.fillStyle='#292641';context.font='600 39px "Microsoft YaHei",sans-serif';headingLines.slice(0,4).forEach((line,lineIndex)=>context.fillText(line,145,480+lineIndex*59));
  context.fillStyle='#777f95';context.font='400 21px "Microsoft YaHei",sans-serif';context.fillText('先尝试回忆，再查看答案。',145,625);
  rounded(100,720,1040,585,28,'#fcfcfd','#e7e3f1');context.fillStyle='#39805d';context.font='700 21px "Microsoft YaHei",sans-serif';context.fillText('●  答案与理解',145,780);
  let answerFontSize=card.text.length>900?26:card.text.length>550?30:34,answerFont=`400 ${answerFontSize}px "Microsoft YaHei",sans-serif`,answerLines=wrap(card.text,answerFont,950);while(answerLines.length>17&&answerFontSize>16){answerFontSize-=2;answerFont=`400 ${answerFontSize}px "Microsoft YaHei",sans-serif`;answerLines=wrap(card.text,answerFont,950)}const answerLineHeight=Math.round(answerFontSize*1.48),maxAnswerLines=17;
  context.fillStyle='#34374a';context.font=answerFont;answerLines.slice(0,maxAnswerLines).forEach((line,lineIndex)=>context.fillText(line,145,845+lineIndex*answerLineHeight));
  if(answerLines.length>maxAnswerLines){context.fillStyle='#8a879c';context.font='400 18px "Microsoft YaHei",sans-serif';context.fillText('答案较长，完整内容请在应用中查看。',145,1270)}
  rounded(100,1340,1040,190,22,'#f8faf9','#e1ece5');context.fillStyle='#428063';context.font='700 20px "Microsoft YaHei",sans-serif';context.fillText('●  原文依据',140,1392);
  const evidenceLines=wrap(card.evidence||'请结合资料章节核对原文。','400 22px "Microsoft YaHei",sans-serif',940);context.fillStyle='#4f5e55';context.font='400 22px "Microsoft YaHei",sans-serif';evidenceLines.slice(0,3).forEach((line,lineIndex)=>context.fillText(line,140,1440+lineIndex*32));
  context.fillStyle='#6557a2';context.font='700 18px "Microsoft YaHei",sans-serif';context.fillText('资料依据',100,1600);context.fillStyle='#3d3a50';context.font='500 20px "Microsoft YaHei",sans-serif';context.fillText(card.source,225,1600);context.fillStyle='#7c8293';context.font='400 18px "Microsoft YaHei",sans-serif';context.fillText(card.label.slice(0,70),100,1640);
  context.textAlign='right';context.fillStyle='#9692a4';context.font='400 16px "Microsoft YaHei",sans-serif';context.fillText(`${course} · ${index+1} / ${output.cards.length}`,1140,1700);context.textAlign='left';
  const data=canvas.toDataURL('image/jpeg',.9),binary=atob(data.slice(data.indexOf(',')+1)),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);pageImages.push(bytes);
 }
 const encoder=new TextEncoder(),ascii=(value:string)=>encoder.encode(value),join=(parts:Uint8Array[])=>{const result=new Uint8Array(parts.reduce((size,part)=>size+part.length,0));let offset=0;for(const part of parts){result.set(part,offset);offset+=part.length}return result};
 const objects:Uint8Array[]=[];objects[1]=ascii('<< /Type /Catalog /Pages 2 0 R >>');objects[2]=ascii(`<< /Type /Pages /Count ${pageImages.length} /Kids [${pageImages.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`);
 for(const [index,image] of pageImages.entries()){const pageId=3+index*3,contentId=pageId+1,imageId=pageId+2;objects[pageId]=ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);const stream=ascii('q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n');objects[contentId]=join([ascii(`<< /Length ${stream.length} >>\nstream\n`),stream,ascii('endstream')]);objects[imageId]=join([ascii(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`),image,ascii('\nendstream')])}
 const chunks=[ascii('%PDF-1.4\n')],offsets:number[]=[0];let length=chunks[0].length;
 for(let id=1;id<objects.length;id++){offsets[id]=length;const part=join([ascii(`${id} 0 obj\n`),objects[id],ascii('\nendobj\n')]);chunks.push(part);length+=part.length}
 const xrefOffset=length,xref=`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
 chunks.push(ascii(xref));const pdfBytes=join(chunks),pdf=new Blob([pdfBytes.buffer as ArrayBuffer],{type:'application/pdf'}),url=URL.createObjectURL(pdf),anchor=document.createElement('a');anchor.href=url;anchor.download=(item.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80)||'记忆闪卡')+'.pdf';document.body.append(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
