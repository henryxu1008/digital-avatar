import {memoryModel} from './provider-catalog';
import {useState} from 'react';
import type {Model,Store} from './identity';
import {configuredModel} from './model-connection';
import {validMediaBilling} from './media-billing';
import {calculatePricing,defaultPricingCalculator} from './pricing-calculator';
import {modelReferences} from './model-deletion';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function CatalogBatch({models,store,apply}:{models:Model[];store:Store;apply:(changes:Model[],label:string)=>void}){
 const [action,setAction]=useState(''),[ids,setIds]=useState<number[]>([]);
 const [multiplier,rate]=useState('1.5'),[points,convert]=useState('100');
 function close(){setAction('');setIds([])}
 const dialog=useDialogKeyboard(!!action,close);
 const pricing=action==='批量计费';
 const rows=action?models.map(m=>{
  if(pricing){
   if(m.connection?.kind==='local-compatible'||m.connection?.kind==='ollama')return {m,reason:'本地成本请单独核算'};
   const costs=m.providerCosts;
   if(!configuredModel(m)||!costs)return {m,reason:'缺少文本接口或成本'};
   const draft={...defaultPricingCalculator(),...m.pricingCalculator,currency:'CNY' as const,externalInput:String(costs.input),externalOutput:String(costs.output),pointsPerYuan:points,multiplier};
   const result=Number(points)>0&&Number(multiplier)>0?calculatePricing(draft,false):undefined;
   if(!result)return {m,reason:'请检查成本、倍率和兑换比例'};
   return {m,next:{...m,pricingCalculator:draft,pointRates:result.rates},reason:'输入 '+result.rates.inputRate+' · 输出 '+result.rates.outputRate};
  }
  const enabled=action==='批量启用';
  if(m.enabled===enabled)return {m,reason:enabled?'已启用':'已停用'};
  if(enabled&&!configuredModel(m)&&!memoryModel(m)&&!validMediaBilling(m,m.mediaBilling))return {m,reason:'请先确认能力和接口'};
  const refs=modelReferences(store,m.id);
  return {m,next:{...m,enabled},reason:refs.length?'影响 '+refs.length+' 项引用':'可操作'};
 }):[];
 const eligible=rows.filter(r=>r.next);
 const changes=eligible.flatMap(r=>r.next&&ids.includes(r.m.id)?[r.next]:[]);
 return <div className="batch-actions">
  {['批量启用','批量停用','批量计费'].map(label=><button key={label} onClick={()=>setAction(label)}>{label}</button>)}
  {action&&<div className="overlay" onClick={close}><div ref={dialog} role="dialog" aria-modal="true" aria-label={action} className="modal vendor-modal" onClick={e=>e.stopPropagation()}>
   <div className="modal-head"><h2>{action}</h2><button onClick={close} aria-label="关闭">×</button></div>
   {pricing&&<><div className="training-form-grid">
    <label className="field">成本倍率<input type="number" min="0" step="any" value={multiplier} onChange={e=>rate(e.target.value)}/></label>
    <label className="field">每元兑换积分<input type="number" min="0" step="any" value={points} onChange={e=>convert(e.target.value)}/></label>
   </div><p>根据已登记的人民币成本计算新费率（积分 / 千 Token），确认后覆盖所选模型费率，影响后续计费。</p></>}
   {action==='批量停用'&&<p>停用后引用这些模型的服务可能中断或切换到备用模型。</p>}
   <button onClick={()=>setIds(changes.length===eligible.length?[]:eligible.map(r=>r.m.id))} disabled={!eligible.length}>{changes.length&&changes.length===eligible.length?'取消全选':'全选可操作模型'}</button>
   <div className="vendor-choices">{rows.map(({m,next,reason})=><label key={m.id}><input type="checkbox" disabled={!next} checked={!!next&&ids.includes(m.id)} onChange={e=>setIds(e.target.checked?[...ids,m.id]:ids.filter(i=>i!==m.id))}/>{m.name}<small>{reason}</small></label>)}</div>
   <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!changes.length} onClick={()=>{apply(changes,action);close()}}>确认{action}（{changes.length}）</button></div>
  </div></div>}
 </div>
}
