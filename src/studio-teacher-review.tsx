import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,ArrowLeftRight,Check,Undo2} from 'lucide-react';
import type {Course,Store,User} from './identity';
import type {CourseIndex,SemanticPair} from '../shared/studio-course.mjs';
import {translate} from './i18n';
import {StudioVectorPanel} from './studio-vector-panel';
import {readReviewCandidates} from './studio-review-exchange';
import {reviewCoursePair} from './studio-relation-review';
import {courseSuggestions} from './studio-course-markdown';
import {applyReview,isReviewDeclined,reviewDraft,reviewPoint,type ReviewDraft} from './studio-review-draft';
import './studio-teacher-review.css';

type Props={store:Store;user:User;course:Course;onDirty:(value:boolean)=>void;onBack:()=>void;onSave:(store:Store)=>void};
type Session={index:CourseIndex;initial:ReviewDraft;versions:[string,string][]};
type LocalSession=Session&{save:typeof import('./studio-knowledge-review')['saveStudioReview']};
type Desk=Session&Pick<Props,'course'|'onDirty'|'onBack'>&{
 reset?:()=>void;commit:(draft:ReviewDraft)=>void;remote?:boolean;locked?:boolean;
};
type Chapter=CourseIndex['chapters'][number];
type Action=Parameters<typeof applyReview>[3]['action'];
const fail=(e:unknown)=>translate(e instanceof Error?e.message:'资料读取失败，请核对原文后重试。');
const sameFiles=(course:Course,versions:Session['versions'])=>versions.every(([name,id])=>
 course.materials.includes(name)&&course.materialAssets?.[name]?.id===id);
const changed='教材版本已变更，请重新读取。';

export default function StudioTeacherReview(props:Props){
 const {course,onBack}=props;
 const files=course.materials.filter(name=>!!course.materialAssets?.[name]?.id);
 const [selected,setSelected]=useState<string[]>([]);
 const [session,setSession]=useState<LocalSession>(),[error,setError]=useState('');
 const [loading,setLoading]=useState(false);
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 async function read(){
  const names=files.filter(name=>selected.includes(name));
  if(!names.length||request.current)return;
  const versions:Session['versions']=names.map(name=>[name,course.materialAssets![name].id]);
  const job=new AbortController();
  request.current=job;setLoading(true);setError('');
  try{
   // The remote editor shares the desk, but neither the local file store nor
   // the demo identity and authorization layer.
   const [{readReviewIndex},{saveStudioReview}]=await Promise.all([import('./studio-outline-input'),import('./studio-knowledge-review')]);
   job.signal.throwIfAborted();
   const index=await readReviewIndex(course,names,job.signal);
   job.signal.throwIfAborted();
   if(!sameFiles(course,versions))throw Error(changed);
   if(!index||index.chapters.length<2)throw Error('需要至少两个有正文的章节，请补选教材。');
   setSession({index,initial:reviewDraft(course),versions,save:saveStudioReview});
  }catch(e){if(!job.signal.aborted)setError(fail(e))}
  finally{if(request.current===job){request.current=null;setLoading(false)}}
 }
 if(session)return <ReviewDesk {...props} {...session} reset={()=>{props.onDirty(false);setSession(undefined)}}
  commit={draft=>props.onSave(session.save(props.store,props.user,course.id,draft))}/>;
 return <section className="str-panel" aria-label="复核教材关系">
  <div className="str-scroll">
   <div className="str-start">
    <h3>复核教材关系</h3>
    <p>选择本课程的教材，在本机读取章节与原文。不会读取学生任务。</p>
    {files.length?<fieldset disabled={loading}><legend>选择教材</legend>
     {files.map(name=><label key={name}><input type="checkbox" checked={selected.includes(name)}
      onChange={e=>setSelected(e.target.checked?[...selected,name]:selected.filter(x=>x!==name))}/>{name}</label>)}
    </fieldset>:<p role="status">本课程暂无可读取的教材，请先添加课程资料。</p>}
    {error&&<p role="alert">{error}</p>}
   </div>
  </div>
  <div className="str-footer">
   <button type="button" onClick={onBack}><ArrowLeft size={15}/>返回图谱</button>
   {loading?<><small role="status">正在读取教材…</small><button type="button" onClick={()=>request.current?.abort()}>取消读取</button></>:
    <button type="button" className="primary" disabled={!selected.length} onClick={read}>读取教材</button>}
  </div>
 </section>;
}

