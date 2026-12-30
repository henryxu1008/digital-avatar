import {useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react';
import type {CourseIndex,CourseWindow,SemanticPair} from '../shared/studio-course.mjs';
import {outlinePartSize} from './studio-outline-sources';
import {translate} from './i18n';
import {courseConnections,courseMarkdown,coursePosition,courseSuggestions,type CourseConnection} from './studio-course-markdown';
import {downloadStudioFile} from './studio-download';
import {writeReviewCandidates} from './studio-review-exchange';
import {StudioVectorPanel} from './studio-vector-panel';
import {StudioSemanticView} from './studio-semantic-view';
import './studio-course.css';

type Chapter=CourseIndex['chapters'][number];
type ChapterNavigation={id:string;target?:{chapter:number};actions:(chapter:number)=>ReactNode};
const position=(chapter:Chapter)=>coursePosition(chapter,translate('第{part}册第{item}项'));
const pageSize=5;

// Keep the native range picker for ordinary books. A numeric jump avoids a
// select with thousands of options for very large collections.
export function PartJump({part,total,select,choose=false}:{part:number;total:number;select:(n:number)=>void;choose?:boolean}){
 const [draft,setDraft]=useState(String(part||1));
 const n=Number(draft),valid=Number.isInteger(n)&&n>=1&&n<=total;
 return <div className="studio-course-jump">
  <label>{choose?'选择生成分册':'跳转到分册'}<input type="number" min="1" max={total} value={draft} aria-invalid={!valid}
   onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{
    if(e.key==='Enter'){e.preventDefault();if(valid)select(n)}
   }}/></label>
  <span>/ {total}</span>
  <button type="button" disabled={!valid} onClick={()=>select(n)}>{choose?'确认分册':'跳转'}</button>
 </div>;
}

function relationLabel(kind:CourseConnection['kind'],incoming:boolean){
 switch(kind){
  case 'requires':return incoming?translate('先修章节'):translate('以本章为先修');
  case 'reference':return incoming?translate('本章引用'):translate('引用本章');
  case 'repeat':return incoming?translate('重复回顾 · 首讲'):translate('后续回顾');
  case 'concept':return translate('共同概念');
 }
}

function Connections({chapter,items,chapters,jump,actions}:{
 chapter:Chapter;items:CourseConnection[];chapters:Chapter[];jump:(c:Chapter)=>void
 actions?:ChapterNavigation['actions']
}){
 const [page,setPage]=useState(0);
 const pages=Math.ceil(items.length/pageSize);
 return <>
  {actions?.(chapter.id)}
  {chapter.focus&&<div className="studio-course-focus"><b>本章重点</b><p>{chapter.focus}</p></div>}
  {!items.length&&<p>未找到明确的跨章联系。</p>}
  {items.slice(page*pageSize,(page+1)*pageSize).map((item,i)=>{
   const incoming=item.to===chapter.id,target=chapters[(incoming?item.from:item.to)-1];
   const source=chapters[item.to-1];
   if(!target||!source)return null;
   return <div className="studio-course-link" key={page*pageSize+i}>
    <strong data-kind={item.kind}>{relationLabel(item.kind,incoming)}</strong>
    {item.term&&<span>「{item.term}」</span>}
    <button type="button" onClick={()=>jump(target)}>
     {position(target)} · {target.section}<small>{target.material}</small>
    </button>
    {item.confirmed&&<small>教师已确认先修关系</small>}
    {actions?.(target.id)}
    {item.evidence&&<details>
     <summary>查看依据</summary>
     <blockquote>{item.evidence}<cite>{source.material} · {source.section}</cite></blockquote>
    </details>}
   </div>;
  })}
  {pages>1&&<div className="studio-course-nav">
   <button type="button" disabled={!page} onClick={()=>setPage(page-1)}>上一组联系</button>
   <span aria-live="polite">{page+1} / {pages}</span>
   <button type="button" disabled={page+1>=pages} onClick={()=>setPage(page+1)}>下一组联系</button>
  </div>}
 </>;
}

