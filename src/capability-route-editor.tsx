import {translate as tr, joinLabel} from './i18n';
import {useState} from 'react';
import type {Model} from './identity';
import {routedCapabilities,capabilityLabels,capabilityEligible} from './capability-routing';
import type {RoutedCapability,CapabilityRoutes} from './capability-routing';

function RouteGroup({task,ids,models,onChange}:{task:RoutedCapability;ids:number[];models:Model[];onChange:(ids:number[])=>void}){
 const [selected,setSelected]=useState('');
 const available=models.filter(m=>capabilityEligible(m,task)&&!ids.includes(m.id));
 function move(i:number,delta:number){const next=[...ids];[next[i],next[i+delta]]=[next[i+delta],next[i]];onChange(next)}
 return <section className="routing-capability-group"><h4>{tr(capabilityLabels[task])}</h4>
  {!ids.length&&<p className="muted">{task==='vision'?'沿用智能选模或对话配置':'未指定默认模型'}</p>}
  {ids.map((id,i)=><div className="smart-order-row" key={id}><span>{i===0?'默认':'候选 '+i} · {models.find(m=>m.id===id)?.name||'已失效模型'}</span><div className="actions">
   <button disabled={!i} aria-label={joinLabel(tr(capabilityLabels[task]),tr('上移'))+' '+(i+1)} onClick={()=>move(i,-1)}>上移</button>
   <button disabled={i===ids.length-1} aria-label={joinLabel(tr(capabilityLabels[task]),tr('下移'))+' '+(i+1)} onClick={()=>move(i,1)}>下移</button>
   <button aria-label={joinLabel(tr(capabilityLabels[task]),tr('移除'))+' '+(i+1)} onClick={()=>onChange(ids.filter(x=>x!==id))}>移除</button>
  </div></div>)}
  {ids.length<4&&!!available.length&&<div className="smart-add"><select aria-label={joinLabel(tr(capabilityLabels[task]),tr('路由模型'))} value={available.some(m=>String(m.id)===selected)?selected:''} onChange={e=>setSelected(e.target.value)}>
   <option value="">选择模型</option>{available.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
   <button disabled={!available.some(m=>String(m.id)===selected)} onClick={()=>{onChange([...ids,+selected]);setSelected('')}}>添加</button></div>}
  {!ids.length&&!available.length&&<small className="muted">暂无符合要求且已接入的模型，请先在模型目录配置。</small>}
 </section>;
}
export function CapabilityRouteEditor({value,models,onChange}:{value?:CapabilityRoutes;models:Model[];onChange:(v:CapabilityRoutes)=>void}){
 return <section className="routing-advanced"><h3>按能力分配模型</h3>
  <p className="muted">每项可设置一个默认模型和最多三个候选。图片理解用于含图片的对话，课程单独指定和智能选模优先。媒体生成按页面所选类型自动预选模型。</p>
  <div className="routing-capability-grid">{routedCapabilities.map(task=><RouteGroup key={task} task={task} ids={value?.[task]||[]} models={models} onChange={ids=>onChange({...value,[task]:ids})}/>)}</div>
  <p className="muted">候选按顺序用于跳过不可用配置。媒体请求提交后不会自动重试，以免重复生成和计费。语音识别、向量化和重排序尚无调用适配。</p>
 </section>;
}
