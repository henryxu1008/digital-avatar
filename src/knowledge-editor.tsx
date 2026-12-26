import {useEffect,useMemo,useState} from 'react';
import {ArrowRight,BookPlus,Lightbulb,Pencil,Plus,Trash2} from 'lucide-react';
import {formatMessage,translate} from './i18n';
import {randomId} from './random-id';
import {sameQuizBinding,validateKnowledgeModel} from '../shared/knowledge-model';
import type {KnowledgeEntity,KnowledgeModel,KnowledgeRelation} from '../shared/knowledge-model';
import type {KnowledgeScope} from './knowledge-model';
import {graphNeighborhood,type KnowledgeGraph} from './knowledge-graph-data';
import {entityNodeId,modelGraph} from './knowledge-paths';
import {GraphCanvas} from './knowledge-graph-canvas';

type Form={kind:'point';value:KnowledgeEntity}|{kind:'relation';value:KnowledgeRelation};
type Props={
 original:KnowledgeModel;graph:KnowledgeGraph;scope:KnowledgeScope['scope'];compact:boolean;
 onDirty:(dirty:boolean)=>void;onFinish:(model?:KnowledgeModel)=>void;
 initialDraft?:KnowledgeModel;onDraft?:(model:KnowledgeModel)=>void;disabled?:boolean;
};

export function RelationKey(){
 return <><span className="kg-pre">先修</span><span className="kg-dep">依赖</span></>;
}

function replace<T extends {id:string}>(rows:T[],item:T){
 return rows.some(r=>r.id===item.id)?rows.map(r=>r.id===item.id?item:r):[...rows,item];
}

type Binding=Pick<KnowledgeEntity,'quiz'|'keyword'>;
type Source=Binding&{label:string;parent?:string};
function sameSource(a:Binding,b:Binding){
 return a.keyword?a.keyword===b.keyword:sameQuizBinding(a.quiz,b.quiz);
}
function availableSources(graph:KnowledgeGraph,entities:KnowledgeEntity[],editingId?:string){
 const others=entities.filter(e=>e.id!==editingId);
 const usedQuestions=new Set(others.flatMap(e=>e.quiz?.questionIds||[]));
 const usedKeywords=new Set(others.map(e=>e.keyword?.toLowerCase()));
 const labels=new Map(graph.nodes.map(n=>[n.id,n.label]));
 const parents=new Map(graph.edges.filter(e=>e.relation==='考查').map(e=>[e.target,labels.get(e.source)]));
 const sources:Source[]=[];
 for(const {id,entityId,kind,label,questionIds} of graph.nodes){
  if(entityId)continue;
  if(kind==='关键词'&&!usedKeywords.has(label.toLowerCase()))sources.push({label,keyword:label});
  if(questionIds?.length&&!questionIds.some(q=>usedQuestions.has(q))){
   sources.push({label,parent:parents.get(id),quiz:{point:label,questionIds}});
  }
 }
 return sources;
}

