import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Graph,layout as dagreLayout} from '@dagrejs/dagre';
import type {EdgeLabel,GraphLabel,NodeLabel} from '@dagrejs/dagre';
import {forceCollide,forceLink,forceManyBody,forceSimulation,forceX,forceY} from 'd3-force';
import {select} from 'd3-selection';
import {drag} from 'd3-drag';
import {zoom,zoomIdentity,zoomTransform} from 'd3-zoom';
import {BookOpen,Database,FileText,GraduationCap,Hash,Layers,Lightbulb,Maximize,Minus,Plus} from 'lucide-react';
import {translate} from './i18n';
import type {KnowledgeGraph} from './knowledge-graph-data';
import './knowledge-path-canvas.css';

export const nodeIcons={课程:GraduationCap,知识库:Database,教材:BookOpen,章节:Layers,资料:FileText,知识点:Lightbulb,关键词:Hash};
type Point={id:string;x:number;y:number;fx?:number;fy?:number};

// D3 mutates simulation inputs. Keep its positions and resolved links separate
// from the source graph so dragging cannot alter the underlying relationships.
function layout(graph:KnowledgeGraph,compact:boolean){
 const points:Point[]=graph.nodes.map(({id})=>({id,x:NaN,y:NaN}));
 if(!points.length)return new Map<string,Point>();
 const links=graph.edges.map(({source,target})=>({source,target,length:compact?120:source===points[0].id?200:138}));
 points[0].fx=points[0].fy=0;
 const simulation=forceSimulation(points)
  .force('link',forceLink<Point,typeof links[number]>(links).id(p=>p.id)
   .distance(e=>e.length).strength(0.7))
  .force('charge',forceManyBody().strength(compact?-480:-1300))
  .force('x',forceX().strength(compact?0.18:0.045))
  .force('y',forceY().strength(0.14))
  .force('collision',forceCollide(compact?65:76).iterations(3));
 simulation.stop().tick(220);
 return new Map(points.map(p=>[p.id,p]));
}

// Dagre routes around the cards and reserves space for each translated label.
// Source and target are always the foundation and the topic that builds on it.
function pathLayout(graph:KnowledgeGraph,compact:boolean){
 const card=compact?{width:146,height:54}:{width:188,height:62};
 const g=new Graph<GraphLabel,NodeLabel,EdgeLabel>().setGraph({
  rankdir:compact?'TB':'LR',ranksep:compact?36:60,nodesep:compact?22:34,edgesep:20,
  marginx:16,marginy:16
 });
 // Keep application IDs out of Dagre's internal node and edge namespace.
 const keys=new Map(graph.nodes.map(({id},i)=>[id,String(i)]));
 for(const key of keys.values())g.setNode(key,{...card});
 const edges=graph.edges.map(edge=>({v:keys.get(edge.source)!,w:keys.get(edge.target)!}));
 graph.edges.forEach(({relation},i)=>{
  const width=Math.max(44,translate(relation).length*7+18);
  g.setEdge(edges[i],{width,height:22,labelpos:'c'});
 });
 dagreLayout(g);
 const points=new Map<string,Point>();
 for(const [id,key] of keys){
  const {x,y}=g.node(key);
  points.set(id,{id,x:x!,y:y!});
 }
 return {card,points,width:g.graph().width!,height:g.graph().height!,
  routes:edges.map(edge=>g.edge(edge))};
}

// A topic has a circular ring and a caption below it. A line approaching
// from below must also clear the caption's lower or side edge.
function arrowPosition(from:Point,to:Point){
 const dx=from.x-to.x,dy=from.y-to.y;
 const distance=Math.hypot(dx,dy)||1;
 const caption=dy>0?Math.min(66/dy,76/Math.abs(dx)):0;
 const offset=Math.min(distance*.62,caption*dy>26?caption*distance:30);
 return {x:to.x+dx*offset/distance,y:to.y+dy*offset/distance};
}

function shortLabel(text:string,compact:boolean){
 const chars=Array.from(text.trim());
 const size=(char:string)=>char.charCodeAt(0)>255?2:1;
 const total=chars.reduce((sum,c)=>sum+size(c),0);
 const max=compact?13:19;
 if(total<=max)return [text];
 const prefix=text.match(/^(【[^】]+】|第\S+章\s)/u)?.[0];
 const split=prefix?Math.min(max,Array.from(prefix).reduce((sum,c)=>sum+size(c),0)):Math.min(max,Math.ceil(total/2));
 const lines=['',''];
 let row=0;
 let width=0;
 for(const char of chars){
  if(!row&&width+size(char)>split){row=1;width=0}
  if(width+size(char)>max){lines[1]+='…';break}
  lines[row]+=char;width+=size(char);
 }
 return lines.map(line=>line.trim());
}

