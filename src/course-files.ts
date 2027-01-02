import {zipSync,strToU8} from 'fflate';
import {fileKind,type MaterialAsset} from './course-file-meta';
import {flushLearningWrites} from './local-persistence';
import {checkStoredCourseFiles,discardCourseDraft,readStoredCourseFile,readStoredSections,releaseCourseDraft,saveCourseDraft,type LocalDocument} from './course-file-store';
import type {ChapterSection} from './course-file-chapters';
import {chapterSections,LOCAL_FILE_LIMIT,mime,parse} from './course-file-reader';
export {chapterSections as courseChapterSections,LOCAL_FILE_LIMIT,openPdf,previewChatDocument} from './course-file-reader';
export async function prepareCourseFile(file:File):Promise<MaterialAsset>{
 const kind=fileKind(file.name);if(!kind)throw new Error('请选择 PDF、DOCX、PPTX 或 XLSX 文件');if(!file.size||file.size>LOCAL_FILE_LIMIT)throw new Error('本地预览版仅支持 25MB 以内的非空文件');
 const blob=new Blob([await file.arrayBuffer()],{type:mime[kind]});const data=await parse(blob,kind);const asset:MaterialAsset={id:crypto.randomUUID(),kind,originalName:file.name,size:file.size,publishedAt:new Date().toISOString()};
 await saveCourseDraft(asset.id,data);return asset;
}
export function releaseCourseFile(asset:MaterialAsset){
 if(!asset.demo&&!asset.school)void releaseCourseDraft(asset.id,flushLearningWrites()).catch(()=>{});
}
export async function discardCourseFile(asset:MaterialAsset){
 if(!asset.demo&&!asset.school)await discardCourseDraft(asset.id);
}
export async function checkCourseFiles(assets:MaterialAsset[]):Promise<Record<string,'ready'|'missing'|'error'>>{
 const result:Record<string,'ready'|'missing'|'error'>=Object.create(null);
 const ids=new Set<string>();
 for(const a of assets)if(a.demo||a.school)result[a.id]='ready';else ids.add(a.id);
 const local=[...ids];
 for(let i=0;i<local.length;i+=200){
  const batch=local.slice(i,i+200);
  try{
   const keys=await checkStoredCourseFiles(batch);
   batch.forEach((id,i)=>{result[id]=keys[i]===undefined?'missing':'ready'});
  }catch{for(const id of batch)result[id]='error'}
 }
 return result;
}
export async function loadCourseSections(asset:MaterialAsset){
 return asset.demo||asset.school?(await loadCourseFile(asset)).sections:readStoredSections(asset.id);
}
// This view is derived on demand. Search, archive, previews and retries of
// older tasks must still see the exact stored sections and page labels.
export async function loadCourseChapterSections(asset:MaterialAsset,signal?:AbortSignal):Promise<ChapterSection[]>{
 signal?.throwIfAborted();
 if(asset.demo||asset.kind!=='docx'&&asset.kind!=='pdf')return loadCourseSections(asset);
 return chapterSections(await loadCourseFile(asset),asset.kind,signal);
}
function demoPdf(){const content='BT /F1 20 Tf 55 750 Td (Chapter 1 - Introduction to Artificial Intelligence) Tj 0 -32 Td /F1 11 Tf (DEMONSTRATION TEACHING MATERIAL - NOT AN OFFICIAL TEXTBOOK) Tj 0 -35 Td /F1 14 Tf (1. What is artificial intelligence?) Tj 0 -24 Td /F1 11 Tf (Artificial intelligence studies systems that perform tasks involving perception,) Tj 0 -16 Td (reasoning, learning and decision making.) Tj 0 -35 Td /F1 14 Tf (2. Common applications) Tj 0 -24 Td /F1 11 Tf (Computer vision, natural language processing, and recommendation systems.) Tj 0 -35 Td /F1 14 Tf (3. Responsible use) Tj 0 -24 Td /F1 11 Tf (Check sources, protect personal data, and verify generated answers.) Tj ET';const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream'];let out='%PDF-1.4\n',offsets=[0];objects.forEach((v,i)=>{offsets.push(out.length);out+=(i+1)+' 0 obj\n'+v+'\nendobj\n'});const xref=out.length;out+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(v=>String(v).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return new Blob([out],{type:mime.pdf})}
function demoOffice(kind:'docx'|'pptx'){const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main',a='http://schemas.openxmlformats.org/drawingml/2006/main',p='http://schemas.openxmlformats.org/presentationml/2006/main';const files:Record<string,Uint8Array>={};const add=(n:string,s:string)=>files[n]=strToU8(s);if(kind==='docx'){add('word/document.xml','<w:document xmlns:w="'+w+'"><w:body>'+['第三章 智能体基础（演示教材）','智能体通过感知环境、规划任务、调用工具并检查结果完成目标。','权限校验、任务回执和人工确认是智能体工程实践中的关键环节。'].map(t=>'<w:p><w:r><w:t>'+t+'</w:t></w:r></w:p>').join('')+'</w:body></w:document>')}else{['第二章 大语言模型（演示教材）','大语言模型能够理解与生成自然语言；其输出仍需核对来源。','提示词应明确任务、上下文和输出要求。'].forEach((t,i)=>add('ppt/slides/slide'+(i+1)+'.xml','<p:sld xmlns:p="'+p+'" xmlns:a="'+a+'"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>'+t+'</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'))}const zipped=zipSync(files);return new Blob([new Uint8Array(zipped)],{type:mime[kind]})}
export async function loadCourseFile(asset:MaterialAsset,signal:AbortSignal=new AbortController().signal):Promise<LocalDocument>{
 if(asset.school){
  const {readSchoolOriginal}=await import('./remote-teaching/resource-transfers.ts');
  const blob=await readSchoolOriginal(asset.school,asset.id,signal);
  signal.throwIfAborted();
  return parse(blob,asset.kind);
 }
 if(asset.demo){if(asset.id==='demo-ai-pdf')return parse(demoPdf(),'pdf');if(asset.id==='demo-ai-docx'||asset.id==='demo-ai-pptx'){const kind=asset.id==='demo-ai-docx'?'docx':'pptx';return parse(demoOffice(kind),kind)}throw new Error('示例资料不存在')}
 const record=await readStoredCourseFile(asset.id);if(!record)throw new Error('此设备没有文件原文，请由教师重新上传。');return record;
}
