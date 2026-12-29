/// <reference types="vite/client" />
import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {unzipSync,zipSync,strFromU8,strToU8} from 'fflate';
import {fileKind} from './course-file-meta';
import {flushLearningWrites} from './local-persistence';
import {checkStoredCourseFiles,discardCourseDraft,readStoredCourseFile,readStoredSections,releaseCourseDraft,saveCourseDraft,type LocalDocument} from './course-file-store';
import {pdfChapters,wordChapters,type ChapterSection} from './course-file-chapters';
import type {MaterialAsset,DocumentSection} from './course-file-meta';
GlobalWorkerOptions.workerSrc=workerUrl;
export const LOCAL_FILE_LIMIT=25*1024*1024;
const MAX_XML=24*1024*1024;
const mime={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
const xml=(s:string)=>{const d=new DOMParser().parseFromString(s,'application/xml');if(d.getElementsByTagName('parsererror').length)throw new Error('Office XML 格式损坏');return d};
const all=(e:Document|Element,name:string)=>Array.from(e.getElementsByTagNameNS('*',name));
const text=(e:Document|Element,name='t')=>all(e,name).map(n=>n.textContent||'').join('');
const ordered=(a:string,b:string)=>a.localeCompare(b,undefined,{numeric:true});
function officeParts(buf:Uint8Array,include:(name:string)=>boolean){
 let total=0;const files=unzipSync(buf,{filter:f=>{if(!include(f.name))return false;total+=f.originalSize;if(total>MAX_XML||f.originalSize>MAX_XML)throw new Error('文档内容过大，无法在本地解析');return true}});
 const read=(n:string)=>{if(!files[n])throw new Error('Office 文件结构不完整');return xml(strFromU8(files[n]))};
 return {files,read};
}
function officeSections(buf:Uint8Array,kind:MaterialAsset['kind'],limits:{limited:boolean}):DocumentSection[]{
 const {files,read}=officeParts(buf,n=>kind==='docx'?n==='word/document.xml':kind==='pptx'?/^ppt\/slides\/slide\d+\.xml$/.test(n):/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(n));
 if(kind==='docx'){const d=read('word/document.xml'),paras=all(d,'p').map(p=>text(p)).filter(Boolean);return [{label:'文档正文',text:paras.join('\n')}]}
 if(kind==='pptx'){const names=Object.keys(files).filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(ordered);if(!names.length)throw new Error('未找到幻灯片');return names.map((n,i)=>({label:'第 '+(i+1)+' 张幻灯片',text:all(read(n),'p').map(p=>text(p)).filter(Boolean).join('\n')}))}
 const strings=files['xl/sharedStrings.xml']?all(read('xl/sharedStrings.xml'),'si').map(n=>text(n)):[];
 const names=Object.keys(files).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(ordered);if(!names.length)throw new Error('未找到工作表');
 const workbook=files['xl/workbook.xml']?read('xl/workbook.xml'):null,rels=files['xl/_rels/workbook.xml.rels']?read('xl/_rels/workbook.xml.rels'):null;
 const labels=new Map<string,string>();if(workbook&&rels)for(const sheet of all(workbook,'sheet')){const id=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')||sheet.getAttribute('r:id');const rel=all(rels,'Relationship').find(x=>x.getAttribute('Id')===id);const target=rel?.getAttribute('Target');if(target)labels.set(target.startsWith('/')?target.slice(1):'xl/'+target,sheet.getAttribute('name')||'工作表')}
 return names.map((n,i)=>{const allRows=all(read(n),'row');if(allRows.length>2000)limits.limited=true;const rows=allRows.slice(0,2000).map(row=>{const cells:string[]=[];for(const c of all(row,'c')){const ref=c.getAttribute('r')||'',letters=ref.match(/^[A-Z]+/)?.[0]||'',index=letters?Array.from(letters).reduce((v,x)=>v*26+x.charCodeAt(0)-64,0)-1:cells.length;if(index>=100){limits.limited=true;continue}const type=c.getAttribute('t'),v=all(c,'v')[0]?.textContent||'';cells[index]=type==='s'?strings[Number(v)]||'':type==='inlineStr'?text(c):type==='b'?(v==='1'?'TRUE':'FALSE'):v||all(c,'f')[0]?.textContent||''}return Array.from({length:cells.length},(_,j)=>cells[j]||'')});return {label:labels.get(n)||'工作表 '+(i+1),text:rows.map(r=>r.join(' | ')).join('\n'),rows}})
}
export function openPdf(blob:Blob){return blob.arrayBuffer().then(data=>getDocument({data:new Uint8Array(data),isEvalSupported:false,enableXfa:false,disableAutoFetch:true}).promise)}
async function parse(blob:Blob,kind:MaterialAsset['kind']):Promise<LocalDocument>{
 if(kind!=='pdf'){const limits={limited:false},sections=officeSections(new Uint8Array(await blob.arrayBuffer()),kind,limits);return {blob,sections,indexLimited:limits.limited}}
 const pdf=await openPdf(blob);try{const sections:DocumentSection[]=[];for(let i=1;i<=Math.min(pdf.numPages,200);i++){const page=await pdf.getPage(i);const content=await page.getTextContent();let s='';for(const item of content.items)if('str' in item)s+=item.str+(item.hasEOL?'\n':' ');sections.push({label:'第 '+i+' 页',text:s.trim()})}return {blob,sections,pageCount:pdf.numPages,indexLimited:pdf.numPages>200}}finally{await pdf.destroy()}
}
/** Local, read-only text preview for chat attachments. */
export async function previewChatDocument(blob:Blob,name:string):Promise<DocumentSection[]>{
 const kind=fileKind(name);if(!kind)throw new Error('此格式仅支持下载。');
 return (await parse(blob,kind)).sections;
}
export async function prepareCourseFile(file:File):Promise<MaterialAsset>{
 const kind=fileKind(file.name);if(!kind)throw new Error('请选择 PDF、DOCX、PPTX 或 XLSX 文件');if(!file.size||file.size>LOCAL_FILE_LIMIT)throw new Error('本地预览版仅支持 25MB 以内的非空文件');
 const blob=new Blob([await file.arrayBuffer()],{type:mime[kind]});const data=await parse(blob,kind);const asset:MaterialAsset={id:crypto.randomUUID(),kind,originalName:file.name,size:file.size,publishedAt:new Date().toISOString()};
 await saveCourseDraft(asset.id,data);return asset;
}
export function releaseCourseFile(asset:MaterialAsset){
 if(!asset.demo)void releaseCourseDraft(asset.id,flushLearningWrites()).catch(()=>{});
}
export async function discardCourseFile(asset:MaterialAsset){
 if(!asset.demo)await discardCourseDraft(asset.id);
}
export async function checkCourseFiles(assets:MaterialAsset[]):Promise<Record<string,'ready'|'missing'|'error'>>{
 const result:Record<string,'ready'|'missing'|'error'>=Object.create(null);
 const ids=new Set<string>();
 for(const a of assets)if(a.demo)result[a.id]='ready';else ids.add(a.id);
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
 return asset.demo?(await loadCourseFile(asset)).sections:readStoredSections(asset.id);
}
// This view is derived on demand. Search, archive, previews and retries of
// older tasks must still see the exact stored sections and page labels.
export async function loadCourseChapterSections(asset:MaterialAsset,signal?:AbortSignal):Promise<ChapterSection[]>{
 signal?.throwIfAborted();
 if(asset.demo||asset.kind!=='docx'&&asset.kind!=='pdf')return loadCourseSections(asset);
 return courseChapterSections(await loadCourseFile(asset),asset.kind,signal);
}
// A citation preview already has the original stored document in memory.
export async function courseChapterSections({blob,sections}:LocalDocument,kind:'docx'|'pdf',signal?:AbortSignal):Promise<ChapterSection[]>{
 signal?.throwIfAborted();
 try{
  if(kind==='docx'){
   const bytes=new Uint8Array(await blob.arrayBuffer());
   signal?.throwIfAborted();
   const {files,read}=officeParts(bytes,name=>name==='word/document.xml'||name==='word/styles.xml');
   const styles=files['word/styles.xml']?read('word/styles.xml'):undefined;
   return wordChapters(sections,all(read('word/document.xml'),'p'),text,styles);
  }
  if(sections.length<2)return sections;
  const pdf=await openPdf(blob);
  try{return await pdfChapters(sections,pdf,signal)}finally{await pdf.destroy()}
 }catch{
  // Optional outlines can be malformed even when the stored text is usable.
  signal?.throwIfAborted();
  return sections;
 }
}
function demoPdf(){const content='BT /F1 20 Tf 55 750 Td (Chapter 1 - Introduction to Artificial Intelligence) Tj 0 -32 Td /F1 11 Tf (DEMONSTRATION TEACHING MATERIAL - NOT AN OFFICIAL TEXTBOOK) Tj 0 -35 Td /F1 14 Tf (1. What is artificial intelligence?) Tj 0 -24 Td /F1 11 Tf (Artificial intelligence studies systems that perform tasks involving perception,) Tj 0 -16 Td (reasoning, learning and decision making.) Tj 0 -35 Td /F1 14 Tf (2. Common applications) Tj 0 -24 Td /F1 11 Tf (Computer vision, natural language processing, and recommendation systems.) Tj 0 -35 Td /F1 14 Tf (3. Responsible use) Tj 0 -24 Td /F1 11 Tf (Check sources, protect personal data, and verify generated answers.) Tj ET';const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream'];let out='%PDF-1.4\n',offsets=[0];objects.forEach((v,i)=>{offsets.push(out.length);out+=(i+1)+' 0 obj\n'+v+'\nendobj\n'});const xref=out.length;out+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(v=>String(v).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return new Blob([out],{type:mime.pdf})}
function demoOffice(kind:'docx'|'pptx'){const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main',a='http://schemas.openxmlformats.org/drawingml/2006/main',p='http://schemas.openxmlformats.org/presentationml/2006/main';const files:Record<string,Uint8Array>={};const add=(n:string,s:string)=>files[n]=strToU8(s);if(kind==='docx'){add('word/document.xml','<w:document xmlns:w="'+w+'"><w:body>'+['第三章 智能体基础（演示教材）','智能体通过感知环境、规划任务、调用工具并检查结果完成目标。','权限校验、任务回执和人工确认是智能体工程实践中的关键环节。'].map(t=>'<w:p><w:r><w:t>'+t+'</w:t></w:r></w:p>').join('')+'</w:body></w:document>')}else{['第二章 大语言模型（演示教材）','大语言模型能够理解与生成自然语言；其输出仍需核对来源。','提示词应明确任务、上下文和输出要求。'].forEach((t,i)=>add('ppt/slides/slide'+(i+1)+'.xml','<p:sld xmlns:p="'+p+'" xmlns:a="'+a+'"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>'+t+'</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'))}const zipped=zipSync(files);return new Blob([new Uint8Array(zipped)],{type:mime[kind]})}
export async function loadCourseFile(asset:MaterialAsset):Promise<LocalDocument>{
 if(asset.demo){if(asset.id==='demo-ai-pdf')return parse(demoPdf(),'pdf');if(asset.id==='demo-ai-docx'||asset.id==='demo-ai-pptx'){const kind=asset.id==='demo-ai-docx'?'docx':'pptx';return parse(demoOffice(kind),kind)}throw new Error('示例资料不存在')}
 const record=await readStoredCourseFile(asset.id);if(!record)throw new Error('此设备没有文件原文，请由教师重新上传。');return record;
}
