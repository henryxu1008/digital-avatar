import {useState} from 'react';
import type {FocusReview} from './focus-review';
import './focus-review.css';

export function FocusReviewPanel({rows,onExplain,onMaterial,onClose,busy,hasSources}:{rows:FocusReview[];onExplain:(r:FocusReview)=>void;onMaterial:(r:FocusReview)=>void;onClose:()=>void;busy:boolean;hasSources:boolean}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(1);
 const filtered=rows.filter(r=>(r.point+' '+r.question+' '+(r.material||'')).toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(filtered.length/8)),current=Math.min(page,pages);
 return <section className="focus-review-panel" aria-label="AI 针对性复习">
  <div className="focus-review-heading"><div><strong>AI 针对性复习</strong><p>依据本课程错题与扣分记录选择复习内容。</p></div><button type="button" onClick={onClose} aria-label="关闭针对性复习">×</button></div>
  {!hasSources?<p role="status">请先选择学习来源。</p>:rows.length?<><label className="focus-review-search">搜索薄弱点<input value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}} placeholder="知识点、题目或资料"/></label><div className="focus-review-list">{filtered.slice((current-1)*8,current*8).map(r=><div className="focus-review-row" key={r.id}>
   <div><b>{r.point}</b><small>{r.status} · {r.material||'未关联资料'} · {r.question}</small>{r.quizId&&!r.studioArtifactId&&!r.hasPublished&&<small>原题已更新或停用，无法复练原题。</small>}</div>
   <div className="focus-review-actions"><button type="button" disabled={busy} onClick={()=>onExplain(r)}>AI 讲解</button>{r.material&&<button type="button" disabled={busy} onClick={()=>onMaterial(r)}>查看资料</button>}</div>
  </div>)}</div>{!filtered.length&&<p role="status">没有匹配的薄弱点。</p>}{pages>1&&<div className="focus-review-pages"><small>共 {filtered.length} 项 · {current}/{pages} 页</small><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}<p className="focus-review-hint">这里用于讲解错题和回看资料；课程自测请使用上方「开始课程自测」。</p></>:<p role="status">当前没有待复习的薄弱点。完成课程自测后，系统会根据错题和作答情况生成复习建议。</p>}
 </section>;
}
