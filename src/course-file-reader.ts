/// <reference types="vite/client" />
import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {unzipSync,strFromU8} from 'fflate';
import {fileKind} from './course-file-meta';
import type {LocalDocument} from './course-file-store';
import {pdfChapters,wordChapters,type ChapterSection} from './course-file-chapters';
import type {MaterialAsset,DocumentSection} from './course-file-meta';
GlobalWorkerOptions.workerSrc=workerUrl;
export const LOCAL_FILE_LIMIT=25*1024*1024;
const MAX_XML=24*1024*1024;
export const mime={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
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
export async function parse(blob:Blob,kind:MaterialAsset['kind']):Promise<LocalDocument>{
 if(kind!=='pdf'){const limits={limited:false},sections=officeSections(new Uint8Array(await blob.arrayBuffer()),kind,limits);return {blob,sections,indexLimited:limits.limited}}
 const pdf=await openPdf(blob);try{const sections:DocumentSection[]=[];for(let i=1;i<=Math.min(pdf.numPages,200);i++){const page=await pdf.getPage(i);const content=await page.getTextContent();let s='';for(const item of content.items)if('str' in item)s+=item.str+(item.hasEOL?'\n':' ');sections.push({label:'第 '+i+' 页',text:s.trim()})}return {blob,sections,pageCount:pdf.numPages,indexLimited:pdf.numPages>200}}finally{await pdf.destroy()}
}
/** Local, read-only text preview for chat attachments. */
export async function previewChatDocument(blob:Blob,name:string):Promise<DocumentSection[]>{
 const kind=fileKind(name);if(!kind)throw new Error('此格式仅支持下载。');
 return (await parse(blob,kind)).sections;
}
export async function chapterSections({blob,sections}:LocalDocument,kind:MaterialAsset['kind'],signal?:AbortSignal):Promise<ChapterSection[]>{
 if(kind!=='docx'&&kind!=='pdf')return sections;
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
