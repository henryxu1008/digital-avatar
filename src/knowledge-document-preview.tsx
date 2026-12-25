import {useState} from 'react';
import {createPortal} from 'react-dom';
import type {Course} from './identity';
import type {KnowledgeEntry} from './personal-knowledge';
import {CourseDocumentPreview} from './course-document-ui';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './knowledge-document-preview.css';

type PreviewEntry=Pick<KnowledgeEntry,'title'|'content'|'asset'|'courseName'>;

function TextPreview({entry,onClose}:{entry:PreviewEntry;onClose:()=>void}){
 const dialog=useDialogKeyboard(true,onClose);
 return <div className="overlay document-overlay" onClick={onClose}><div ref={dialog} className="modal document-modal" role="dialog" aria-modal="true" aria-label="资料文本预览" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><div className="document-name"><h2>{entry.title}</h2><p className="muted">文本资料 · 只读预览</p></div><button aria-label="关闭预览" onClick={onClose}>×</button></div>
  <div className="document-preview-body"><div className="document-sheet"><div className="document-extracted-text">{entry.content}</div></div></div>
 </div></div>;
}

export function KnowledgeDocumentButton({entry,label='查看资料'}:{entry:PreviewEntry;label?:string}){
 const [open,setOpen]=useState(false);
 const course=entry.asset?{name:entry.courseName||'知识资料',materials:[entry.title],materialAssets:{[entry.title]:entry.asset}} as Course:undefined;
 return <><button type="button" onClick={()=>setOpen(true)}>{label}</button>{open&&createPortal(<div className="knowledge-preview-portal" onClick={e=>e.stopPropagation()}>
  {course?<CourseDocumentPreview course={course} name={entry.title} fitToWidth onClose={()=>setOpen(false)}/>:<TextPreview entry={entry} onClose={()=>setOpen(false)}/>}
 </div>,document.body)}</>;
}
