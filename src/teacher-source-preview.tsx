import {useEffect,useState} from 'react';
import {loadCourseFile} from './course-files';
import type {MaterialAsset} from './course-file-meta';

export function TeacherSourcePreview({asset,content}:{asset?:MaterialAsset;content?:string}){
 const [text,setText]=useState(content||''),[loading,setLoading]=useState(!!asset),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  if(!asset){setText(content||'');setLoading(false);setError('');return}
  let active=true;setLoading(true);setError('');setText('');
  loadCourseFile(asset).then(doc=>{if(active)setText(doc.sections.map(s=>s.label+'\n'+s.text).join('\n\n'))})
   .catch(e=>{if(active)setError(e instanceof Error?e.message:'读取失败')})
   .finally(()=>{if(active)setLoading(false)});
  return()=>{active=false};
 },[asset?.id,content,attempt]);
 return <div className="teacher-inline-preview" aria-live="polite">
  {loading?<p>正在读取资料…</p>:error?<><p role="alert">预览失败 · {error}</p><button type="button" onClick={()=>setAttempt(v=>v+1)}>重试预览</button></>:text?<><p>{text.slice(0,3000)}</p>{text.length>3000&&<small>预览前 3000 字，导入后可在资料详情查看解析分段。</small>}</>:<p>暂无可预览文本。</p>}
 </div>;
}
