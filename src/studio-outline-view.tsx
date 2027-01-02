import {Fragment,useMemo,useRef,useState} from 'react';
import {useRead} from './artifact-reader';
import type {Course} from './identity';
import type {StudioOutput} from './studio-tasks';
import {outlinePartSize,type OutlineCoverage} from './studio-outline-sources';
import {courseIndexLimit,previewOutline} from './studio-outline-input';
import {outlineLeafCitations,slideCitationIndices} from './studio-outline';
import {PartJump,StudioCourseView} from './studio-course-view';

export function useOutlineCoverage(course:Course|undefined,materials:string[],enabled:boolean){
 const key=enabled&&course?JSON.stringify([course.id,materials.map(m=>[m,course.materialAssets?.[m]?.id]),
  course.studioReview?.revision,course.knowledgeModel?.revision]):'';
 // Keep the selector available during a new read, but never carry coverage
 // or a selected part across a change in the ordered file versions.
 const [choice,setChoice]=useState<{key:string;part:number;ranges:{first:string;last:string}[]}>();
 const current=choice?.key===key?choice:undefined,part=current?.part??0;
 const request=useMemo(()=>key&&course?(signal:AbortSignal)=>previewOutline(course,materials,signal,part):undefined,[key,part]);
 const preview=useRead(request);
 const ranges=preview.data?.ranges??current?.ranges??[];
 return {...preview,part,ranges,selectPart:(part:number)=>setChoice({key,part,ranges})};
}

export function OutlinePartSelector({preview,allowed}:{preview:ReturnType<typeof useOutlineCoverage>;allowed?:()=>boolean}){
 const {part,ranges,selectPart}=preview;
 const picker=useRef<HTMLSelectElement>(null);
 const {courseIndex,coverage}=preview.data??{};
 if(!ranges.length)return courseIndex?<StudioCourseView index={courseIndex} window={coverage?.course} allowed={allowed}
  part={0} available={courseIndex.chapters.length}/>:null;
 const current=ranges[part-1];
 return <div className="studio-outline-part">
  {ranges.length<=100?<label>生成范围<select ref={picker} value={part} onChange={e=>selectPart(Number(e.target.value))}>
   <option value={0}>全书概览（抽样）</option>
   {ranges.map(({first,last},i)=><option key={i} value={i+1}>分册 {i+1} · {first}{last!==first&&' — '+last}</option>)}
  </select></label>:<>
   <div className="studio-course-nav">
    <b>生成范围 · {part?<>分册 {part}</>:'全书概览'}</b>
    <button type="button" onClick={()=>selectPart(0)} disabled={!part}>全书概览（抽样）</button>
   </div>
   {current&&<small>{current.first}{current.last!==current.first&&' — '+current.last}</small>}
   <PartJump key={part} part={part} total={ranges.length} select={selectPart} choose/>
  </>}
  <small>共 {ranges.length} 册，每册最多 {outlinePartSize} 个章节或页面。每次仅生成当前范围。</small>
  {courseIndex&&coverage?.selection&&<StudioCourseView key={part} index={courseIndex} window={coverage.course} allowed={allowed}
   part={part} available={coverage.selection.available} selectPart={value=>{selectPart(value);picker.current?.focus()}}/>}
 </div>;
}

export function OutlineCoverageView({coverage,output}:{coverage:OutlineCoverage;output?:StudioOutput}){
 const {files,totalChunks,sentChunks,sectionCount,selection}=coverage;
 const sent=files.filter(f=>f.sentChunks>0).length;
 const cited=output&&outlineLeafCitations(output,coverage);
 const rows=files.map(file=>{
  const sections=[...new Set(file.sections)],refs=cited?.get(file.material);
  return {...file,sections,used:sections.filter(s=>refs?.has(s)),unused:sections.filter(s=>!refs?.has(s))};
 });
 const selected=rows.reduce((sum,f)=>sum+f.sections.length,0);
 const used=rows.reduce((sum,f)=>sum+f.used.length,0);
 return <details className="studio-outline-coverage">
  <summary>资料覆盖 · {sent}/{files.length} 份资料 · {sentChunks}/{totalChunks} 个片段{cited&&<> · 引用 {rows.filter(f=>f.used.length).length} 份资料</>}
   <small>{selection&&<>{selection.part?<>分册 {selection.part}</>:'全书概览'} · </>}章节或页面 · 选入 {selected}
    {selection&&<>/{selection.available}</>}{cited&&<> · 实际引用 {used}{used<selected&&<> · 已选未引用 {selected-used}</>}</>}</small>
   {!output?<small>选入的章节或页面可能不会全部讲到。</small>:
    !cited&&<small>引用信息不完整，无法核对章节覆盖。</small>}
  </summary>
  <p>共提取 {sectionCount} 个非空章节或页面。{sentChunks<totalChunks?'本次为抽样，未发送的内容不参与生成。':'已包含提取出的全部文本片段。'}</p>
  {cited&&<p>只统计末级主题的原文引用，不计课程导航、学习目标和总结页。</p>}
  {rows.map(f=><div key={f.material}>
   <b>{f.material}</b> · {f.sentChunks}/{f.totalChunks}
   {cited&&!!f.sentChunks&&<> · {f.used.length?'已引用':'未引用'} {f.used.length}/{f.sections.length}</>}
   {!f.sentChunks?<small>{f.totalChunks?'未纳入本次抽样':'没有可用文本'}</small>:
    !cited?<small>{f.sections.join('、')}</small>:<>
     {!!f.used.length&&<small>引用位置 · {f.used.join('、')}</small>}
     {!!f.unused.length&&<small>已选未引用 · {f.unused.join('、')}</small>}
    </>}
  </div>)}
 </details>;
}

export function OutlineDetails({output,allowed}:{output:StudioOutput;allowed?:()=>boolean}){
 if(!output.coverage||!output.outline)return null;
 const rows=output.outline;
 const {selection,courseIndex,course}=output.coverage;
 return <>
  <OutlineCoverageView coverage={output.coverage} output={output}/>
  <details className="studio-outline-coverage">
   <summary>知识大纲与原文依据 · {rows.length} 个主题</summary>
   {rows.map(t=>{
    const parent=t.parent&&rows.find(p=>p.id===t.parent)?.heading;
    // Composite covers and summaries may mention several topics. Only
    // single-topic pages carry a location for their individual topic.
    const index=(output.nodes??output.slides)?.findIndex(c=>c.topic===t.id&&
     !('bulletTopics' in c&&c.bulletTopics))??-1;
    const refs=slideCitationIndices(output,index);
    return <div key={t.id}>
     <b>{parent&&<>{parent} › </>}{t.heading}</b>
     <p>{t.text}</p>
     {!refs.length&&<blockquote>{t.evidence}</blockquote>}
     {refs.map(i=><Fragment key={i}>
      <blockquote>{output.cards[i].evidence??t.evidence}</blockquote>
      <small>{output.cards[i].source} · {output.cards[i].label}</small>
     </Fragment>)}
    </div>;
   })}
  </details>
  {courseIndex?<StudioCourseView index={courseIndex} window={course} part={selection?.part??0} semantic={output.semantic}
   available={selection?.available??courseIndex.chapters.length} allowed={allowed}/>:
   course&&!courseIndex&&<small className="studio-course-note">
    {course.total>courseIndexLimit?'本次成果仅保存生成范围，完整大纲可在原资料的生成预览中查看或下载。':'完整课程大纲仅保留在原设备，当前显示本次生成范围。'}
   </small>}
 </>;
}
