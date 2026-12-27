import {useMemo,useState,useSyncExternalStore,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUpRight,ChevronRight,Crosshair,Network,Search,X} from 'lucide-react';
import {formatMessage,translate} from './i18n';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {graphNeighborhood,type GraphNode,type KnowledgeGraph} from './knowledge-graph-data';
import {GraphCanvas,nodeIcons} from './knowledge-graph-canvas';
import {learningPaths,studyOrder} from './knowledge-paths';
import {RelationKey} from './knowledge-editor';
import './knowledge-graph.css';
import './knowledge-editor.css';

type Actions={onClose:()=>void;onSource?:(id:string)=>void;onQuiz?:(ids:string[])=>void};
export function useCompactGraph(){
 return useSyncExternalStore(subscribeWidth,()=>phone.matches);
}

export function GraphWorkspace({graph,paths,setPaths,compact,actions,banner,children,course,saved,title,remote,heading='知识图谱',...events}:Actions&{
 graph:KnowledgeGraph;paths:boolean;setPaths:(paths:boolean)=>void;compact:boolean;
 actions?:ReactNode;banner?:ReactNode;children?:ReactNode;course:boolean;saved?:boolean;title?:string;remote?:boolean;heading?:string
}){
 const close=events.onClose;
 const dialog=useDialogKeyboard(true,close);
 const pathGraph=useMemo(()=>learningPaths(graph),[graph]);
 const root=graph.nodes[0];
 const showPaths=paths&&!!pathGraph.nodes.length;
 const current=showPaths?pathGraph:graph;
 return createPortal(<div className={'overlay kg-overlay'+(remote?' kg-remote':'')} onClick={e=>{if(e.target===e.currentTarget)close()}}>
  <div className="kg-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label={translate(heading)}>
   <header className="kg-head">
    <span className="kg-mark"><Network size={21}/></span>
    <div><h2>{translate(heading)}</h2><p>{title??root?.label}</p></div>
    {!children&&saved&&<span role="status" className="kg-saved">图谱已保存</span>}
    {!children&&graph.edges.length>0&&<span className="kg-stats">{formatMessage('graphStats',{nodes:current.nodes.length,links:current.edges.length})}</span>}
    <button type="button" aria-label={translate('关闭'+heading)} onClick={close}><X size={20}/></button>
   </header>
   {banner}
   {children??<>
   {(actions||pathGraph.nodes.length>0)&&<div className="kg-bar">
    {pathGraph.nodes.length>0?<div className="kg-switch">
     <button type="button" aria-pressed={!showPaths} onClick={()=>setPaths(false)}>全部关系</button>
     <button type="button" aria-pressed={showPaths} onClick={()=>setPaths(true)}>先修与依赖</button>
    </div>:<small>{remote&&!course?'全部关系':'可添加知识点，设置先修和依赖关系。'}</small>}
    {actions}
   </div>}
   {graph.edges.length>0?<Explorer graph={graph} pathGraph={pathGraph} paths={showPaths} compact={compact} {...events}/>:
    <div className="kg-empty"><Network size={40}/><h3>暂无可展示的资料</h3>
     <p>{course?'课程添加资料或发布自测题后，知识点和资料会显示在这里。':'此处仅展示已启用且当前可访问的资料。'}</p>
    </div>}</>}
  </div>
 </div>,document.body);
}

const inverse={包含:'所属',考查:'考查来源',提及:'提及此词',先修:'先修知识',依赖:'依赖的知识'};
const phone=window.matchMedia('(max-width: 760px)');
function subscribeWidth(update:()=>void){
 phone.addEventListener('change',update);
 return ()=>phone.removeEventListener('change',update);
}