export function GraphCanvas({graph,active,onSelect,focus,compact,paths=false}:{
 graph:KnowledgeGraph;active:string;onSelect:(id:string)=>void;focus?:{id:string};compact:boolean;paths?:boolean
}){
 const svg=useRef<SVGSVGElement>(null),layer=useRef<SVGGElement>(null);
 const markerId=useId();
 const controls=useRef<{fit:()=>void;scale:(factor:number)=>void;center:(id:string)=>void}>(null);
 const path=useMemo(()=>paths&&graph.nodes.length?pathLayout(graph,compact):undefined,[graph,compact,paths]);
 const initial=useMemo(()=>path?.points??layout(graph,compact),[graph,compact,path]);
 const [points,setPoints]=useState(initial);
 const neighbors=new Set(graph.edges.flatMap(e=>e.source===active?[e.target]:e.target===active?[e.source]:[]));
 const overview=!initial.has(active)||graph.nodes.some(n=>n.id===active&&(n.kind==='课程'||n.kind==='知识库'));

 useLayoutEffect(()=>{
  const element=svg.current!,canvas=select(element),group=select(layer.current!);
  const behavior=zoom<SVGSVGElement,unknown>().scaleExtent([0.05,3])
   .on('zoom',event=>group.attr('transform',event.transform.toString()));
  canvas.call(behavior).on('dblclick.zoom',null);
  const positions=new Map([...initial].map(([id,p])=>[id,{...p}]));
  const nodes=group.selectAll<SVGGElement,Point>('.kg-node').data([...positions.values()]);
  setPoints(initial);
  const move=drag<SVGGElement,Point>().clickDistance(4).on('drag',(event,point)=>{
   point.x=event.x;point.y=event.y;
   setPoints(old=>new Map(old).set(point.id,{...point}));
  });
  if(!path)nodes.call(move);
  const fit=()=>{
   if(!positions.size)return;
   const x=[...positions.values()].map(p=>p.x),y=[...positions.values()].map(p=>p.y);
   const left=path?0:Math.min(...x)-84,right=path?.width??Math.max(...x)+84;
   const top=path?0:Math.min(...y)-58,bottom=path?.height??Math.max(...y)+86;
   const {clientWidth:w,clientHeight:h}=element;
   const height=path?Math.max(1,h-40):h;
   const k=Math.min(1.28,w/(right-left),height/(bottom-top));
   canvas.call(behavior.transform,zoomIdentity.translate(w/2,height/2).scale(k).translate(-(left+right)/2,-(top+bottom)/2));
  };
  controls.current={fit,scale:factor=>canvas.call(behavior.scaleBy,factor),center:id=>{
   const point=positions.get(id);
   if(!point)return;
   const k=Math.max(1,zoomTransform(element).k);
   canvas.call(behavior.transform,zoomIdentity.translate(element.clientWidth/2,element.clientHeight/2).scale(k).translate(-point.x,-point.y));
  }};
  fit();
  let width=element.clientWidth,height=element.clientHeight;
  const resize=new ResizeObserver(()=>{
   if(width===element.clientWidth&&height===element.clientHeight)return;
   width=element.clientWidth;height=element.clientHeight;fit();
  });
  resize.observe(element);
  return ()=>{resize.disconnect();canvas.on('.zoom',null);nodes.on('.drag',null)};
 },[initial,path]);
 useLayoutEffect(()=>{
  if(!focus)return;
  if(overview)controls.current?.fit();
  else controls.current?.center(focus.id);
 },[focus,overview,initial]);

 return <div className={'kg-canvas'+(path?' kg-path-view':'')}>
  <svg ref={svg} className="kg-map" aria-label="知识关系图" role="group">
   <defs>
    {['先修','依赖'].map(relation=><marker key={relation} id={markerId+relation} markerUnits="userSpaceOnUse"
      markerWidth="11" markerHeight="12" refX="13" refY="6" orient="auto">
     <path className="kg-arrow" data-arrow={relation} d="M0 0 11 6 0 12 2.5 6Z"/>
    </marker>)}
   </defs>
   <g ref={layer}>
    {graph.edges.map(({source,target,relation},i)=>{
     const from=points.get(source)??initial.get(source)!,to=points.get(target)??initial.get(target)!;
     const highlighted=!overview&&(source===active||target===active);
     if(relation==='先修'||relation==='依赖'){
      const route=path?.routes[i],end=arrowPosition(from,to);
      const d=route?'M'+route.points!.map(p=>p.x+','+p.y).join('L'):`M${from.x} ${from.y}L${end.x} ${end.y}`;
      return <g key={JSON.stringify([source,target])} data-relation={relation}
       className={'kg-directed'+(highlighted?' is-linked':overview?'':' is-dim')}>
       <path className="kg-directed-line" d={d} markerEnd={`url(#${markerId+relation})`}/>
       {route&&<g transform={`translate(${route.x} ${route.y})`}>
        <rect x={-route.width!/2} y="-11" width={route.width} height="22" rx="7"/>
        <text y="4" textAnchor="middle">{translate(relation)}</text>
       </g>}
      </g>;
     }
     return <line key={JSON.stringify([source,target])} className={'kg-line'+(highlighted?' is-linked':overview?'':' is-dim')}
      x1={from.x} y1={from.y} x2={to.x} y2={to.y} strokeDasharray={relation==='包含'?undefined:'5 4'}>
      <title>{translate(relation)}</title>
     </line>;
    })}
    {graph.nodes.map(node=>{
     const {x,y}=path?.points.get(node.id)??points.get(node.id)??initial.get(node.id)!,Icon=nodeIcons[node.kind],selected=node.id===active;
     const radius=node.kind==='知识库'||node.kind==='课程'?32:node.kind==='关键词'?18:23;
     const label=node.kind==='资料'?node.label.replace(/\.(pdf|pptx|xlsx|docx|txt)$/i,''):node.label;
     const lines=shortLabel(label||node.label,compact);
     return <g key={node.id} transform={`translate(${x} ${y})`} data-kind={node.kind}
       className={'kg-node'+(overview||selected||neighbors.has(node.id)?'':' is-dim')}
       role="button" aria-label={node.label} aria-pressed={selected} tabIndex={0}
      onFocus={e=>{
       if(!e.currentTarget.matches(':focus-visible'))return;
       const box=e.currentTarget.getBoundingClientRect(),frame=svg.current!.getBoundingClientRect();
       if(box.left<frame.left||box.right>frame.right||box.top<frame.top||box.bottom>frame.bottom)controls.current?.center(node.id);
      }}
       onClick={()=>onSelect(node.id)}
       onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(node.id)}}}>
      <title>{translate(node.kind)} · {node.label}</title>
      {path?<g transform={`translate(${-path.card.width/2} 0)`}>
       <rect className="kg-card-focus" x="-4" y={-path.card.height/2-4} width={path.card.width+8} height={path.card.height+8} rx="16"/>
       <rect className="kg-card" y={-path.card.height/2} {...path.card} rx="12"/>
       <circle className="kg-card-badge" cx="24" r="15"/>
       <Icon x="15" y="-9" size="18" aria-hidden="true"/>
       <foreignObject x="46" y={-path.card.height/2} width={path.card.width-54} height={path.card.height}>
        <div className="kg-card-title"><span>{node.label}</span></div>
       </foreignObject>
      </g>:<>
      <circle r={radius+6} className="kg-ring"/>
      <circle r={radius} className="kg-disc"/>
      <Icon x={-radius*.47} y={-radius*.47} size={radius*.94} aria-hidden="true"/>
      <text y={radius+18} textAnchor="middle">
       {lines.map((line,i)=><tspan key={i} x="0" dy={i?17:0}>{line}</tspan>)}
      </text>
      </>}
     </g>;
    })}
   </g>
  </svg>
  <div className="kg-tools">
   <button type="button" aria-label="放大图谱" title="放大图谱" onClick={()=>controls.current?.scale(1.3)}><Plus size={17}/></button>
   <button type="button" aria-label="缩小图谱" title="缩小图谱" onClick={()=>controls.current?.scale(1/1.3)}><Minus size={17}/></button>
   <button type="button" aria-label="适应画布" title="适应画布" onClick={()=>controls.current?.fit()}><Maximize size={16}/></button>
  </div>
 </div>;
}