function manual(index:CourseIndex,from:number,to:number,kind:SemanticPair['kind']='infer'):SemanticPair{
 const a=index.chapters[from-1],b=index.chapters[to-1];
 return {from,to,kind,term:a.section,other:b.section,left:a.focus||a.section,right:b.focus||b.section,reason:''};
}
function suggestions(index:CourseIndex){
 const terms:SemanticPair[]=[];
 for(const {mentions} of index.terms??[]){
  const [a,...rest]=mentions;
  for(const b of rest)if(a.chapter!==b.chapter)terms.push({from:a.chapter,to:b.chapter,term:a.term,other:b.term,
   left:a.evidence,right:b.evidence,kind:'same',reason:'两章提及同一组术语，请核对含义与适用条件。'});
 }
 const links=index.links.map(({from,to,kind,evidence})=>({...manual(index,from,to,kind==='requires'?'infer':'related'),right:evidence}));
 return {infer:courseSuggestions(index),terms,links};
}
const categories={infer:'隐含先修',terms:'术语对照',links:'教材引用',vector:'本机向量',file:'导入候选',manual:'手选章节'};
type Group=keyof typeof categories;
const verdict={supported:'原文支持',uncertain:'证据不足',conflict:'证据冲突'};
const names={infer:'隐含先修',same:'可能同义',related:'相关概念'};
type Fields={name:string;other:string;description:string;aliases:string;conditions:string;counterexample:string};
const canonical=(s:string)=>s.normalize('NFKC').trim().toLowerCase();

