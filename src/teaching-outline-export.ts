function sections(content:string){
 const lines=content.split(/\r?\n/),out:{title:string;body:string[]}[]=[];
 for(const raw of lines){
  const line=raw.trim();if(!line)continue;
  const heading=line.match(/^(?:[一二三四五六七八九十]+[、.．]|\d+[、.．])\s*(.+)$/);
  if(heading){out.push({title:heading[1],body:[]});continue}
  if(!out.length)out.push({title:'教学提纲',body:[]});
  out[out.length-1].body.push(line.replace(/^[•·\-*]\s*/,''));
 }
 return out.length?out:[{title:'教学提纲',body:[content.trim()||'暂无提纲内容。']}];
}

export async function exportTeachingOutlinePpt(title:string,content:string){
 const {default:PptxGenJS}=await import('pptxgenjs');
 const pptx=new PptxGenJS();pptx.layout='LAYOUT_WIDE';pptx.title=title;pptx.subject='教学提纲';
 for(const [index,part] of sections(content).entries()){
  const slide=pptx.addSlide();slide.background={color:'FFFFFF'};
  slide.addText(title,{x:.65,y:.28,w:11.9,h:.36,fontFace:'Microsoft YaHei',fontSize:11,color:'6B7280',margin:0,fit:'shrink'});
  slide.addText(part.title,{x:.65,y:.85,w:12,h:.8,fontFace:'Microsoft YaHei',fontSize:26,bold:true,color:'4338A5',margin:0,fit:'shrink'});
  slide.addText(part.body.map(line=>({text:line,options:{breakLine:true}})),{x:.75,y:1.9,w:11.8,h:4.75,fontFace:'Microsoft YaHei',fontSize:17,color:'273247',valign:'top',breakLine:false,paraSpaceAfter:12,fit:'shrink',margin:.08});
  slide.addText(`${index+1} / ${sections(content).length}`,{x:11.8,y:7.05,w:1,h:.2,fontFace:'Microsoft YaHei',fontSize:9,color:'8A8FA0',align:'right',margin:0});
 }
 const safe=title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80)||'教学提纲';
 await pptx.writeFile({fileName:safe+'.pptx'});
}

export function printTeachingOutlinePdf(title:string,content:string){
 const win=window.open('','_blank','width=960,height=760');
 if(!win)throw new Error('浏览器拦截了打印窗口，请允许当前网站打开弹窗后重试。');
 const escaped=content.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
 const safeTitle=title.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
 win.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${safeTitle}</title><style>body{font-family:"Microsoft YaHei",sans-serif;color:#20263a;margin:22mm 20mm}h1{font-size:24px;margin:0 0 24px;color:#4338a5}pre{font:14px/1.9 "Microsoft YaHei",sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}@page{size:A4;margin:18mm}</style></head><body><h1>${safeTitle}</h1><pre>${escaped}</pre><script>window.onload=()=>setTimeout(()=>window.print(),250);window.onafterprint=()=>window.close()<\/script></body></html>`);
 win.document.close();
}
