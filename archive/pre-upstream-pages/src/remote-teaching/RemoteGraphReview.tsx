import {useEffect,useRef,useState} from 'react';
import type {CourseGraph,GraphCommand} from '../../shared/knowledge-api';
import {preparePublication} from '../studio-publication';
import {reviewDraft,type ReviewDraft} from '../studio-review-draft';
import {ReviewDesk} from '../studio-teacher-review';
import {translate} from '../i18n';
import {graphBody} from './graph-data';
import {ReviewComparison} from './ReviewComparison';
import {displayTime} from './Forms';
import './remote-graph-review.css';

type Body=Extract<GraphCommand,{kind:'graph'}>['body'];
export type ReviewBody=Body&{studio:NonNullable<Body['studio']>};
type Props={source:CourseGraph;disabled:boolean;back:()=>void;onDirty:(dirty:boolean)=>void;send:(body:ReviewBody)=>void};
type Preparation=Awaited<ReturnType<typeof preparePublication>>&{draft:ReviewDraft};
const decisions={approve:'通过并发布',reject:'退回修改',withdraw:'撤回提案'};
type Decision=keyof typeof decisions;

function Recent({source}:{source:CourseGraph}){
 if(!source.decisions?.length)return null;
 return <details className="rgr-list">
  <summary>近期审核 · {source.decisions.length}</summary>
  {source.decisions.map(row=><div key={row.id}>
   <b>{translate(decisions[row.action])}</b> · {row.author} → {row.reviewer}
   <small>{displayTime(row.createdAt)}</small>
   {row.note&&<p>{row.note}</p>}
  </div>)}
 </details>;
}

function MaterialProof({source,data}:{source:CourseGraph;data:Preparation['data']}){
 const previous=new Map(source.studio?.origins?.map(row=>[row.material,row]));
 const checked=new Map(source.pending?.materialEvidence?.map(row=>[row.material,row]));
 return <details className="rgr-list rgr-proof" open={!!source.pending}>
  <summary>原件与校方文本核对</summary>
  <p>文件指纹由提交设备计算。校方文本匹配仅核对章节节选，不能证明原件相同。</p>
  {data.origins?.map(row=>{
   const saved=previous.get(row.material),check=checked.get(row.material);
   return <div key={row.material}>
    <b>{row.material}</b>
    <small>{row.format.toUpperCase()} · {row.bytes.toLocaleString()} B · {row.parser}</small>
    {saved&&<small>{saved.fileDigest===row.fileDigest?'原件指纹相同':saved.catalogueDigest===row.catalogueDigest?
     '文件已变化，提取的章节内容相同':'文件与章节内容均有变化'}</small>}
    {check?<><span>校方资源 {check.resourceId} · 版本 {check.version}</span>
     <b>节选匹配 {check.matched} / {check.total}</b>
     {check.matched<check.total&&<p role="alert">部分节选在校方文本中未匹配，请对照原件核实。</p>}</>:
     <span>{source.pending?'没有可比对的校方文本':'提交后由服务端核对校方文本'}</span>}
    <details><summary>查看完整指纹</summary>
     <small>文件 SHA-256</small><code>{row.fileDigest}</code>
     <small>目录 SHA-256</small><code>{row.catalogueDigest}</code>
    </details>
   </div>;
  })}
 </details>;
}

