import {useEffect,useState} from 'react';
import type {Me} from '../shared/teaching-api.ts';
import {fragmentsSchema,resourcePath,type Resource,type Fragments} from '../shared/resource-api.ts';
import {request} from './remote-teaching/client.ts';

// The original's server-side parser supplies both the page and the quote. In
// particular a scan cannot acquire a transcript from client resource.text.
export function SchoolLibraryFragments({me,resource}:{me:Me;resource:Resource}){
 const [page,setPage]=useState(1),[rows,setRows]=useState<Fragments>(),[error,setError]=useState(''),[version,reload]=useState(0);
 useEffect(()=>{const control=new AbortController(),signal=control.signal;setRows(undefined);setError('');
  const refresh=()=>{if(!document.hidden){setRows(undefined);reload(n=>n+1)}};
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  if(resource.available&&resource.status==='ready')void request(resourcePath+'/'+encodeURIComponent(resource.resourceId)+'/fragments?revision='+resource.revision+'&page='+page+'&pageSize=10',fragmentsSchema,me,signal)
   .then(result=>{if(!signal.aborted){if(result.page!==page)throw Error('分段页码不符。');setRows(result)}}).catch(()=>{if(!signal.aborted)setError('资料已变化或无法读取。')});
  return()=>{control.abort();window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)};
 },[me,resource.resourceId,resource.revision,resource.status,resource.available,page,version]);
 if(!resource.available||resource.status!=='ready')return <p className="notice">{resource.status==='ocr'?'原件已保存，尚无 OCR 正文或可检索分段。':'当前没有可读取的原文分段。'}</p>;
 return <section aria-label="原文分段"><h3>原文分段</h3>{error?<p role="alert">{error} <button onClick={()=>reload(n=>n+1)}>重新读取</button></p>:!rows?<p role="status">正在读取原件的分段…</p>:<>{!rows.total&&<p>没有可展示的原文分段。</p>}{rows.items.map((r,i)=><div className="knowledge-result learning-document-content" key={i}><b>{r.location}</b><p>{r.text}</p></div>)}{rows.total>rows.pageSize&&<div className="knowledge-pagination"><small>第 {rows.page}/{Math.ceil(rows.total/rows.pageSize)} 页</small><button disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button><button disabled={page*rows.pageSize>=rows.total} onClick={()=>setPage(page+1)}>下一页</button></div>}</>}</section>;
}