export function KnowledgeEditor({original,graph,scope,compact,onDirty,onFinish,initialDraft,onDraft,disabled}:Props){
 const [draft,setDraft]=useState(initialDraft??original),[form,setForm]=useState<Form>();
 const [selected,setSelected]=useState(''),[links,setLinks]=useState(false),[error,setError]=useState('');
 const {entities,relations}=draft;
 const dirty=draft!==original||!!form;
 // Remote editors checkpoint each confirmed change; an open form is still transient.
 useEffect(()=>onDirty(onDraft?!!form:dirty),[dirty,form,onDirty,onDraft]);
 const preview=useMemo(()=>modelGraph(draft),[draft]);
 const view=useMemo(()=>preview.nodes.length?graphNeighborhood(preview,
  preview.nodes.some(n=>n.id===selected)?selected:preview.nodes[0].id,compact?5:16):preview,[preview,selected,compact]);
 const names=new Map(entities.map(e=>[e.id,e.name]));
 const editingId=form?.kind==='point'?form.value.id:undefined;
 const candidates=useMemo(()=>availableSources(graph,entities,editingId),[graph,entities,editingId]);
 function edit(value?:Form){setForm(value);setError('')}
 function report(e:unknown){
  setError(e instanceof Error&&!(e instanceof DOMException)?e.message:'保存失败，请检查浏览器存储空间。');
 }
 function apply(next:KnowledgeModel,id?:string){
  try{
   validateKnowledgeModel(next);
   onDraft?.(next);
   setDraft(next);setSelected(id?entityNodeId(id):'');edit();
  }catch(e){report(e)}
 }
 function confirmForm(){
  if(!form)return;
  if(form.kind==='point'){
   const item={...form.value,name:form.value.name.trim(),description:form.value.description.trim()};
   apply({...draft,entities:replace(entities,item)},item.id);
  }else{
   apply({...draft,relations:replace(relations,form.value)},form.value.target);
  }
 }
 function newPoint(source?:Source){
  const value:KnowledgeEntity={id:randomId(),name:source?.label||'',description:'',quiz:source?.quiz,keyword:source?.keyword};
  edit({kind:'point',value});
 }
 function removePoint(entity:KnowledgeEntity){
  const keep=relations.filter(r=>r.source!==entity.id&&r.target!==entity.id);
  if(window.confirm(formatMessage('graphDeletePoint',{name:entity.name,count:relations.length-keep.length}))){
   apply({...draft,entities:entities.filter(e=>e.id!==entity.id),relations:keep});
  }
 }
 function removeRelation(edge:KnowledgeRelation){
  if(window.confirm(formatMessage('graphDeleteRelation',{from:names.get(edge.source)!,to:names.get(edge.target)!}))){
   apply({...draft,relations:relations.filter(r=>r.id!==edge.id)});
  }
 }
 function addRelation(){
  const source=entities.find(e=>entityNodeId(e.id)===selected)?.id??entities[0].id;
  edit({kind:'relation',value:{id:randomId(),source,target:entities.find(e=>e.id!==source)!.id,relation:'先修'}});
 }
 function changeTab(tab:boolean){setLinks(tab);setError('')}
 return <>
  <div className="kg-bar kg-editor-bar">
   <div className="kg-switch">
    <button type="button" disabled={!!form} aria-pressed={!links} onClick={()=>changeTab(false)}>知识点管理</button>
    <button type="button" disabled={!!form} aria-pressed={links} onClick={()=>changeTab(true)}>关系管理</button>
   </div>
   <div className="kg-actions">
    <button type="button" onClick={()=>onFinish()}>退出编辑</button>
    <button type="button" className="primary" disabled={disabled||!!form||!dirty} onClick={()=>{try{onFinish(draft)}catch(e){report(e)}}}>保存图谱</button>
   </div>
  </div>
  <div className="kg-body kg-editing" inert={disabled}>
   <div className="kg-scene">
    <div className="kg-legend"><RelationKey/>
     <small>{formatMessage('graphStats',{nodes:entities.length,links:relations.length})}</small>
     {view!==preview&&<small>{formatMessage('graphPartial',{count:view.nodes.length,total:preview.nodes.length})}</small>}
    </div>
    {entities.length?<GraphCanvas paths compact={compact} graph={view} active={selected} onSelect={setSelected}/>:
     <div className="kg-start"><Lightbulb size={34}/><strong>先添加知识点</strong><span>至少两个知识点可以建立关系。</span></div>}
    <p className="kg-hint">箭头从基础知识点指向后续知识点。</p>
   </div>
   <div className="kg-inspector kg-editor" role="region" aria-label="管理图谱">
    <div className="kg-scroll" key={form?.kind??String(links)}>
     {form?<form className="kg-fields" onSubmit={e=>{e.preventDefault();confirmForm()}}>
      {form.kind==='point'?<PointFields entity={form.value} existing={entities.find(e=>e.id===editingId)} candidates={candidates}
       onChange={value=>edit({kind:'point',value})}/>:
       <RelationFields edge={form.value} exists={relations.some(e=>e.id===form.value.id)} entities={entities}
        onChange={value=>edit({kind:'relation',value})}/>}
      <div className="kg-actions">
       <button type="button" onClick={()=>edit()}>取消</button>
       <button type="submit" className="primary">确定</button>
      </div>
     </form>:links?<>
      <div className="kg-list-title"><h3>知识点关系</h3>
       <button disabled={entities.length<2} type="button" onClick={addRelation}><Plus size={15}/>新增关系</button>
      </div>
      <p>先修表示学习顺序，依赖表示后续知识需要用到前者。</p>
      {!relations.length&&<p>{entities.length<2?'请先在知识点管理中添加至少两个知识点。':'还没有关系。选择基础知识点和后续知识点即可连接。'}</p>}
      {relations.map(edge=>{
       const from=names.get(edge.source)!,to=names.get(edge.target)!;
       return <div className="kg-entry" key={edge.id}>
        <span><small className={edge.relation==='先修'?'kg-pre':'kg-dep'}>{translate(edge.relation)}</small>
         {from} <ArrowRight aria-hidden="true" size={15}/> {to}</span>
        <button type="button" aria-label={formatMessage('graphEditLink',{from,to})} onClick={()=>edit({kind:'relation',value:edge})}><Pencil size={15}/></button>
        <button type="button" aria-label={formatMessage('graphRemoveLink',{from,to})} onClick={()=>removeRelation(edge)}><Trash2 size={15}/></button>
       </div>;
      })}
     </>:<>
      <div className="kg-list-title"><h3>知识点</h3><button type="button" onClick={()=>newPoint()}><Plus size={15}/>新增知识点</button></div>
      <p>{scope==='course'?'保存后，本教学班的师生可以查看。':scope==='management'?'图谱沿用官方知识库的公开范围。':'只有你可以管理和查看此图谱。'}</p>
      {entities.map(entity=><div className="kg-entry" key={entity.id}>
       <button type="button" className="kg-entry-name" aria-pressed={entityNodeId(entity.id)===selected}
        onClick={()=>setSelected(entityNodeId(entity.id))}>{entity.name}</button>
       <button type="button" aria-label={formatMessage('graphEditPoint',{name:entity.name})} onClick={()=>edit({kind:'point',value:entity})}><Pencil size={15}/></button>
       <button type="button" aria-label={formatMessage('graphRemovePoint',{name:entity.name})} onClick={()=>removePoint(entity)}><Trash2 size={15}/></button>
      </div>)}
      {!!candidates.length&&<>
       <h4>{scope==='course'?'从题库添加':'从关键词添加'}</h4>
       <p>添加后可独立改名、编写说明和设置关系。来源变化时保留知识点。</p>
       {candidates.map(node=>{
        return <div className="kg-entry" key={node.keyword??node.quiz!.questionIds[0]}>
         <span>{node.label}{node.parent&&<small>{node.parent}</small>}</span>
         <button type="button" aria-label={formatMessage('graphAdopt',{name:node.label})} onClick={()=>newPoint(node)}><BookPlus size={15}/>添加</button>
        </div>;
       })}
      </>}
     </>}
    </div>
    {error&&<p role="alert" className="kg-error">{translate(error)}</p>}
   </div>
  </div>
 </>;
}

