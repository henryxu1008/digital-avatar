import {useEffect,useRef,useState} from 'react';
import type {PricingCalculator} from './pricing-calculator';
import {defaultPricingCalculator} from './pricing-calculator';
import {calculateMarkupRates,markupMultiplier,markupPercent,markupIssue,positivePricingNumber} from './model-markup-pricing';

export function markupDraft(value:PricingCalculator|undefined,costs:{input:string;output:string}):PricingCalculator{
 return {...defaultPricingCalculator(),currency:'CNY',
  externalInput:costs.input,externalOutput:costs.output,...value};
}
export function markupCosts(d:PricingCalculator,local:boolean,localCosts:{input:string;output:string}){
 const parse=positivePricingNumber;
 const fx=local||d.currency==='CNY'?1:parse(d.exchange);
 return {input:parse(local?localCosts.input:d.externalInput)*fx,output:parse(local?localCosts.output:d.externalOutput)*fx};
}
export function ModelMarkupEditor({local,draft,basis,basisLoading,basisError,onRefresh,localCosts,onLocalCosts,onChange,pendingCurrency,setPendingCurrency}:{
 pendingCurrency:'CNY'|'USD'|null;setPendingCurrency:(v:'CNY'|'USD'|null)=>void;
 local:boolean;draft:PricingCalculator;basis?:number;basisLoading:boolean;basisError:string;onRefresh:()=>void;
 localCosts:{input:string;output:string};onLocalCosts:(v:{input:string;output:string})=>void;onChange:(v:PricingCalculator)=>void;
}){
 const [percent,setPercent]=useState(()=>markupPercent(draft.multiplier));const emitted=useRef(draft.multiplier);
 useEffect(()=>{if(emitted.current!==draft.multiplier){emitted.current=draft.multiplier;setPercent(markupPercent(draft.multiplier))}},[draft.multiplier]);
 const input=local?localCosts.input:draft.externalInput,output=local?localCosts.output:draft.externalOutput;
 const issue=markupIssue(input,output,!local&&draft.currency==='USD'?draft.exchange:undefined,percent,basis);
 const costs=markupCosts(draft,local,localCosts);
 const rates=calculateMarkupRates(costs,basis,percent);
 const update=(key:keyof PricingCalculator,value:string)=>onChange({...draft,[key]:value,pointsPerYuan:basis===undefined?'':String(basis)});
 return <div className="model-markup-editor">
  <div className="model-config-guide"><strong>成本加溢价</strong><p>填写输入和输出成本与溢价比例，系统自动换算积分费率。溢价按成本计算。</p></div>
  <div className="training-form-grid">
   {!local&&<label className="field">报价币种<select value={pendingCurrency||draft.currency} onChange={e=>{const next=e.target.value as 'CNY'|'USD';if(next===draft.currency)setPendingCurrency(null);else if(input||output)setPendingCurrency(next);else update('currency',next)}}><option value="CNY">人民币 CNY</option><option value="USD">美元 USD</option></select></label>}
   {pendingCurrency&&<div className="markup-currency-confirm" role="alert">切换币种将清空输入和输出报价。<button type="button" onClick={()=>{onChange({...draft,currency:pendingCurrency,externalInput:'',externalOutput:'',exchange:''});setPendingCurrency(null)}}>切换并清空</button><button type="button" onClick={()=>setPendingCurrency(null)}>取消切换</button></div>}
   {!local&&draft.currency==='USD'&&<label className="field">汇率（元 / 美元）<input data-markup-field="exchange" inputMode="decimal" value={draft.exchange} placeholder="例如 7.2" onChange={e=>update('exchange',e.target.value)}/></label>}
   {(['input','output'] as const).map((key,i)=><label className="field" key={key}>{i?'输出':'输入'}成本（{local||draft.currency==='CNY'?'元':'美元'} / 百万 Token）
    <input data-markup-field={key} inputMode="decimal" value={local?localCosts[key]:i?draft.externalOutput:draft.externalInput} placeholder="填写实际成本" onChange={e=>local?onLocalCosts({...localCosts,[key]:e.target.value}):update(i?'externalOutput':'externalInput',e.target.value)}/></label>)}
   <label className="field">溢价比例（%）<input data-markup-field="percent" inputMode="decimal" value={percent} placeholder="例如 20" onChange={e=>{const v=e.target.value;setPercent(v);const multiplier=markupMultiplier(v);emitted.current=multiplier;update('multiplier',multiplier)}}/><small>20% 表示成本的 1.2 倍，毛利率约 16.67%。</small></label>
   <div className="field"><span>平台积分兑换基准</span><strong>{basis===undefined?(basisLoading?'读取中…':'暂不可用'):'1 元 = '+basis.toLocaleString('zh-CN')+' 积分'}</strong><small>取自管理端「支付与充值」的自定义兑换比例。比例变更后，重新保存模型或批量计费可更新费率。</small></div>
  </div>
  {basisError&&<p role="alert">{basisError} <button type="button" onClick={onRefresh}>重新读取</button></p>}
  {rates?<div className="model-markup-result" role="status"><strong>自动计算的积分费率</strong><div>输入 {rates.inputRate} · 输出 {rates.outputRate} 积分 / 1000 Token</div>
   <small>人民币成本 × {basis} × {draft.multiplier} ÷ 1000。保存模型后生效。</small></div>:
   <p className="muted" role="status">{(input||output)&&issue?issue.message:"填写有效成本、溢价和汇率后显示费率。未定价模型无法用于按模型费率计费。"}{local&&'本地成本可在积分计算器中估算并应用。'}</p>}
 </div>;
}
