import {lazy,Suspense,useState} from 'react';
import {Library} from 'lucide-react';
import type {Me} from '../../shared/teaching-api';

const LibraryGraphs=lazy(()=>import('./LibraryGraphs'));
export function LibraryButton({me,tick}:{me:Me;tick:number}){
 const [open,setOpen]=useState(false);
 return <>
  <button aria-haspopup="dialog" onClick={()=>setOpen(true)}><Library/>{me.knowledgeManager?'知识库治理':'知识库'}</button>
  {open&&<Suspense fallback={<small role="status">正在读取知识库…</small>}>
   <LibraryGraphs me={me} tick={tick} close={()=>setOpen(false)}/>
  </Suspense>}
 </>;
}
