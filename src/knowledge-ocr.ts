import {openPdf} from './course-files.ts';
import {readModelImage} from './model-image-input.ts';
import type {ModelImage} from './model-connection.ts';
import type {GrsaiResult} from './grsai-client.ts';
import type {DocumentSection} from './course-file-meta.ts';
import type {MaterialAsset} from './course-file-meta.ts';
import {loadCourseFile} from './course-files.ts';
import type {PDFPageProxy} from 'pdfjs-dist';

export type OcrUsage={inputTokens:number;outputTokens:number};
export type OcrProgress={completed:number;total:number;page:number;section:DocumentSection;usage?:OcrUsage};
export type OcrImageRequest=(image:ModelImage,page:number,signal?:AbortSignal)=>Promise<Pick<GrsaiResult,'text'|'inputTokens'|'outputTokens'>>;

const pageLabel=(page:number)=>'第 '+page+' 页';
function pageText(items:unknown[]):string{
 let text='';
 for(const item of items){
  if(item&&typeof item==='object'&&'str'in item){
   const value=item as {str?:unknown;hasEOL?:unknown};
   if(typeof value.str==='string')text+=value.str+(value.hasEOL?'\n':' ');
  }
 }
 return text.trim();
}
async function pageImage(page:PDFPageProxy,pageNumber:number){
 const initial=page.getViewport({scale:1});
 const scale=Math.min(2.2,2200/initial.width,3200/initial.height);
 const viewport=page.getViewport({scale});
 const canvas=document.createElement('canvas');
 canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
 const context=canvas.getContext('2d');
 if(!context)throw Error('浏览器无法创建 OCR 图像，请更换浏览器后重试。');
 try{
  await page.render({canvasContext:context,viewport}).promise;
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('PDF 页面转图失败。')),'image/jpeg',0.88));
  return await readModelImage(new File([blob],'ocr-page-'+pageNumber+'.jpg',{type:'image/jpeg'}));
 }finally{canvas.width=0;canvas.height=0}
}

/** Renders the first page of an uploaded PDF so diagram structure survives graph extraction. */
export async function renderKnowledgeGraphPdfPage(asset:MaterialAsset):Promise<ModelImage>{
 if(asset.kind!=='pdf')throw Error('知识图谱图片识别仅支持 PDF 资料。');
 const file=await loadCourseFile(asset),pdf=await openPdf(file.blob);
 try{return await pageImage(await pdf.getPage(1),1)}finally{await pdf.destroy()}
}

/** Reads existing PDF text locally and sends only image-only pages to the selected vision model. */
export async function recognizeScannedPdf(
 file:File,
 requestImage:OcrImageRequest,
 existing:DocumentSection[],
 onStart:(total:number)=>void,
 onProgress:(progress:OcrProgress)=>void|Promise<void>,
 signal?:AbortSignal
):Promise<DocumentSection[]>{
 const pdf=await openPdf(file);
 try{
  if(pdf.numPages>200)throw Error('当前一次最多识别 200 页 PDF，请先拆分文件后再识别，避免遗漏后续页面。');
  const count=pdf.numPages,old=new Map(existing.filter(s=>/^第 \d+ 页$/.test(s.label)).map(s=>[s.label,s.text]));
  const pages:{page:number;text:string;needsOcr:boolean}[]=[];
  for(let pageNumber=1;pageNumber<=count;pageNumber++){
   if(signal?.aborted)throw Error('已停止 OCR 识别。');
   const page=await pdf.getPage(pageNumber),text=pageText((await page.getTextContent()).items as unknown[]);
   const cached=old.get(pageLabel(pageNumber));
   pages.push({page:pageNumber,text:cached||text,needsOcr:!cached&&text.length<20});
  }
  const total=pages.filter(page=>page.needsOcr).length;
  onStart(total);
  const sections:DocumentSection[]=[];let completed=0;
  for(const item of pages){
   if(signal?.aborted)throw Error('已停止 OCR 识别。');
   let section:DocumentSection={label:pageLabel(item.page),text:item.text};
   let usage:OcrUsage|undefined;
   if(item.needsOcr){
    const image=await pageImage(await pdf.getPage(item.page),item.page);
    const result=await requestImage(image,item.page,signal);
    const recognized=result.text.trim();
    if(!recognized)throw Error('第 '+item.page+' 页没有识别出文字，请检查图片清晰度。');
    section={label:pageLabel(item.page),text:recognized};usage={inputTokens:result.inputTokens,outputTokens:result.outputTokens};completed++;
   }
   sections.push(section);
   await onProgress({completed,total,page:item.page,section,...(usage?{usage}:{})});
  }
  return sections;
 }finally{await pdf.destroy()}
}
