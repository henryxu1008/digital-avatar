import type {StudioOutput} from './studio-tasks.ts';
import {outlineText} from './studio-outline.ts';
import {markdownInline as inline} from './studio-course-markdown.ts';

export function mapMarkdown(output:StudioOutput,title:string):string{
 const cards=output.cards.map(card=>({
  ...card,heading:inline(card.heading)+'  ',
  text:card.text.split(/[\r\n\u2028\u2029]+/u).map(inline).filter(Boolean).join('  \n')+'  ',
  source:inline(card.source),label:inline(card.label)
 }));
 return '# '+inline(title)+'\n\n'+outlineText(output,false,cards)+'\n';
}

function svgBlob(svg:SVGSVGElement){
 return new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'});
}

// The caller supplies a standalone, static SVG of the full map. Limit both
// the decoder's intrinsic dimensions and the canvas, not just the final PNG.
export async function mapImage(svg:SVGSVGElement,format:'svg'|'png'):Promise<Blob>{
 if(format==='svg')return svgBlob(svg);
 const width=svg.width.baseVal.value||svg.viewBox.baseVal.width;
 const height=svg.height.baseVal.value||svg.viewBox.baseVal.height;
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw Error('导图尺寸无效');
 const scale=Math.min(2,4096/width,4096/height,Math.sqrt(12_000_000/(width*height)));
 // Keep the SVG viewport proportional. Rounding it before decoding can
 // introduce transparent side bars on wide trees.
 const w=Math.max(1,width*scale),h=Math.max(1,height*scale);
 const copy=svg.cloneNode(true) as SVGSVGElement;
 copy.setAttribute('width',String(w));
 copy.setAttribute('height',String(h));
 const canvas=document.createElement('canvas'),image=new Image();
 const url=URL.createObjectURL(svgBlob(copy));
 try{
  image.src=url;
  await image.decode();
  canvas.width=Math.floor(w);
  canvas.height=Math.floor(h);
  const context=canvas.getContext('2d');
  if(!context)throw Error('无法创建导图画布');
  context.drawImage(image,0,0,canvas.width,canvas.height);
  return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(
   blob=>blob?resolve(blob):reject(Error('无法导出导图 PNG')),'image/png'
  ));
 }finally{
  URL.revokeObjectURL(url);
  image.removeAttribute('src');
  canvas.width=canvas.height=0;
 }
}