function Explorer({graph,pathGraph,paths,compact,onClose,onSource,onQuiz:quiz}:Actions&{
 graph:KnowledgeGraph;pathGraph:KnowledgeGraph;paths:boolean;compact:boolean
}){
 const root=graph.nodes[0];
 const [selected,setSelected]=useState(root.id),[query,setQuery]=useState('');
 const [focus,setFocus]=useState<{id:string}>();
 const current=paths?pathGraph:graph;
 const byId=useMemo(()=>new Map(current.nodes.map(n=>[n.id,n])),[current]);
 const active=byId.get(selected)??root;
 const view=useMemo(()=>graphNeighborhood(current,byId.has(active.id)?active.id:current.nodes[0].id,
  paths?(compact?5:16):(compact?6:28)),[current,active.id,compact,paths,byId]);
 const partial=view!==current;
 const order=useMemo(()=>paths||active.entityId?studyOrder(pathGraph,active.entityId?active.id:undefined):[],[paths,pathGraph,active]);
 const kinds=[...new Set(graph.nodes.map(n=>n.kind))];
 const needle=query.trim().toLowerCase();
 const results=needle?current.nodes.filter(n=>n.label.toLowerCase().includes(needle))
  .sort((a,b)=>Number(b.label.toLowerCase()===needle)-Number(a.label.toLowerCase()===needle)):[];
 const related=current.edges.flatMap(({source,target,relation})=>{
  if(source===active.id)return [{node:byId.get(target)!,caption:relation==='先修'?'后续知识':relation==='依赖'?'依赖此知识的节点':relation}];
  if(target===active.id)return [{node:byId.get(source)!,caption:inverse[relation]}];
  return [];
 });
 const choose=(id:string,locate=false)=>{
  setSelected(id);setQuery('');setFocus(locate||id===root.id?{id}:undefined);
 };
 const row=(node:GraphNode,caption:string)=>{
  const Icon=nodeIcons[node.kind];
  return <button key={node.id} type="button" className="kg-row" data-kind={node.kind} onClick={()=>choose(node.id,true)}>
   <Icon size={17} aria-hidden="true"/>
   <span><small>{translate(caption)}</small>{node.label}</span>
   <ChevronRight size={15} aria-hidden="true"/>
  </button>;
 };
 const ActiveIcon=nodeIcons[active.kind];
 return <div className="kg-body">
  <div className="kg-scene">
   <div className="kg-legend">
    {!paths&&kinds.map(kind=><span key={kind} data-kind={kind}><i/>{translate(kind)}</span>)}
    {(paths||pathGraph.edges.length>0)&&<RelationKey/>}
    {partial&&<small>{formatMessage('graphPartial',{count:view.nodes.length,total:current.nodes.length})}</small>}
   </div>
   <GraphCanvas graph={view} active={active.id} onSelect={choose} focus={focus} compact={compact} paths={paths}/>
   <p className="kg-hint">{paths||pathGraph.edges.length?'箭头从基础知识点指向后续知识点。':root.kind==='课程'
    ?'实线表示从属关系，虚线连接已发布自测题考查的知识点。'
    :'实线连接库内资料，虚线连接标题和正文节选中提及的关键词。'}</p>
  </div>
  <div className="kg-inspector" role="region" aria-label="节点详情">
   <div className="kg-search">
    <Search size={16} aria-hidden="true"/>
    <input type="search" value={query} aria-label="搜索图谱节点" placeholder="搜索图谱节点" onChange={e=>setQuery(e.target.value)}
     onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&results.length)choose(results[0].id,true)}}/>
   </div>
   {needle?<div className="kg-scroll" key="results">
    <h4 role="status">{formatMessage('graphResults',{count:results.length})}</h4>
    {results.map(n=>row(n,n.kind))}
    {!results.length&&<p>没有匹配的节点，请更换关键词。</p>}
   </div>:<div className="kg-scroll" key={active.id}>
    <div className="kg-category" data-kind={active.kind}><ActiveIcon size={16}/>{translate(active.kind)}
     {active.id!==root.id&&<button type="button" onClick={()=>choose(root.id)}><Crosshair size={14}/>返回中心</button>}
    </div>
    <h3>{active.label}</h3>
    {active.description&&<p>{active.description}</p>}
    {active.kind==='资料'&&onSource&&!active.sourceId&&<p>未上传原文</p>}
    {active.sourceId&&onSource&&<button className="primary kg-open" type="button" onClick={()=>onSource(active.sourceId!)}>
     {formatMessage('graphOpen',{})}<ArrowUpRight size={15}/>
    </button>}
    {active.questionIds&&<p>{formatMessage('graphQuiz',{count:active.questionIds.length})}</p>}
    {active.questionIds&&quiz&&<button className="primary kg-open" type="button" onClick={()=>quiz(active.questionIds!)}>针对性自测<ArrowUpRight size={15}/></button>}
    {(paths&&active===root||order.length>1)&&<>
     <h4>{active!==root?'学习路径':pathGraph.edges.length?'参考学习顺序':'全部知识点'}</h4>
     {active===root&&!pathGraph.edges.length&&<p>暂未设置先修或依赖关系。</p>}
     <ol className="kg-order">{order.map(node=><li key={node.id}>
      <button type="button" aria-current={node===active?'step':undefined} onClick={()=>choose(node.id,true)}>{node.label}</button>
     </li>)}</ol>
    </>}
    {!(paths&&active===root)&&<h4>{formatMessage('graphNeighbors',{count:related.length})}</h4>}
    {related.map(({node,caption})=>row(node,caption))}
   </div>}
  </div>
 </div>;
}
