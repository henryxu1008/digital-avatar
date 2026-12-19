import {fileKind,matchDocumentSections} from './course-file-meta.ts';
import type {DocumentSection} from './course-file-meta.ts';

export type AttachmentEvidence={name:string;section:string;excerpt:string};
export function canReadCourseAttachment(name:string){return !!fileKind(name)||/\.(txt|md|csv)$/i.test(name)}
export async function readCourseAttachment(file:File):Promise<DocumentSection[]>{
 if(!canReadCourseAttachment(file.name))throw new Error('此格式仅保存附件，暂不参与回答。');
 if(/\.(txt|md|csv)$/i.test(file.name))return [{label:'正文',text:(await file.text()).slice(0,200000)}];
 return (await (await import('./course-files')).previewChatDocument(file,file.name)).map(s=>({...s,text:s.text.slice(0,200000)}));
}
export function attachmentEvidence(name:string,sections:DocumentSection[],question:string):AttachmentEvidence|undefined{
 if(!question.trim()||(/附件|文档|文件/.test(question)&&/总结|概括|摘要|查看|读取/.test(question))){
  const first=sections.find(s=>s.text.trim());
  return first?{name,section:first.label,excerpt:first.text.trim().slice(0,800)}:undefined;
 }
 const hit=matchDocumentSections([{material:name,assetId:name,sections}],question);
 if(hit)return {name,section:hit.label,excerpt:hit.excerpt};
}
