import {translate} from './i18n';
import {useEffect,useState,type ReactNode} from 'react';
export const date=(value:number|string)=>new Date(value).toLocaleString('zh-CN',{hour12:false});
export const duration=(ms?:number)=>ms===undefined?'—':ms.toLocaleString()+' ms';
export const tag=(text:string)=><span className={'otag '+(/失败|异常|紧急|超时/.test(text)?'red':/处理中|生成中|待|未接入|未知|无样本|未检测|未授权/.test(text)?'off':'')}>{text}</span>;
export const bar=(t:ReactNode,b?:ReactNode)=><div className="obar"><h2>{t}</h2>{b}</div>;
export const info=(items:[string,ReactNode][])=> <div>{items.map(([k,v])=><div className="oline" key={k}><p>{k}</p><b>{v}</b></div>)}</div>;
export function Drawer({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close()};
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[close]);
 return <div className="omask" onClick={close}><div className="odrawer" role="dialog" aria-label={title} onClick={e=>e.stopPropagation()}>
  <div className="obar ohead"><h2>{title}</h2><button aria-label="关闭" onClick={close}>×</button></div>{children}
 </div></div>;
}
export function Grid({headers,rows,empty='暂无匹配记录',localizedHeaders=false}:{headers:string;localizedHeaders?:boolean;rows:ReactNode[][];empty?:string}){
 const [page,set]=useState(1),pages=Math.max(1,Math.ceil(rows.length/15)),current=Math.min(page,pages);
 return <><div className="owrap"><table><thead><tr>{headers.split(' ').map(h=><th key={h}>{localizedHeaders?translate(h):h}</th>)}</tr></thead>
 <tbody>{rows.slice((current-1)*15,current*15).map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table>
 {!rows.length&&<p className="oempty">{empty}</p>}</div>
 {pages>1&&<div className="oactions opager"><small>共 {rows.length} 条 · {current}/{pages}</small><button disabled={current===1} onClick={()=>set(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>set(current+1)}>下一页</button></div>}</>;
}
export function Chart({times,series,unit}:{times:number[];series:{name:string;data:(number|null)[]}[];unit:string}){
 const colors=['#6457da','#23b798','#579af2'];
 const max=unit==='%'?100:Math.max(4,...series.flatMap(s=>s.data.map(n=>n||0)));
 const x=(i:number)=>44+545*i/Math.max(1,times.length-1);
 const label=(n:number)=>new Date(n).toLocaleString('zh-CN',times.at(-1)!-times[0]>=86400000?{month:'numeric',day:'numeric',hour:'2-digit',hour12:false}:{hour:'2-digit',minute:'2-digit',hour12:false});
 return <div className="oplot">
 <div className="olegend oactions">{series.map((s,j)=><span key={s.name}><i style={{background:colors[j]}}/>{s.name}</span>)}<small>{unit}</small></div>
 <svg viewBox="0 0 625 185" role="img" aria-label={series.map(s=>s.name).join('、')+'趋势'}>
 {[0,1,2,3,4].map(i=><g key={i}><text x="0" y={149-i*33}>{Math.round(max*i/4)}</text><path d={'M44 '+(145-i*33)+'H590'} stroke="#e7e9f5" strokeDasharray="4 4"/></g>)}
 {series.map((s,j)=>{
  const y=(v:number)=>145-132*v/max;
  return <g key={s.name} fill={colors[j]}><path d={s.data.map((v,i)=>v===null?'':(s.data[i-1]==null?'M':'L')+x(i)+' '+y(v)).join(' ')} stroke={colors[j]} fill="none" strokeWidth="2.5"/>
   {s.data.map((v,i)=>v===null?null:<circle key={i} cx={x(i)} cy={y(v)} r="3"><title>{date(times[i])} · {s.name} {v}</title></circle>)}</g>
 })}
 {times.map((t,i)=>i%Math.ceil(times.length/5)===0&&<text key={i} x={x(i)} y="174" textAnchor="middle">{label(t)}</text>)}
 </svg></div>;
}
