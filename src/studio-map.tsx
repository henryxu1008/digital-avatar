import {Fragment,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import {slideCitationIndices} from './studio-outline';
import {select} from 'd3-selection';
import {drag,dragEnable} from 'd3-drag';
import {ArrowDownFromLine,ArrowRightFromLine,BookOpen,ChevronRight,ChevronsDownUp,ChevronsUpDown,Crosshair,Focus,Maximize,Minimize,Minus,Plus,RotateCcw,Waypoints} from 'lucide-react';
import {installGraphViewport} from './graph-viewport.ts';
import {arrangeTopics,mapAncestors,mapBounds,mapTopics,type MapDirection,type MapTopic} from './studio-map-layout.ts';
import {branchColor,MapGraphic} from './studio-map-graphic';
import {StudioMapDownloads} from './studio-map-downloads';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {StudioOutput} from './studio-tasks';
import './studio-map.css';

type Props={
 title:string;output:StudioOutput;source:(card:StudioOutput['cards'][number])=>ReactNode;
 evidenceAllowed:(name:string)=>boolean;allowed?:()=>boolean;notify:(message:string)=>void
 beforeDownload?:()=>Promise<boolean>
 jumpTo?:{index:number}
};
type Viewport=ReturnType<typeof installGraphViewport>;
const none=new Set<number>();

export function StudioMap({title,output,source,evidenceAllowed,allowed,notify,beforeDownload,jumpTo}:Props){
 const topics=useMemo(()=>mapTopics(output.cards),[output.cards]);
 const [direction,setDirection]=useState<MapDirection>('LR'),[closed,setClosed]=useState(none);
 const [selected,setSelected]=useState(0),[full,setFull]=useState(false),[scale,setScale]=useState(100);
 const [moved,setMoved]=useState<MapTopic[]|null>(null);
 const svg=useRef<SVGSVGElement>(null),layer=useRef<SVGGElement>(null),view=useRef<Viewport|null>(null);
 const pendingCenter=useRef<number|null>(null);
 const chooseInitialLayout=useRef(true);
 const dialog=useDialogKeyboard(full,()=>setFull(false));
 const initial=useMemo(()=>arrangeTopics(topics,direction,closed),[topics,direction,closed]);
 const all=useMemo(()=>closed.size?arrangeTopics(topics,direction,none):initial,[topics,direction,closed,initial]);
 const displayed=moved??initial;
 const active=topics[selected],card=output.cards[selected];
 const tree=topics[0]?.root;
 const trail=mapAncestors(topics,selected);

 useLayoutEffect(()=>{
  const element=svg.current!,group=layer.current!;
  // On narrow screens prefer the orientation that keeps more text readable.
  // Check once so zooming, folding or rotating cannot undo a manual choice.
  if(chooseInitialLayout.current&&element.clientWidth&&element.clientHeight){
   chooseInitialLayout.current=false;
   if(element.clientWidth<540&&tree){
    const fit=(nodes:MapTopic[])=>{
     const box=mapBounds(nodes);
     return Math.min(element.clientWidth/(box.right-box.left),element.clientHeight/(box.bottom-box.top));
    };
    if(fit(arrangeTopics(topics,'TB',none))>fit(initial)){
     setDirection('TB');
     return;
    }
   }
  }
  // The draggable copy is view-local. Neither a drag nor a collapse edits
  // the immutable output that is reused by the deck or exported.
  const points=initial.map(n=>({...n}));
  const viewport=installGraphViewport(element,group,{bounds:()=>mapBounds(points),
   onZoom:k=>setScale(Math.round(100*k)),minScale:.01,maxScale:4,maxFit:1.25});
  view.current=viewport;
  const subjects=select(group).selectAll<SVGGElement,MapTopic>('.studio-map-topic').data(points);
  let release:(()=>void)|undefined;
  const move=drag<SVGGElement,MapTopic>().clickDistance(4)
   .filter(e=>!e.button&&!e.ctrlKey&&!e.target.closest('[data-fold]'))
   .on('start',e=>{
    if(e.sourceEvent.type!=='mousedown')return;
    const win:Window=e.sourceEvent.view,events=select(win),end=events.on('mouseup.drag');
    release=()=>{
     if(end&&events.on('mouseup.drag')===end){
      events.on('mousemove.drag mouseup.drag',null);
      dragEnable(win);
     }
    };
   })
   .on('drag',(e,n)=>{
    n.x=e.x;n.y=e.y;
    setMoved(points.map(p=>({...p})));
   })
   .on('end',()=>{release=undefined});
  subjects.call(move);
  if(pendingCenter.current!==null){
   const node=points.find(n=>n.index===pendingCenter.current);
   if(node)viewport.center(node);
   pendingCenter.current=null;
  }
  return ()=>{release?.();subjects.on('.drag',null);viewport.destroy();view.current=null};
 },[initial,topics,tree]);

 function changeLayout(next:MapDirection){
  if(next===direction)return;
  setMoved(null);setDirection(next);
 }
 function fold(index:number){
  if(!topics[index].children.length)return;
  const next=new Set(closed);
  if(next.has(index))next.delete(index);else next.add(index);
  setMoved(null);setSelected(index);setClosed(next);
 }
 function foldAll(collapse:boolean){
  if(collapse)setSelected(0);
  setMoved(null);
  setClosed(collapse?new Set(topics.filter(t=>t.children.length).map(t=>t.index)):none);
 }
 function locate(index:number){
  if(!topics[index])return;
  setSelected(index);
  const node=displayed.find(n=>n.index===index);
  if(node){view.current?.center(node);return}
  const next=new Set(closed);
  for(const ancestor of mapAncestors(topics,index))next.delete(ancestor);
  pendingCenter.current=index;
  setMoved(null);setClosed(next);
 }
 useLayoutEffect(()=>{if(jumpTo)locate(jumpTo.index)},[jumpTo]);
 function keyboard(e:KeyboardEvent<SVGGElement>,node:MapTopic){
  if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(node.index);return}
  if(e.key==='+'||e.key==='-'){
   e.preventDefault();
   if(closed.has(node.index)===(e.key==='+'))fold(node.index);
   return;
  }
  const i=displayed.findIndex(t=>t.index===node.index);
  const target=e.key==='Home'?0:e.key==='End'?displayed.length-1:
   e.key==='ArrowRight'||e.key==='ArrowDown'?i+1:e.key==='ArrowLeft'||e.key==='ArrowUp'?i-1:null;
  if(target===null)return;
  e.preventDefault();
  if(displayed[target]){
   setSelected(displayed[target].index);
   layer.current?.querySelectorAll<SVGGElement>('.studio-map-topic')[target]?.focus({preventScroll:true});
  }
 }

 return <div ref={dialog} className={'studio-map-shell'+(full?' is-full':'')} role={full?'dialog':'group'}
  aria-label={full?'全屏思维导图':'交互式思维导图'} aria-modal={full||undefined}>
  <div className="studio-map-toolbar">
   <label className="studio-map-locate"><Crosshair size={16} aria-hidden="true"/>
    <select aria-label="定位节点" value={selected} onChange={e=>locate(Number(e.target.value))}>
     {topics.map(n=><option key={n.id} value={n.index}>{'　'.repeat(Math.min(5,n.depth))+n.heading}</option>)}
    </select>
   </label>
   <div className="studio-map-modes">
    <button type="button" onClick={()=>changeLayout(direction==='TB'?'LR':'TB')}
     aria-label={direction==='TB'?'切换横向布局':'切换纵向布局'} title={direction==='TB'?'切换横向布局':'切换纵向布局'}>
     {direction==='TB'?<ArrowRightFromLine size={16}/>:<ArrowDownFromLine size={16}/>}<span>{direction==='TB'?'横向':'纵向'}</span>
    </button>
    {tree&&<button type="button" aria-label="中心布局" title="中心布局" aria-pressed={direction==='center'}
     onClick={()=>changeLayout(direction==='center'?'LR':'center')}><Waypoints size={17}/><span>中心</span></button>}
   </div>
   {tree&&<div className="studio-map-modes">
    <button type="button" aria-label="展开全部" title="展开全部" disabled={!closed.size} onClick={()=>foldAll(false)}><ChevronsUpDown size={16}/><span>展开全部</span></button>
    <button type="button" aria-label="收起全部" title="收起全部" disabled={initial.length===1} onClick={()=>foldAll(true)}><ChevronsDownUp size={16}/><span>收起全部</span></button>
   </div>}
   <button type="button" className="studio-map-full" data-dialog-initial-focus aria-label={full?'退出全屏':'全屏查看'}
    title={full?'退出全屏':'全屏查看'} onClick={()=>setFull(!full)}>{full?<Minimize size={17}/>:<Maximize size={17}/>}</button>
  </div>
  <div className="studio-map-workspace">
   <div className="studio-map-frame">
    <svg ref={svg} className="studio-map" aria-label="思维导图画布" role="group">
     <g ref={layer} className="studio-map-layer">
      <MapGraphic nodes={displayed} direction={direction}
       interaction={{selected,closed,choose:setSelected,focus:locate,toggle:fold,keyboard}}/>
     </g>
    </svg>
    <div className="studio-map-controls">
     <button type="button" title="缩小" aria-label="缩小" onClick={()=>view.current?.scale(.8)}><Minus size={16}/></button>
     <output aria-label="画布缩放比例">{scale}%</output>
     <button type="button" title="放大" aria-label="放大" onClick={()=>view.current?.scale(1.25)}><Plus size={16}/></button>
     <button type="button" title="适应画布" aria-label="适应画布" onClick={()=>view.current?.fit()}><Focus size={17}/></button>
     {moved&&<button type="button" title="重置节点位置" aria-label="重置节点位置" onClick={()=>{setMoved(null);setClosed(new Set(closed))}}><RotateCcw size={16}/></button>}
    </div>
    <small className="studio-map-count">{displayed.length}/{topics.length} 个节点</small>
   </div>
   <div className="studio-map-detail" role="region" aria-label="节点详情" key={selected}>
    <div className="studio-map-kicker" style={{color:branchColor(active).ink}}>
     <i/>{active.root?'中心主题':tree?'分支主题':'独立主题'}
     <button type="button" title="居中显示当前节点" aria-label="居中显示当前节点" onClick={()=>locate(selected)}><Crosshair size={16}/></button>
    </div>
    {trail.length>0&&<div className="studio-map-trail">{trail.map(i=><button type="button" key={i} onClick={()=>locate(i)}>
     {topics[i].heading}<ChevronRight size={13} aria-hidden="true"/></button>)}</div>}
    <h3>{card.heading}</h3>
    <p>{card.text}</p>
    {!!active.children.length&&<button className="studio-map-branch-toggle" type="button" aria-expanded={!closed.has(selected)}
     onClick={()=>fold(selected)}>{closed.has(selected)?<Plus size={15}/>:<Minus size={15}/>}{closed.has(selected)?'展开分支':'收起分支'}</button>}
    {slideCitationIndices(output,selected).map(i=>{
     const ref=output.cards[i];
     return <Fragment key={i}>
      {typeof ref.evidence==='string'&&ref.evidence&&evidenceAllowed(ref.source)&&<>
       <h4><BookOpen size={14} aria-hidden="true"/>原文依据</h4><blockquote>{ref.evidence}</blockquote>
      </>}
      {source(ref)}
     </Fragment>;
    })}
   </div>
  </div>
  <div className="studio-map-footer">
   <small>{tree?'拖动画布平移，滚轮缩放。拖动节点可临时调整位置。':'历史导图未记录层级，按独立主题显示。'}</small>
   {allowed&&<StudioMapDownloads title={title} output={output} nodes={all} direction={direction} allowed={allowed} notify={notify} beforeDownload={beforeDownload}/>}
  </div>
 </div>
}