function PointFields({entity,existing,candidates,onChange}:{
 entity:KnowledgeEntity;existing?:KnowledgeEntity;candidates:Source[];onChange:(e:KnowledgeEntity)=>void
}){
 // Keep the previous binding selectable even if its source has been reclassified.
 const options=[...candidates];
 const previous=existing?.quiz?.point??existing?.keyword;
 if(existing&&previous&&!options.some(o=>sameSource(o,existing))){
  options.unshift({label:previous,quiz:existing.quiz,keyword:existing.keyword});
 }
 const selected=options.findIndex(o=>sameSource(o,entity));
 return <>
  <h3>{existing?'编辑知识点':'新增知识点'}</h3>
  <label>知识点名称<input autoFocus aria-label="知识点名称" maxLength={100} value={entity.name}
   onChange={e=>onChange({...entity,name:e.target.value})}/></label>
  <label>知识点说明<textarea aria-label="知识点说明" maxLength={500} rows={4} value={entity.description}
   onChange={e=>onChange({...entity,description:e.target.value})}/></label>
  {existing&&!!options.length?<label>关联来源<select aria-label="关联来源" value={selected} onChange={e=>{
   const source=options[Number(e.target.value)];
   onChange({...entity,quiz:source?.quiz,keyword:source?.keyword});
  }}>
   <option value="-1">不关联来源</option>
   {options.map(({label,parent},i)=><option key={i} value={i}>{parent?label+' · '+parent:label}</option>)}
  </select></label>:<>
   {entity.quiz&&<p>{formatMessage('graphBankSource',{name:entity.quiz.point})}</p>}
   {entity.keyword&&<p>{formatMessage('graphTermSource',{name:entity.keyword})}</p>}
  </>}
 </>;
}

function RelationFields({edge,exists,entities,onChange}:{
 edge:KnowledgeRelation;exists:boolean;entities:KnowledgeEntity[];onChange:(e:KnowledgeRelation)=>void
}){
 const options=entities.map(e=><option value={e.id} key={e.id}>{e.name}</option>);
 return <>
  <h3>{exists?'编辑关系':'新增关系'}</h3>
  <label>基础知识点<select aria-label="基础知识点" value={edge.source}
   onChange={e=>onChange({...edge,source:e.target.value})}>{options}</select></label>
  <label>关系类型<select aria-label="关系类型" value={edge.relation}
   onChange={e=>onChange({...edge,relation:e.target.value as KnowledgeRelation['relation']})}>
   <option value="先修">先修</option><option value="依赖">依赖</option>
  </select></label>
  <label>后续知识点<select aria-label="后续知识点" value={edge.target}
   onChange={e=>onChange({...edge,target:e.target.value})}>{options}</select></label>
  <p>{formatMessage(edge.relation==='先修'?'graphPreExample':'graphDepExample',{
   from:entities.find(e=>e.id===edge.source)!.name,to:entities.find(e=>e.id===edge.target)!.name
  })}</p>
 </>;
}
