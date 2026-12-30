import {lazy,Suspense,useState} from 'react';
import {createPortal} from 'react-dom';
import type {CourseGraph} from '../../shared/knowledge-api';
import type {Me} from '../../shared/teaching-api';
import {useDialogKeyboard} from '../use-dialog-keyboard';
import {textId} from '../../shared/text-id';
import './published-studio.css';

const Panel=lazy(()=>import('./PublishedReader'));
export type PublishedProps={source:CourseGraph;me:Me};

export function PublishedStudio({source,me}:PublishedProps){
 const [open,setOpen]=useState(false);
 const close=()=>setOpen(false);
 const dialog=useDialogKeyboard(open,close);
 const current=JSON.stringify([me.school,me.userId,me.role,source.courseId,source.model.revision,
  source.studio?.catalogue.map(c=>[c.material,c.section,c.digest])]);
 return <>
  <button type="button" onClick={()=>setOpen(true)}>已发布教材</button>
  {open&&createPortal(<div className="overlay kg-overlay kg-remote published-studio" onClick={e=>e.stopPropagation()}>
   <div ref={dialog} role="dialog" aria-modal="true" aria-label="已发布教材" className="published-reader">
    <header><strong>已发布教材 · 版本 {source.model.revision}</strong><button onClick={close}>关闭</button></header>
    <Suspense fallback={<p role="status">正在读取图谱…</p>}>
     <Panel key={textId(current)} source={source} me={me}/>
    </Suspense>
   </div>
  </div>,document.body)}
 </>;
}
