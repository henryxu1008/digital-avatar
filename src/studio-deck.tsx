import {Fragment,useLayoutEffect,useMemo,useState,type KeyboardEvent,type ReactNode} from 'react';
import {ChevronLeft,ChevronRight,Maximize,Minimize} from 'lucide-react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {deckFont,deckPages,type DeckItem,type DeckPage} from './studio-deck-layout';
import {slideCitations,type SlideCitation} from './studio-outline';
import type {StudioOutput} from './studio-tasks';
import './studio-deck.css';

function Plot({item}:{item:Extract<DeckItem,{kind:'chart'}>}){
 const {x,y,w,h,color,labels,values,unit}=item;
 const max=Math.max(...values)||1;
 const gap=Math.min(86,(h-24)/values.length);
 const labelWidth=Math.max(...labels.map(label=>[...label].length))*18+12;
 const amountWidth=Math.max(...values.map(n=>String(n).length))*12+unit.length*20+22;
 const barWidth=w-labelWidth-amountWidth-32;
 return <g className="studio-deck-chart">
  <rect x={x} y={y} width={w} height={h} fill="#fff"/>
  {labels.map((s,i)=>{
   const cy=y+h/2+(i-(values.length-1)/2)*gap;
   const width=barWidth*values[i]/max;
   return <g key={i}>
    <text x={x+labelWidth} y={cy+7} textAnchor="end" fontSize={18} fill="#334155">{s}</text>
    <rect x={x+labelWidth+14} y={cy-gap*.26} width={width} height={gap*.52} fill={'#'+color}/>
    <text x={x+labelWidth+width+26} y={cy+7} fontSize={18} fontWeight={700} fill="#24324B">{values[i]}{unit}</text>
   </g>;
  })}
 </g>
}
function Element({item}:{item:DeckItem}){
 const {x,y,w,h}=item,color='#'+item.color;
 switch(item.kind){
  case 'rect':return <rect x={x} y={y} width={w} height={h} fill={color}/>;
  case 'line':return <line x1={x} x2={x+w} y1={y} y2={y+h} stroke={color} strokeWidth={item.stroke}/>;
  case 'chart':return <Plot item={item}/>;
  case 'text':{
   const center=item.align==='center',right=item.align==='right';
   const left=center?x+w/2:right?x+w:x;
   return <text textAnchor={center?'middle':right?'end':'start'} fill={color} fontSize={item.size}
    fontWeight={item.bold?700:400}>
    {item.text.split('\n').map((s,i)=><tspan key={i} x={left} y={y+item.lineHeight*(i+.5)+item.size*.35}>{s}</tspan>)}
   </text>
  }
 }
}
export function DeckGraphic({page}:{page:DeckPage}){
 const branch=page.items.filter(item=>item.branch);
 return <svg className="studio-deck-page" role="img" aria-label={page.heading} data-layout={page.layout}
  viewBox="0 0 1280 720" fontFamily={deckFont} style={{backgroundColor:'#'+page.background}}>
  {page.items.map((item,i)=>!item.branch&&<Element key={i} item={item}/>)}
  {!!branch.length&&<g className="studio-deck-branch">{branch.map((item,i)=><Element key={i} item={item}/>)}</g>}
 </svg>
}

type Props={output:StudioOutput;source:(citation:SlideCitation)=>ReactNode;jumpTo?:{index:number};sourcePrefix?:string};
export default function StudioDeck({output,source,jumpTo,sourcePrefix}:Props){
 const result=useMemo(()=>{
  try{return {pages:deckPages(output,sourcePrefix)}}catch(error){
   return {error:error instanceof Error?error.message:'课件排版失败'};
  }
 },[output,sourcePrefix]);
 const [index,setIndex]=useState(0),[full,setFull]=useState(false);
 useLayoutEffect(()=>{
  if(!jumpTo)return;
  const page=result.pages?.findIndex(p=>p.cardIndex===jumpTo.index)??-1;
  if(page>=0)setIndex(page);
 },[jumpTo,result]);
 const dialog=useDialogKeyboard(full,()=>setFull(false));
 const citations=(i:number)=>slideCitations(output,i).map((c,j)=><Fragment key={j}>{source(c)}</Fragment>);
 if(!result.pages)return <div className="studio-deck-plain">
  <p role="status">{result.error}</p>
  {output.cards.map((c,i)=><div key={i}><h3>{c.heading}</h3><p>{c.text}</p>{citations(i)}</div>)}
 </div>;
 const pages=result.pages,count=pages.length,position=Math.min(index,count-1);
 const page=pages[position];
 const go=(to:number)=>setIndex(Math.max(0,Math.min(to,count-1)));
 function navigate(e:KeyboardEvent<HTMLDivElement>){
  if(e.target instanceof HTMLSelectElement||e.altKey||e.metaKey||e.ctrlKey)return;
  switch(e.key){
   case 'ArrowLeft':case 'PageUp':go(position-1);break;
   case 'ArrowRight':case 'PageDown':go(position+1);break;
   case 'Home':go(0);break;
   case 'End':go(count-1);break;
   default:return;
  }
  e.preventDefault();
 }
 return <div ref={dialog} className={'studio-deck'+(full?' is-showing':'')} role={full?'dialog':'region'}
  aria-label={full?'课件放映':'课件预览'} aria-modal={full||undefined} onKeyDown={navigate}>
  <div className="studio-deck-frame" tabIndex={0}>
   <DeckGraphic page={page}/>
  </div>
  <div className="studio-deck-toolbar">
   <select value={position} aria-label="跳转到课件页" onChange={e=>go(Number(e.target.value))}>
    {pages.map((p,i)=><option key={i} value={i}>{String(i+1).padStart(2,'0')} · {p.heading}{p.part?' ('+(p.part+1)+')':''}</option>)}
   </select>
   <button type="button" disabled={!position} onClick={()=>go(position-1)} aria-label="上一页"><ChevronLeft size={18}/></button>
   <output aria-live="polite">{position+1} / {count}</output>
   <button type="button" disabled={position===count-1} onClick={()=>go(position+1)} aria-label="下一页"><ChevronRight size={18}/></button>
   <button className="studio-deck-expand" data-dialog-initial-focus type="button"
    aria-label={full?'退出放映':'全屏放映'} onClick={()=>setFull(!full)}>
    {full?<Minimize size={16}/>:<Maximize size={16}/>}<span>{full?'退出放映':'全屏放映'}</span>
   </button>
  </div>
  <div className="studio-deck-reading">
   <strong>{page.heading}</strong>
   {page.items.filter(item=>item.body)
    .map((item,i)=>item.kind==='text'&&<p key={i}>{item.text.split('\n').join('')}</p>)}
  </div>
  {!full&&citations(page.cardIndex)}
 </div>
}
