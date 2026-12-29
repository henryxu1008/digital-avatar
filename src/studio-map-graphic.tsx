import type {FocusEvent,KeyboardEvent} from 'react';
import {branchCurve} from './studio-map-layout.ts';
import type {MapDirection,MapTopic} from './studio-map-layout.ts';

const palette=[
 {ink:'#5546BE',tint:'#F1EEFF',line:'#A298ED'},
 {ink:'#107768',tint:'#E8F8F4',line:'#65BEB0'},
 {ink:'#A45018',tint:'#FFF3E7',line:'#E8A874'},
 {ink:'#2869AB',tint:'#EBF4FF',line:'#87B5E3'},
 {ink:'#AB4273',tint:'#FDEEF4',line:'#E89DBB'}
];
export const branchColor=(n:MapTopic)=>palette[n.branch%palette.length];
export const mapFont='"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",Arial,sans-serif';

type Interaction={
 selected:number;closed:ReadonlySet<number>;
 choose:(index:number)=>void;focus:(index:number)=>void;toggle:(index:number)=>void;
 keyboard:(e:KeyboardEvent<SVGGElement>,node:MapTopic)=>void;
};

// Rendering and export share the same vector primitives. Without interaction
// there are no event targets, focus decorations or collapsed branch controls.
export function MapGraphic({nodes,direction,interaction}:{
 nodes:MapTopic[];direction:MapDirection;interaction?:Interaction
}){
 const byIndex=new Map(nodes.map(n=>[n.index,n]));
 const vertical=direction==='TB';
 return <>
  {nodes.map(n=>{
   const parent=n.parent===null?undefined:byIndex.get(n.parent);
   if(!parent)return null;
   const color=branchColor(n),active=interaction?.selected===n.index;
   return <path key={'line'+n.id} d={branchCurve(parent,n,vertical)} fill="none" stroke={active?color.ink:color.line}
    strokeWidth={active?3:2.5} strokeLinecap="round" pointerEvents="none"/>;
  })}
  {nodes.map(n=>{
   const selected=interaction?.selected===n.index,open=!interaction?.closed.has(n.index);
   const {ink,tint,line}=branchColor(n);
   const x=-n.width/2,y=-n.height/2;
   const left=direction==='center'&&!n.root&&n.branch%2===1;
   const interactive=interaction?{
    role:'button',tabIndex:0,'aria-label':n.heading,'aria-pressed':selected,
    'aria-expanded':n.children.length?open:undefined,
    onClick:()=>interaction.choose(n.index),
    onKeyDown:(e:KeyboardEvent<SVGGElement>)=>interaction.keyboard(e,n),
    onFocus:(e:FocusEvent<SVGGElement>)=>{
     const target=e.currentTarget;
     if(!target.matches(':focus-visible'))return;
     const box=target.getBoundingClientRect(),frame=target.ownerSVGElement!.getBoundingClientRect();
     if(box.left<frame.left||box.right>frame.right||box.top<frame.top||box.bottom>frame.bottom)interaction.focus(n.index);
    }
   }:undefined;
   return <g key={n.id} transform={'translate('+n.x+' '+n.y+')'} {...interactive}
    className={interaction?'studio-map-topic':undefined}>
    <title>{n.heading}</title>
    {interaction&&<rect className="studio-map-ring" x={x-5} y={y-5} width={n.width+10} height={n.height+10}
     rx="19" fill="none" stroke={ink} strokeWidth="2.5" opacity={selected ? .48 : 0}/>}
    <rect x={x} y={y+3} rx="14" width={n.width} height={n.height} fill={ink} opacity=".08"/>
    <rect x={x} y={y} rx="14" width={n.width} height={n.height}
     fill={n.root?'#5546BE':n.depth===1?tint:'#FFFFFF'} stroke={selected||n.root?ink:line} strokeWidth={selected?2:1.4}/>
    {!n.root&&<rect x={x+10} y="-8" rx="2" width="4" height="16" fill={ink}/>}
    <text fontFamily={mapFont} fontSize={n.root?17:15} fontWeight={n.depth>1?500:650}
     textAnchor="middle" fill={n.root?'#FFFFFF':n.depth>1?'#25334E':ink} pointerEvents="none">
     {n.lines.map((line,i)=><tspan key={i} x={n.root?0:4} y={(i-(n.lines.length-1)/2)*22+5}>{line}</tspan>)}
    </text>
    {interaction&&n.children.length>0&&<g className="studio-map-fold" data-fold="" aria-hidden="true"
      transform={'translate('+(vertical?0:(left?x:-x))+' '+(vertical?-y:0)+')'}
      onClick={e=>{e.stopPropagation();interaction.toggle(n.index)}}>
     <circle r="15" fill="transparent"/>
     <circle r="10" stroke={ink} strokeWidth="1.4" fill={open?'white':ink}/>
     <line x1="-4" x2="4" stroke={open?ink:'white'} strokeWidth="1.8" strokeLinecap="round"/>
     {!open&&<line y1="-4" y2="4" stroke="white" strokeWidth="1.8" strokeLinecap="round"/>}
    </g>}
   </g>;
  })}
 </>;
}
