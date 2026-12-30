import {useMemo,type ReactNode} from 'react';
import type {StudioBatchOutput} from '../../shared/studio-batch.mjs';
import {lessonMap} from '../../shared/studio-lesson.mjs';
import type {PublicationAudit} from '../studio-evidence-audit';
import {displayFormula} from '../studio-lesson-text';
import {derivationSteps,lessonReference,lessonReview} from './lessons-markdown';
import {translate} from '../i18n';

const views=['讲解路径','教学课件','教学导图'] as const;
export type LessonTarget={index:number;view?:typeof views[number];comparison?:string};
// The teaching order can differ from the source order. Use the same leaf K
// to find a lesson, its audited quotation and its two document projections.
export function PublishedLessons({output,quotes,target,locate,showQuote,renderDocument}:{
 output:StudioBatchOutput;quotes:PublicationAudit[];target?:LessonTarget;
 locate:(target:LessonTarget)=>void;showQuote:(topic:string)=>void;
 renderDocument:(document:StudioBatchOutput,title:string,jump:{index:number})=>ReactNode
}){
 const {lessons,comparisons}=output.teaching!;
 const map=useMemo(()=>lessonMap(output),[output]);
 const topic=(id:string)=>quotes.find(q=>q.topic===id)!;
 const index=target?.index??0,view=target?.view??views[0],lesson=lessons[index];
 const q=topic(lesson.topic),derivation=lesson.derivation;
 const parent=output.outline!.find(t=>t.id===q.topic)?.parent;
 const group=output.outline!.find(t=>t.id===parent);
 const check=lessonReview(output,lesson.topic);
 const projection=view==='教学导图'?map:output;
 const jump=useMemo(()=>{
  const id=target?.comparison??lesson.topic;
  return {index:projection.nodes?.findIndex(n=>n.topic===id)??
   projection.slides!.findIndex(s=>s.topic===id&&!s.bulletTopics)};
 },[target,projection,lesson]);
 const related=(id:string)=>comparisons.filter(c=>c.left===id||c.right===id);
 function endpoint(id:string){
  const source=topic(id),other=lessons.findIndex(l=>l.topic===id);
  return <div key={id} data-endpoint={id}>
   <strong>{source.heading}</strong>
   <button type="button" className="ps-citation" onClick={()=>showQuote(id)}>{lessonReference(source)} · 核对原文</button>
   {index!==other&&<button type="button" className="ps-citation" onClick={()=>locate({index:other})}>查看该讲</button>}
  </div>;
 }
 return <section className="ps-lessons" aria-label="教学讲解">
  <div className="ps-row ps-views" role="group" aria-label="讲解视图">
   {views.map(v=><button key={v} type="button" aria-pressed={view===v} className={view===v?'primary':''}
    onClick={()=>locate({index,view:v,comparison:v==='讲解路径'?undefined:target?.comparison})}>{translate(v)}</button>)}
   <strong>模型草稿 · 待教师审核</strong>
  </div>
  {view==='讲解路径'&&<div className="ps-row ps-steps">
   <button type="button" disabled={!index} onClick={()=>locate({index:index-1})}>上一讲</button>
   <select aria-label="选择讲解" value={index} onChange={e=>locate({index:Number(e.target.value)})}>
    {lessons.map((l,i)=><option key={l.topic} value={i}>{i+1} / {lessons.length} · {topic(l.topic).heading}
     {l.derivation?' · 含推导':''}{related(l.topic).length?' · 含比较':''}</option>)}
   </select>
   <button type="button" disabled={index+1===lessons.length} onClick={()=>locate({index:index+1})}>下一讲</button>
  </div>}
  {view!=='讲解路径'?renderDocument(projection,translate(view),jump):
   <article key={q.topic} data-lesson={q.topic} aria-live="polite">
    <small className="ps-note">{group?.heading}</small>
    <h3>{q.heading}</h3>
    <button type="button" className="ps-citation" onClick={()=>showQuote(q.topic)}>
     章节 {q.chapter} · {lessonReference(q)} · 核对原文</button>
    <p>{displayFormula(lesson.explain)}</p>
    {derivation&&<section className="ps-derivation">
     <h4>分步推导</h4>
     <ol>{derivationSteps(derivation).map(([label,value])=><li key={label}>
      <strong>{translate(label)}</strong> {displayFormula(value)}
     </li>)}</ol>
     <button type="button" className="ps-citation" onClick={()=>showQuote(q.topic)}>核对推导原文</button>
    </section>}
    <h4>如何应用</h4>
    <p>{displayFormula(lesson.application)}</p>
    {related(q.topic).map(c=><section key={c.topic} className="ps-comparison">
     <h4>对照阅读 · {c.axis}</h4>
     <div>{endpoint(c.left)}{endpoint(c.right)}</div>
     <p><strong>共同点</strong> {displayFormula(c.common)}</p>
     <p><strong>差异</strong> {displayFormula(c.difference)}</p>
     <button type="button" className="ps-citation" onClick={()=>locate({index,view:'教学课件',comparison:c.topic})}>查看对比课件</button>
    </section>)}
    {check&&<section className="ps-review">
     <h4>学习检查</h4>
     <p>{displayFormula(check.question)}</p>
     <details><summary>查看参考答案</summary><p>{displayFormula(check.answer)}</p></details>
    </section>}
   </article>}
 </section>;
}