export function StudioCourseView({index,part,available,selectPart,allowed,semantic,window:scope,beforeDownload,navigation}:{
 window?:CourseWindow;
 navigation?:ChapterNavigation;
 beforeDownload?:()=>Promise<boolean>;
 index:CourseIndex;part:number;available:number;selectPart?:(part:number)=>void;allowed?:()=>boolean;semantic?:SemanticPair[]
}){
 const {chapters}=index,total=Math.ceil(chapters.length/outlinePartSize);
 const [view,browse]=useState(part&&part<=total?part:1);
 const [active,expand]=useState<number>();
 const [graph,showGraph]=useState(false);
 const [vectors,setVectors]=useState<{index:CourseIndex;view:number;pairs:SemanticPair[]}>();
 const currentVectors=vectors?.index===index&&vectors.view===view?vectors.pairs:undefined;
 const pairs=useMemo(()=>courseSuggestions(index,semantic,currentVectors),[index,semantic,currentVectors]);
 const [error,setError]=useState('');
 const prefix=useId(),focus=useRef<number|undefined>(undefined);
 const outline=useRef<HTMLDetailsElement>(null),target=navigation?.target;
 const first=(view-1)*outlinePartSize,previous=chapters[first-1],next=chapters[first+outlinePartSize];
 const visible=chapters.slice(first,first+outlinePartSize);
 const relations=useMemo(()=>courseConnections(index,view),[index,view]);
 async function exportCandidates(){
  try{
   if(beforeDownload&&!await beforeDownload())return;
   if(!allowed?.()){setError(translate('原资料已不可访问，无法下载全课程大纲。'));return}
   const file=new Blob([writeReviewCandidates(index,pairs)],{type:'application/json'});
   downloadStudioFile(file,translate('待复核关系')+'.json');
   setError('');
  }catch{setError(translate('候选文件导出失败，请缩小教材范围。'))}
 }
 async function download(){
  try{
   if(beforeDownload&&!await beforeDownload())return;
   if(!allowed?.()){setError(translate('原资料已不可访问，无法下载全课程大纲。'));return}
   const file=new Blob([courseMarkdown(index,semantic,currentVectors)],{type:'text/markdown;charset=utf-8'});
   downloadStudioFile(file,translate('全课程大纲')+'.md');
   setError('');
  }catch{setError(translate('大纲下载失败，请重试。'))}
 }
 function jump(chapter:Chapter){
  focus.current=chapter.id;showGraph(false);browse(chapter.part);expand(chapter.id);
 }
 useEffect(()=>{
  const chapter=target&&chapters[target.chapter-1];
  if(!chapter||chapter.id!==target?.chapter||!outline.current)return;
  outline.current.open=true;
  jump(chapter);
 },[target,chapters]);
 useEffect(()=>{
  // A return from a quotation can target the already open chapter, or one
  // in another volume whose button appears only after the next render.
  if(focus.current===undefined||focus.current!==active||graph)return;
  document.getElementById(prefix+'-chapter-'+focus.current)?.focus();
  focus.current=undefined;
 },[prefix,view,active,graph,target]);
 if(!chapters.length)return null;
 function turn(n:number){browse(n);expand(undefined)}
 return <details className="studio-course-outline" ref={outline} id={navigation?.id}>
  <summary>全课程大纲 · {chapters.length}{available>chapters.length&&<>/{available}</>} 章 · {total} 册</summary>
  <div className="studio-course-panel">
   {!!index.reviewed?.points.length&&scope&&<small className="studio-course-note">
    教师复核 · 本次讲解 {scope.ids.length} 章，知识点回顾 {scope.revisit?.length??0} 章
   </small>}
   <div className="studio-semantic-switch">
    <button type="button" aria-pressed={!graph} onClick={()=>showGraph(false)}>章节目录</button>
    <button type="button" aria-pressed={graph} onClick={()=>showGraph(true)}>课程知识图谱</button>
   </div>
   {graph?<>{allowed&&<StudioVectorPanel index={index} part={view} allowed={allowed}
     complete={rows=>setVectors({index,view,pairs:rows})}/>}
    <StudioSemanticView index={index} semantic={pairs} jump={jump}/></>:<>
   <p>前后册按阅读顺序排列。先修关系标明教师确认或教材依据，重复回顾与共同概念不代表先修。</p>
   <div className="studio-course-nav">
    <button type="button" disabled={!previous} onClick={()=>turn(view-1)}>上一册</button>
    <b aria-live="polite">分册 {view} / {total}</b>
    <button type="button" disabled={!next} onClick={()=>turn(view+1)}>下一册</button>
    {selectPart&&<button className="studio-course-choose" type="button" disabled={view===part}
     onClick={()=>selectPart(view)}>{view===part?'当前生成范围':'设为生成范围'}</button>}
   </div>
   {total>3&&<PartJump key={view} part={view} total={total} select={turn}/>}
   <div className="studio-course-pages" key={view}>
    {previous&&<small>上一册末章 · {previous.section}</small>}
    <ol start={first+1}>
     {visible.map(chapter=>{
      const items=relations.get(chapter.id)??[],open=active===chapter.id;
      const id=prefix+'-chapter-'+chapter.id;
      return <li key={chapter.id}>
       <button type="button" id={id} className="studio-course-topic" aria-expanded={open}
        aria-controls={open?id+'-body':undefined} onClick={()=>expand(open?undefined:chapter.id)}>
        <span>{position(chapter)}</span>
        <span>{chapter.section}<small>{chapter.material}</small></span>
        {!!items.length&&<span>{items.length} 项联系</span>}
        <span aria-hidden="true">{open?'−':'+'}</span>
       </button>
       {open&&<div id={id+'-body'} className="studio-course-body">
        <Connections chapter={chapter} items={items} chapters={chapters} jump={jump} actions={navigation?.actions}/>
       </div>}
      </li>;
     })}
    </ol>
    {next&&<small>下一册首章 · {next.section}</small>}
   </div>
   </>}
   {allowed&&available===chapters.length&&<div className="studio-course-export">
    <small>包含全部分册的资料名、重点和原文依据，请妥善保管。</small>
    <button type="button" onClick={download}>下载全课程大纲 Markdown</button>
    {!!pairs.length&&<>
     <button type="button" onClick={exportCandidates}>导出待复核关系</button>
     <small>候选文件只含目录指纹、章节编号和关系类型。请交给教师用相同教材核对。</small>
    </>}
   </div>}
   {error&&<p role="alert">{error}</p>}
  </div>
 </details>;
}
