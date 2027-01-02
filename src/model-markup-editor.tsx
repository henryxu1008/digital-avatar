import {useEffect,useRef,useState} from 'react';
import {tokenUsageUnits} from '../shared/token-points.mjs';
import type {PricingCalculator} from './pricing-calculator';
import {defaultPricingCalculator,estimateLocalCosts,localCostIssue} from './pricing-calculator';
import {calculateMarkupRates,markupMultiplier,markupPercent,markupIssue,positivePricingNumber} from './model-markup-pricing';

export function markupDraft(value:PricingCalculator|undefined,costs:{input:string;output:string}):PricingCalculator{
 return {...defaultPricingCalculator(),currency:'CNY',
  externalInput:costs.input,externalOutput:costs.output,...value};
}
export function markupCosts(d:PricingCalculator,local:boolean,localCosts:{input:string;output:string}){
 if(local&&d.localCostSource==='estimate')return estimateLocalCosts(d)?.costs||{input:NaN,output:NaN};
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
 const estimateMode=local&&draft.localCostSource==='estimate';
 const estimate=estimateMode?estimateLocalCosts(draft):undefined;
 const input=estimateMode?String(estimate?.costs.input||''):local?localCosts.input:draft.externalInput,output=estimateMode?String(estimate?.costs.output||''):local?localCosts.output:draft.externalOutput;
 const issue=markupIssue(input,output,!local&&draft.currency==='USD'?draft.exchange:undefined,percent,basis);
 const costs=markupCosts(draft,local,localCosts);
 const rates=calculateMarkupRates(costs,basis,percent);
 const update=(key:keyof PricingCalculator,value:string)=>onChange({...draft,[key]:value,pointsPerYuan:basis===undefined?'':String(basis)});
 const estimateFields:[keyof PricingCalculator,string,string][]=[
  ['purchase','设备购置总价（元）','整套推理设备购置成本'],
  ['residual','预计残值（元）','使用期结束后的可回收价值'],
  ['months','折旧月数','设备预计使用月数'],
  ['powerKw','平均功率（kW）','含空闲时段的整机平均功率'],
  ['electricity','电价（元 / kWh）','实际电力单价'],
  ['hours','每月运行小时','最多 744 小时'],
  ['maintenance','每月运维成本（元）','网络、运维等分摊费用'],
  ['utilization','有效利用率（%）','运行时间中处理任务的比例'],
  ['inputTps','输入吞吐（Token / 秒）','按实际负载压测'],
  ['outputTps','输出吞吐（Token / 秒）','按同一负载压测'],
  ['inputShare','输入成本分摊（%）','剩余成本分配给输出']
 ];
 const estimateIssue=estimateMode?localCostIssue(draft):undefined;
 const estimateError=estimateMode&&!estimate?estimateIssue?.message||'成本超出可计算范围，请检查数据。':'';
 function selectSource(source:'quote'|'estimate'){
  if(source===(draft.localCostSource||'quote'))return;
  onChange({...draft,localCostSource:source,localQuoteInput:localCosts.input,localQuoteOutput:localCosts.output});
 }
 function updateLocalQuote(key:'input'|'output',value:string){
  const next={...localCosts,[key]:value};onLocalCosts(next);
  onChange({...draft,localQuoteInput:next.input,localQuoteOutput:next.output});
 }
 return <div className="model-markup-editor">
  <div className="model-config-guide"><strong>{local?'内部模型计费':'外部模型计费'}</strong><p>{local?'选择内部报价或运行成本估算，系统自动换算积分费率。':'填写供应商报价和溢价比例，系统自动换算积分费率。'}</p></div>
  {local&&<div className="local-cost-source" role="group" aria-label="内部成本来源">
   {(['quote','estimate'] as const).map(source=><button key={source} type="button" aria-pressed={(draft.localCostSource||'quote')===source} onClick={()=>selectSource(source)}>
    <strong>{source==='quote'?'已有内部报价':'运行成本估算'}</strong><small>{source==='quote'?'填写校内统一单价':'按设备与实测吞吐估算'}</small></button>)}
  </div>}
  {estimateMode&&<div className="local-cost-estimate">
   <h4>设备与运行成本</h4><p>按月计算折旧、电费及运维成本。</p>
   <div className="training-form-grid">{estimateFields.slice(0,8).map(([key,label,hint])=><label className="field" key={key}>{label}<input data-local-cost={key} inputMode="decimal" value={draft[key]||''} onChange={e=>update(key,e.target.value)}/><small>{hint}</small></label>)}</div>
   <h4>吞吐与成本分摊</h4><p>填写同一负载下的实测吞吐，按分摊比例估算每百万 Token 成本。分摊比例由管理员按实际负载确定。</p>
   <div className="training-form-grid">{estimateFields.slice(8).map(([key,label,hint])=><label className="field" key={key}>{label}<input data-local-cost={key} inputMode="decimal" value={draft[key]||''} onChange={e=>update(key,e.target.value)}/><small>{hint}</small></label>)}</div>
   {estimate?<div className="local-cost-summary" role="status">预计月成本 {estimate.monthlyCost.toFixed(2)} 元 · 输入 {estimate.costs.input.toFixed(4)} / 输出 {estimate.costs.output.toFixed(4)} 元 / 百万 Token</div>:<p className="muted" role="status">{estimateError}</p>}
  </div>}
  <div className="training-form-grid">
   {!local&&<label className="field">报价币种<select value={pendingCurrency||draft.currency} onChange={e=>{const next=e.target.value as 'CNY'|'USD';if(next===draft.currency)setPendingCurrency(null);else if(input||output)setPendingCurrency(next);else update('currency',next)}}><option value="CNY">人民币 CNY</option><option value="USD">美元 USD</option></select></label>}
   {pendingCurrency&&<div className="markup-currency-confirm" role="alert">切换币种将清空输入和输出报价。<button type="button" onClick={()=>{onChange({...draft,currency:pendingCurrency,externalInput:'',externalOutput:'',exchange:''});setPendingCurrency(null)}}>切换并清空</button><button type="button" onClick={()=>setPendingCurrency(null)}>取消切换</button></div>}
   {!local&&draft.currency==='USD'&&<label className="field">汇率（元 / 美元）<input data-markup-field="exchange" inputMode="decimal" value={draft.exchange} placeholder="例如 7.2" onChange={e=>update('exchange',e.target.value)}/></label>}
   {!estimateMode&&(['input','output'] as const).map((key,i)=><label className="field" key={key}>{i?'输出':'输入'}成本（{local||draft.currency==='CNY'?'元':'美元'} / 百万 Token）
    <input data-markup-field={key} inputMode="decimal" value={local?localCosts[key]:i?draft.externalOutput:draft.externalInput} placeholder="填写实际成本" onChange={e=>local?updateLocalQuote(key,e.target.value):update(i?'externalOutput':'externalInput',e.target.value)}/></label>)}
   <label className="field">溢价比例（%）<input data-markup-field="percent" inputMode="decimal" value={percent} placeholder="例如 20" onChange={e=>{const v=e.target.value;setPercent(v);const multiplier=markupMultiplier(v);emitted.current=multiplier;update('multiplier',multiplier)}}/><small>20% 表示成本的 1.2 倍，毛利率约 16.67%。</small></label>
   <div className="field"><span>平台积分兑换基准</span><strong>{basis===undefined?(basisLoading?'读取中…':'暂不可用'):'1 元 = '+basis.toLocaleString('zh-CN')+' 积分'}</strong><small>取自管理端「支付与充值」的自定义兑换比例。比例变更后，重新保存模型或批量计费可更新费率。</small></div>
  </div>
  {basisError&&<p role="alert">{basisError} <button type="button" onClick={onRefresh}>重新读取</button></p>}
  {rates?<div className="model-markup-result" role="status"><strong>自动计算的积分费率</strong><div>输入 {rates.inputRate} · 输出 {rates.outputRate} 积分 / 1000 Token</div>
   <small>人民币成本 × {basis} × {draft.multiplier} ÷ 1000。保存模型后生效。</small>
   <small>计费参考 · 输入 1000、输出 500 Token，预计扣 {tokenUsageUnits(rates,1000,500)/10000} 积分。</small></div>:
   <p className="muted" role="status">{(input||output)&&issue?issue.message:"填写有效成本、溢价和汇率后显示费率。未定价模型无法用于按模型费率计费。"}{local&&'请填写本地部署的实际估算成本。'}</p>}
 </div>;
}
