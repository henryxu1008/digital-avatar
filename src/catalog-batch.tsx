import {memoryModel} from './provider-catalog';
import {useState} from 'react';
import type {Model,Store} from './identity';
import {configuredModel} from './model-connection';
import {validMediaBilling} from './media-billing';
import {defaultPricingCalculator} from './pricing-calculator';
import {calculateMarkupRates,markupMultiplier} from './model-markup-pricing';
import {modelReferences} from './model-deletion';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function CatalogBatch({models,store,apply,pointBasis}:{models:Model[];store:Store;pointBasis:number|undefined;apply:(changes:Model[],label:string)=>void}){
 const [action,setAction]=useState(''),[ids,setIds]=useState<number[]>([]);
 const [markup,setMarkup]=useState('50');
 function close(){setAction('');setIds([]);setMarkup('50')}
 const dialog=useDialogKeyboard(!!action,close);
 const pricing=action==='批量计费';
 const rows=action?models.map(m=>{
  if(pricing){
   if(m.connection?.kind==='local-compatible'||m.connection?.kind==='ollama')return {m,reason:'本地成本请单独核算'};
   const costs=m.providerCosts;
   if(!configuredModel(m)||!costs)return {m,reason:'缺少文本接口或成本'};
   const draft={...defaultPricingCalculator(),...m.pricingCalculator,currency:'CNY' as const,externalInput:String(costs.input),externalOutput:String(costs.output),pointsPerYuan:String(pointBasis??''),multiplier:markupMultiplier(markup)};
   const rates=calculateMarkupRates(costs,pointBasis,markup);
   if(!rates)return {m,reason:'请检查成本、溢价和平台兑换比例'};
   if(m.pricingMethod==='auto'&&m.pointRates?.inputRate===rates.inputRate&&m.pointRates?.outputRate===rates.outputRate&&m.pricingCalculator?.multiplier===draft.multiplier&&m.pricingCalculator?.pointsPerYuan===draft.pointsPerYuan)
    return {m,reason:'费率和溢价已一致'};
   const previous=m.pointRates?m.pointRates.inputRate+' / '+m.pointRates.outputRate:'未定价';
   return {m,next:{...m,pricingMethod:'auto' as const,pricingCalculator:draft,pointRates:rates},reason:previous+' → '+rates.inputRate+' / '+rates.outputRate};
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
    <label className="field">溢价比例（%）<input type="number" min="0" max="10000" step="any" value={markup} onChange={e=>{setMarkup(e.target.value);setIds([])}}/></label>
    <div className="field">平台兑换比例<strong>{pointBasis===undefined?'暂不可用':'1 元 = '+pointBasis+' 积分'}</strong></div>
   </div><p>根据已登记的人民币成本计算新费率。下方按输入 / 输出显示原费率与新费率，单位为积分 / 千 Token。修改溢价后需重新勾选。</p></>}
   {action==='批量停用'&&<p>停用后引用这些模型的服务可能中断或切换到备用模型。</p>}
   <button onClick={()=>setIds(changes.length===eligible.length?[]:eligible.map(r=>r.m.id))} disabled={!eligible.length}>{changes.length&&changes.length===eligible.length?'取消全选':'全选可操作模型'}</button>
   <p className="muted">已选 {changes.length} 个 · 可操作 {eligible.length} 个</p>
   <div className="vendor-choices">{rows.map(({m,next,reason})=><label key={m.id}><input type="checkbox" disabled={!next} checked={!!next&&ids.includes(m.id)} onChange={e=>setIds(e.target.checked?[...ids,m.id]:ids.filter(i=>i!==m.id))}/>{m.name}<small>{reason}</small></label>)}</div>
   <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!changes.length} onClick={()=>{apply(changes,action);close()}}>确认{action}（{changes.length}）</button></div>
  </div></div>}
 </div>
}