export default function RemoteGraphReview({source,disabled,send,back,onDirty}:Props){
 const {pending,materials}=source;
 const [files,setFiles]=useState(new Map<string,File>()),[note,setNote]=useState('');
 const [prepared,setPrepared]=useState<Preparation>();
 const [busy,setBusy]=useState(false),[editing,setEditing]=useState(false),[edited,setEdited]=useState(false);
 const [error,setError]=useState('');
 const job=useRef<AbortController|null>(null);
 const dirty=!!files.size||!!note||!!prepared||edited;
 useEffect(()=>{onDirty(dirty)},[dirty,onDirty]);
 useEffect(()=>{
  if(!dirty||editing)return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
  window.addEventListener('beforeunload',warn);
  return()=>window.removeEventListener('beforeunload',warn);
 },[dirty,editing]);
 useEffect(()=>{if(disabled)job.current?.abort();return()=>job.current?.abort()},[disabled]);
 async function prepare(){
  if(disabled||pending||job.current)return;
  const controller=new AbortController();job.current=controller;setBusy(true);setError('');
  try{
   const docs=materials.flatMap(material=>files.has(material)?[{material,file:files.get(material)!}]:[]);
   const result=await preparePublication(source,docs,controller.signal);
   controller.signal.throwIfAborted();
   setPrepared({...result,draft:reviewDraft(result.course)});
  }catch(e){
   if(!controller.signal.aborted)setError(translate(e instanceof Error?e.message:'资料读取失败，请核对原文后重试。'));
  }finally{job.current=null;setBusy(false)}
 }
 function propose(){
  if(disabled||pending||!prepared||!note.trim())return;
  const {draft,data}=prepared;
  send({...graphBody(draft.model,source),studio:{action:'propose',materialsDigest:source.materialsDigest,
   data:{...data,review:draft.review},note:note.trim()}});
 }
 function decide(action:Decision){
  if(disabled||!pending||pending.mine!==(action==='withdraw')||action==='reject'&&!note.trim())return;
  send({expectedRevision:source.model.revision,entities:[],relations:[],questionVersions:[],
   studio:{action,id:pending.id,note:note.trim()}});
 }
 if(editing&&prepared){
  const {course,index,draft}=prepared;
  return <ReviewDesk remote locked={disabled} course={course} initial={draft} index={index}
   versions={course.materials.map(m=>[m,course.materialAssets![m].id])} onDirty={setEdited}
   onBack={()=>{if(!edited||window.confirm('放弃尚未保存的图谱修改？')){setEditing(false);setEdited(false)}}}
   commit={next=>{
    setPrepared({...prepared,draft:next,data:{...prepared.data,review:next.review}});
    setEditing(false);setEdited(false);
   }}/>;
 }
 const comparison=pending??(prepared&&{model:prepared.draft.model,data:prepared.data});
 const prompt=pending?.mine?'撤回说明':pending?'审核意见':'提案说明';
 return <section className="rgr" aria-label="协同复核">
  <div className="rgr-body">
   <div className="rgr-tools">
    <h3>{pending?'待审提案':prepared?'提案预览':'协同复核'}</h3>
    <Recent source={source}/>
    {pending?<div className="rgr-author">
     <strong>{pending.author} · {displayTime(pending.createdAt)}</strong>
     <p>{pending.note}</p>
     <small>{pending.mine?'请等待另一位教师审核。作者只能撤回自己的提案。':'请对照原文、知识点和关系变更后再决定是否发布。'}</small>
    </div>:prepared?<div className="rgr-author">
     <p>可只更新教材，也可复核知识点与先修关系。</p>
     <button disabled={disabled} onClick={()=>{
      if(window.confirm('重选教材会放弃本次标注，继续吗？')){setPrepared(undefined);setFiles(new Map())}
     }}>重选教材</button>
     {prepared.index.chapters.length>1&&<button disabled={disabled} onClick={()=>setEditing(true)}>复核教材关系</button>}
    </div>:<p>每份文档对应一项课程资料。只替换选中的教材，其他已发布教材将保留。</p>}
    {comparison&&<label>{translate(prompt)}
     <textarea aria-label={translate(prompt)} disabled={disabled} value={note} maxLength={500} rows={4}
      onChange={e=>setNote(e.target.value)}/>
     <small>{!pending?'请说明本次变更。':pending.mine?'可选填撤回原因。':'退回时必须填写意见。'} {note.length}/500</small>
    </label>}
   </div>
   {!comparison?<div className="rgr-files">
    <h4>选择教材文件</h4>
    <p>支持 PDF、DOCX 和 PPTX。原件留在本机。提交时上传文件指纹、大小、格式、解析版本、目录和章节指纹、每章最多 700 个字符的原文节选及图谱标注。</p>
    {!materials.length&&<p>当前教学班暂无课程资料。</p>}
    {materials.map(material=><label key={material}>
     <span>{material}{source.studio?.catalogue.some(c=>c.material===material)&&<small>已发布</small>}</span>
     <input type="file" accept=".docx,.pptx,.pdf" aria-label={material} disabled={disabled||busy} onChange={e=>{
      const next=new Map(files),file=e.target.files?.[0];
      if(file)next.set(material,file);else next.delete(material);
      setFiles(next);setError('');
     }}/>
    </label>)}
    {error&&<p role="alert">{error}</p>}
   </div>:<div>
    {!!comparison.data.origins?.length&&<MaterialProof source={source} data={comparison.data}/>}
    <ReviewComparison source={source} data={comparison.data} model={comparison.model}/>
   </div>}
  </div>
  <div className="rgr-foot">
   <button onClick={back}>返回当前图谱</button>
   {pending?pending.mine?<button disabled={disabled} onClick={()=>decide('withdraw')}>撤回提案</button>:<>
    <button disabled={disabled||!note.trim()} onClick={()=>decide('reject')}>退回修改</button>
    <button className="primary" disabled={disabled} onClick={()=>decide('approve')}>通过并发布</button>
   </>:prepared?<button className="primary" disabled={disabled||!note.trim()} onClick={propose}>提交提案</button>:
    busy?<button onClick={()=>job.current?.abort()}>取消读取</button>:
    <button className="primary" disabled={disabled||!files.size&&!source.studio} onClick={prepare}>
     {!files.size&&source.studio?'沿用已发布教材':'读取并预览'}
    </button>}
  </div>
 </section>;
}