export function ReviewDesk({course,onBack,onDirty,initial,versions,index,reset,commit,remote,locked}:Desk){
 const local=useMemo(()=>suggestions(index),[index]);
 const [file,setFile]=useState<SemanticPair[]>([]),[vector,setVector]=useState<SemanticPair[]>([]);
 const [part,setPart]=useState(1);
 const lists={...local,file,vector,manual:[]};
 const start=local.infer.length?'infer':local.terms.length?'terms':local.links.length?'links':'manual';
 const [group,setGroup]=useState<Group>(start),[position,setPosition]=useState(0);
 const [pair,setPair]=useState<SemanticPair>(()=>lists[start][0]??manual(index,1,2));
 const [draft,setDraft]=useState(initial),[history,setHistory]=useState<ReviewDraft[]>([]);
 const [fields,setFields]=useState<Partial<Fields>>({});
 const [message,setMessage]=useState(''),[error,setError]=useState('');
 const [importing,setImporting]=useState(false);
 const live=useRef(true);
 const allowed=()=>live.current&&!locked&&sameFiles(course,versions);
 const editing=!!Object.keys(fields).length,dirty=draft!==initial||editing;
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[]);
 useEffect(()=>{onDirty(dirty)},[dirty,onDirty]);
 useEffect(()=>{
  if(!dirty)return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
  window.addEventListener('beforeunload',warn);
  return()=>window.removeEventListener('beforeunload',warn);
 },[dirty]);
 const a=index.chapters[pair.from-1],b=index.chapters[pair.to-1];
 const first=reviewPoint(course,draft,a),second=reviewPoint(course,draft,b);
 const point=draft.model.entities.find(p=>p.id===first?.id),target=draft.model.entities.find(p=>p.id===second?.id);
 const merged=!!point&&target===point;
 const required=!!point&&!!target&&draft.model.relations.some(r=>r.source===point.id&&r.target===target.id&&r.relation==='先修');
 const declined=isReviewDeclined(course,draft,index,pair);
 const check=useMemo(()=>reviewCoursePair(index,pair),[index,pair]);
 // A name entered by the teacher can reuse a graph entity. A suggested
 // title must never silently count as consent to bind that entity.
 const occupied=useMemo(()=>new Set(draft.model.entities.map(e=>canonical(e.name))),[draft]);
 const entry=(s:string)=>s.length<=100&&!occupied.has(canonical(s))?s:'';
 const form:Fields={name:point?.name??entry(pair.term),other:target&&!merged?target.name:entry(pair.other),
  aliases:first?.aliases.join('，')??'',description:point?.description??'',conditions:first?.conditions??'',
  counterexample:first?.counterexample??'',...fields};
 const discard=()=>!editing||window.confirm('放弃尚未应用的知识点编辑？');
 function select(next:SemanticPair,source:Group='manual',pos=0){
  if(!discard())return;
  setFields({});setPair(next);setGroup(source);setPosition(pos);setError('');setMessage('');
 }
 function choose(source:Group,pos=0){
  select(source==='manual'?manual(index,a.id,b.id,pair.kind):lists[source][pos],source,pos);
 }
 async function load(file:File){
  if(importing||!discard())return;
  setError('');setMessage('');setImporting(true);
  try{
   if(file.size>65536)throw Error('候选文件不能超过 64 KiB。');
   const pairs=readReviewCandidates(await file.text(),index);
   if(!allowed())throw Error(changed);
   setFile(pairs);setFields({});setPair(pairs[0]);setPosition(0);setGroup('file');
  }catch(e){if(live.current)setError(fail(e))}
  finally{if(live.current)setImporting(false)}
 }
 function apply(action:Action){
  if((action==='reject'||action==='undoReject')&&!discard())return;
  try{
   if(!allowed())throw Error(changed);
   if(action!=='reject'&&action!=='undoReject'&&action!=='edit'&&(
    !first&&!(action==='merge'&&second)&&!form.name.trim()&&occupied.has(canonical(pair.term))||
    action!=='merge'&&(!second||merged)&&!form.other.trim()&&occupied.has(canonical(pair.other))))
    throw Error('知识点重名，请明确填写规范名。');
   // Applying a relation must not overwrite an existing definition or aliases
   // with values from a blank form. Only send edits the teacher actually made.
   const next=applyReview(course,draft,index,{from:a.id,to:b.id,kind:pair.kind,action,...fields,
    name:first||action==='merge'&&second?fields.name:form.name,
    other:form.other,aliases:fields.aliases?.split(/[,，、\n]/u).map(x=>x.trim()).filter(Boolean)});
   setHistory([...history.slice(-19),draft]);setDraft(next);setFields({});setError('');
   setMessage(translate('已加入草稿，保存后生效。'));
  }catch(e){setError(fail(e))}
 }
 function undo(){
  if(!history.length||!discard())return;
  setDraft(history[history.length-1]);setHistory(history.slice(0,-1));setFields({});
  setMessage(translate('已撤销上一步。'));setError('');
 }
 function save(){
  try{
   if(!allowed())throw Error(changed);
   commit(draft);
  }catch(e){setError(fail(e))}
 }
 function side(c:Chapter,left:boolean){
  const evidence=left?pair.left:pair.right;
  return <div className="str-source">
   <label>{left?'甲章':'乙章'}
    <select value={c.id} onChange={e=>{
     const id=Number(e.target.value);
     select(manual(index,left?id:a.id,left?b.id:id,pair.kind));
    }}>
     {index.chapters.map(row=><option key={row.id} value={row.id} disabled={row===(left?b:a)}>
      {row.id} · {row.section} · {row.material}
     </option>)}
    </select>
   </label>
   <small>{c.material} · {c.section}</small>
   <blockquote>{evidence}</blockquote>
  </div>;
 }
 function field(key:keyof Fields,label:string,long=false){
  const attrs={'aria-label':translate(label),value:form[key],onChange:(e:{target:{value:string}})=>setFields({...fields,[key]:e.target.value})};
  return <label>{translate(label)}
   {long?<textarea {...attrs} maxLength={500} rows={2}/>:<input {...attrs} maxLength={key==='aliases'?2020:100}
    disabled={key==='other'&&!!target&&!merged}/>}
  </label>;
 }
 const options=lists[group],parts=index.chapters.at(-1)!.part;
 return <section className="str-panel" aria-label="复核教材关系">
  <div className="str-scroll str-desk" inert={importing||locked}>
   <div className="str-tools">
    <h3>复核教材关系</h3>
    <div className="str-row">
     <small>{versions.length} 份教材 · {index.chapters.length} 章</small>
     {reset&&<button type="button" onClick={()=>{if(!dirty||window.confirm('放弃尚未保存的图谱修改？'))reset()}}>重选教材</button>}
    </div>
    <label>候选来源
     <select value={group} onChange={e=>choose(e.target.value as Group)}>
      {(Object.keys(categories) as Group[]).map(key=>
       <option key={key} value={key} disabled={key!=='manual'&&!lists[key].length}>
        {translate(categories[key])}{key!=='manual'?' · '+lists[key].length:''}
       </option>)}
     </select>
    </label>
    {options.length>0&&<div className="str-row">
     <button type="button" disabled={!position} onClick={()=>choose(group,position-1)}>上一条</button>
     <span aria-live="polite">{position+1} / {options.length}</span>
     <button type="button" disabled={position+1===options.length} onClick={()=>choose(group,position+1)}>下一条</button>
    </div>}
    <label>导入候选文件
     <input type="file" accept=".json,application/json" disabled={importing} onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';if(file)void load(file);
     }}/>
    </label>
    <small>仅载入关系建议，两侧原文取自当前教材。</small>
    <details>
     <summary>本机向量检索</summary>
     {parts>1&&<label>选择分册<select value={part} onChange={e=>{
      if(group==='vector'&&!discard())return;
      if(group==='vector'){setFields({});setGroup('manual');setPair(manual(index,a.id,b.id))}
      setVector([]);setPart(Number(e.target.value));
     }}>
      {Array.from({length:parts},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}
     </select></label>}
     <StudioVectorPanel index={index} part={part} allowed={allowed} complete={setVector}/>
     {!!vector.length&&<button type="button" onClick={()=>choose('vector')}>查看向量候选</button>}
    </details>
    <small>{remote?'先修方向为甲章到乙章。完成标注后请提交提案，由另一位教师审核。':'先修方向为甲章到乙章。操作先进入草稿，保存后更新课程图谱。'}</small>
   </div>
   <div className="str-main">
    <div className="str-row">
     <strong>{translate(names[pair.kind])} · {declined?'已拒绝':merged?'已合并':required?'已设先修':'待核实'}</strong>
     <button type="button" onClick={()=>select({...manual(index,b.id,a.id,pair.kind),
      term:pair.other,other:pair.term,left:pair.right,right:pair.left})}><ArrowLeftRight size={15}/>切换方向</button>
    </div>
    {group==='manual'&&<label>核对关系<select value={pair.kind}
     onChange={e=>select({...pair,kind:e.target.value as SemanticPair['kind']})}>
     {Object.entries(names).map(([key,name])=><option key={key} value={key}>{translate(name)}</option>)}
    </select></label>}
    {pair.reason&&<small>{translate(pair.reason)}</small>}
    <div className="str-two">{side(a,true)}{side(b,false)}</div>
    <div className="str-check" data-status={check.status} aria-live="polite">
     <b>独立证据检查 · {translate(verdict[check.status])}</b>
     <span>{translate(check.reason)}</span>
    </div>
    <div className="str-two">
     {field('name','甲章规范名')}{field('other','乙章规范名')}
    </div>
    <small>以下内容用于甲章知识点。切换方向可编辑乙章。</small>
    <div className="str-two">
     {field('description','定义',true)}{field('aliases','别名（逗号分隔）')}
     {field('conditions','适用条件',true)}{field('counterexample','反例',true)}
    </div>
    <div className="str-actions">
     <button type="button" disabled={merged||required} onClick={()=>apply('require')}>确认先修</button>
     <button type="button" disabled={merged} onClick={()=>apply('merge')}>合并同义</button>
     <button type="button" onClick={()=>apply('split')}>拆分知识点</button>
     <button type="button" onClick={()=>apply(declined?'undoReject':'reject')}>{declined?'撤销拒绝':'拒绝建议'}</button>
     {first&&<button type="button" disabled={!editing||fields.other!==undefined} onClick={()=>apply('edit')}>应用知识点编辑</button>}
     {editing&&<button type="button" onClick={()=>{setFields({});setError('')}}>取消编辑</button>}
    </div>
   </div>
  </div>
  <div className="str-footer">
   <button type="button" onClick={onBack}><ArrowLeft size={15}/>{remote?'返回提案':'返回图谱'}</button>
   {error?<small role="alert">{error}</small>:<small role="status">
    {editing?'请先应用编辑或选择复核操作。':message}
   </small>}
   <div className="str-actions">
    <button type="button" disabled={locked||!history.length} onClick={undo}><Undo2 size={15}/>撤销上一步</button>
    <button type="button" className="primary" disabled={locked||draft===initial||editing||importing} onClick={save}><Check size={15}/>{remote?'完成标注':'保存复核'}</button>
   </div>
  </div>
 </section>;
}
