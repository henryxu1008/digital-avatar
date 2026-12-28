import {strToU8,zipSync} from 'fflate';
type OutlineBlock={kind:'heading'|'paragraph'|'bullet'|'numbered';level:number;text:string};
function plainInline(value:string){return value.replace(/\*\*(.*?)\*\*/g,'$1').replace(/__(.*?)__/g,'$1').replace(/`([^`]+)`/g,'$1').trim()}
function outlineBlocks(content:string):OutlineBlock[]{
 const blocks:OutlineBlock[]=[];
 for(const raw of content.replace(/\r\n?/g,'\n').split('\n')){
  const indent=(raw.match(/^\s*/)?.[0]||'').replace(/\t/g,'  ').length,line=raw.trim();if(!line)continue;
  const markdownHeading=line.match(/^(#{1,6})\s+(.+)$/);
  if(markdownHeading){blocks.push({kind:'heading',level:markdownHeading[1].length,text:plainInline(markdownHeading[2])});continue}
  const numberedHeading=line.match(/^([一二三四五六七八九十]+[、.．]|\d+[、.．])\s*(.+)$/);
  if(numberedHeading){blocks.push({kind:'heading',level:2,text:plainInline(numberedHeading[1]+' '+numberedHeading[2])});continue}
  const item=line.match(/^(\s*)([-*+] |\d+[.)、．]\s+)(.+)$/);
  if(item){blocks.push({kind:/^\d/.test(item[2])?'numbered':'bullet',level:Math.floor(indent/2),text:plainInline(item[2].trim()+item[3])});continue}
  blocks.push({kind:'paragraph',level:0,text:plainInline(line)});
 }
 return blocks.length?blocks:[{kind:'paragraph',level:0,text:'暂无提纲内容。'}];
}
function slideSections(blocks:OutlineBlock[],fallbackTitle:string){
 const out:{title:string;body:OutlineBlock[]}[]=[];let current:{title:string;body:OutlineBlock[]}|undefined;
 for(const block of blocks){
  if(block.kind==='heading'&&block.level<=2){
   if(!current)current={title:block.text,body:[]};
   else if(current.body.length){out.push(current);current={title:block.text,body:[]}}
   else current.title=block.text;
  }else{if(!current)current={title:fallbackTitle,body:[]};current.body.push(block)}
 }
 if(current)out.push(current);
 return out.length?out:[{title:fallbackTitle,body:blocks}];
}

export function exportTeachingOutlineDocx(title:string,content:string){
 const escapeXml=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]!));
 const paragraph=(value:string,style?:string,indent=0)=>`<w:p><w:pPr>${style?`<w:pStyle w:val="${style}"/>`:''}${indent?`<w:ind w:left="${indent}"/>`:''}</w:pPr><w:r><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r></w:p>`;
 const body=[paragraph(title,'Title'),...outlineBlocks(content).map(block=>block.kind==='heading'?paragraph(block.text,'Heading'+Math.min(3,Math.max(1,block.level))):paragraph(block.kind==='bullet'?'• '+block.text:block.text,undefined,block.kind==='bullet'||block.kind==='numbered'?360*(block.level+1):0))].join('');
 const files={
  '[Content_Types].xml':strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'),
  '_rels/.rels':strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
  'word/_rels/document.xml.rels':strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
  'word/document.xml':strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`),
  'word/styles.xml':strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Microsoft YaHei" w:eastAsia="Microsoft YaHei"/><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style></w:styles>'),
 };
 const blob=new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([name,data])=>[name,data])))],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
 const safe=title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80)||'教学提纲',url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=safe+'.docx';document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export async function exportTeachingOutlinePpt(title:string,content:string){
 const {default:PptxGenJS}=await import('pptxgenjs');
 const pptx=new PptxGenJS();pptx.layout='LAYOUT_WIDE';pptx.title=title;pptx.subject='教学提纲';
 const slides=slideSections(outlineBlocks(content),title);
 for(const [index,part] of slides.entries()){
  const slide=pptx.addSlide();slide.background={color:'FFFFFF'};
  slide.addText(title,{x:.65,y:.28,w:11.9,h:.36,fontFace:'Microsoft YaHei',fontSize:11,color:'6B7280',margin:0,fit:'shrink'});
  slide.addText(part.title,{x:.65,y:.85,w:12,h:.8,fontFace:'Microsoft YaHei',fontSize:26,bold:true,color:'4338A5',margin:0,fit:'shrink'});
  slide.addText(part.body.map(block=>({text:'  '.repeat(block.level)+(block.kind==='bullet'?'• ':'')+block.text,options:{breakLine:true,bold:block.kind==='heading',fontSize:block.kind==='heading'?19:17}})),{x:.75,y:1.9,w:11.8,h:4.75,fontFace:'Microsoft YaHei',fontSize:17,color:'273247',valign:'top',breakLine:false,paraSpaceAfter:12,fit:'shrink',margin:.08});
  slide.addText(`${index+1} / ${slides.length}`,{x:11.8,y:7.05,w:1,h:.2,fontFace:'Microsoft YaHei',fontSize:9,color:'8A8FA0',align:'right',margin:0});
 }
 const safe=title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80)||'教学提纲';
 await pptx.writeFile({fileName:safe+'.pptx'});
}

export function printTeachingOutlinePdf(title:string,content:string){
 const win=window.open('','_blank','width=960,height=760');
 if(!win)throw new Error('浏览器拦截了打印窗口，请允许当前网站打开弹窗后重试。');
 const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
 const blocks=outlineBlocks(content),formatted=blocks.map(block=>block.kind==='heading'?`<h${Math.min(4,Math.max(2,block.level+1))}>${escapeHtml(block.text)}</h${Math.min(4,Math.max(2,block.level+1))}>`:block.kind==='bullet'?`<p class="bullet" style="margin-left:${block.level*18}px">${escapeHtml(block.text)}</p>`:block.kind==='numbered'?`<p class="numbered" style="margin-left:${block.level*18}px">${escapeHtml(block.text)}</p>`:`<p>${escapeHtml(block.text)}</p>`).join('');
 const safeTitle=title.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
 win.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${safeTitle}</title><style>body{font-family:"Microsoft YaHei",sans-serif;color:#20263a;margin:22mm 20mm;line-height:1.8}h1{font-size:24px;margin:0 0 24px;color:#4338a5}h2{font-size:19px;margin:24px 0 10px;padding-left:10px;border-left:3px solid #7665d8}h3,h4{font-size:16px;margin:18px 0 8px}p{font-size:13px;margin:7px 0;white-space:pre-wrap;overflow-wrap:anywhere}.bullet,.numbered{padding-left:20px}.bullet:before{content:'•';margin-left:-18px;margin-right:10px;color:#6959c8}@page{size:A4;margin:18mm}</style></head><body><h1>${safeTitle}</h1>${formatted}<script>window.onload=()=>setTimeout(()=>window.print(),250);window.onafterprint=()=>window.close()<\/script></body></html>`);
 win.document.close();
}
