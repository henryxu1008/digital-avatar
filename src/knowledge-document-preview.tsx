import {useState} from 'react';
import {createPortal} from 'react-dom';
import {useKnowledgeBody} from './use-knowledge';
import type {Course,Store} from './identity';
import type {KnowledgeEntry} from './personal-knowledge';
import {CourseDocumentPreview} from './course-document-ui';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './knowledge-document-preview.css';

type PreviewEntry=Pick<KnowledgeEntry,'id'|'title'|'content'|'asset'|'courseName'>;

function TextPreview({store,entry,onClose}:{store:Store;entry:PreviewEntry;onClose:()=>void}){
 const body=useKnowledgeBody(store,entry);
 const dialog=useDialogKeyboard(true,onClose);
 return <div className="overlay document-overlay" onClick={onClose}><div ref={dialog} className="modal document-modal" role="dialog" aria-modal="true" aria-label="资料文本预览" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><div className="document-name"><h2>{entry.title}</h2><p className="muted">文本资料 · 只读预览</p></div><button aria-label="关闭预览" onClick={onClose}>×</button></div>
  <div className="document-preview-body"><div className="document-sheet"><div className="document-extracted-text">{body.error?<p role="alert">{body.error}<button onClick={body.retry}>重试</button></p>:body.data?.content??'加载中…'}</div></div></div>
 </div></div>;
}

export function KnowledgeDocumentButton({store,entry,label='查看资料'}:{store:Store;entry:PreviewEntry;label?:string}){
 const [open,setOpen]=useState(false);
 const course=entry.asset?{name:entry.courseName||'知识资料',materials:[entry.title],materialAssets:{[entry.title]:entry.asset}} as Course:undefined;
 return <><button type="button" onClick={()=>setOpen(true)}>{label}</button>{open&&createPortal(<div className="knowledge-preview-portal" onClick={e=>e.stopPropagation()}>
  {course?<CourseDocumentPreview course={course} name={entry.title} fitToWidth onClose={()=>setOpen(false)}/>:<TextPreview store={store} entry={entry} onClose={()=>setOpen(false)}/>}
 </div>,document.body)}</>;
}
