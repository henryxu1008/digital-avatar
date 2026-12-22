import {calculatePricing,defaultPricingCalculator,estimatePricingUsage,pricingIssue,matchesPricing,pricingSteps,usagePricingSteps} from './pricing-calculator';
import type {PricingCalculator,PricingCalculation,PricingStep} from './pricing-calculator';
import type {ProviderCosts,ModelPointRates} from './model-point-pricing';
import './pricing-calculator.css';

const hints:Record<Exclude<keyof PricingCalculator,'currency'>,string>={
 exchange:'1 美元折合多少人民币，按实际结算汇率填写。',
 externalInput:'供应商处理输入文本的报价。',externalOutput:'供应商生成输出文本的报价。',
 purchase:'整套推理设备的购置成本。',residual:'预计使用期结束后设备仍可回收的价值。',months:'将设备净成本分摊到多少个月。',
 powerKw:'整套设备运行期间的平均功率，包含空闲功耗。',electricity:'每千瓦时电量的人民币价格。',hours:'设备每月开机运行的小时数。',
 maintenance:'每月网络、运维等需分摊的费用。',utilization:'运行时间中有效处理任务的比例。',
 inputTps:'有效处理期间，整套设备每秒处理的输入 Token 数。',outputTps:'同一负载下，整套设备每秒生成的输出 Token 数。',
 inputShare:'月成本分给输入的比例，其余分给输出。',pointsPerYuan:'用于把人民币成本和收入换算为积分。',
 multiplier:'成本乘此倍率得到定价。1 倍为成本价，1.5 倍为成本的 150%。',
 sampleInput:'一次调用预计发送的 Token 数。',sampleOutput:'一次调用预计生成的 Token 数。'
};
function CalculationSteps({title,steps}:{title:string;steps:PricingStep[]}){
 return <details className="pricing-steps" open><summary>{title}</summary><ol>{steps.map(step=><li key={step.title}>
  <strong>{step.title}</strong><div className="pricing-formula">{step.formula}</div><small>{step.explanation}</small>
 </li>)}</ol></details>;
}

export function PricingCalculatorPanel({local,value,costs,rates,currentCosts,onChange,onApply,embedded=false,fixedPoints}:{embedded?:boolean;fixedPoints:number|undefined;local:boolean;value?:PricingCalculator;costs?:ProviderCosts;rates:ModelPointRates;currentCosts:{input:string;output:string};onChange:(v:PricingCalculator,previous:PricingCalculator)=>void;onApply:(v:PricingCalculation,draft:PricingCalculator)=>void}){
 const draft={...defaultPricingCalculator(),...(costs&&!local?{currency:'CNY' as const,externalInput:String(costs.input),externalOutput:String(costs.output)}:{}),...value,pointsPerYuan:fixedPoints===undefined?'':String(fixedPoints)},result=calculatePricing(draft,local);
 const issue=pricingIssue(draft,local),current=matchesPricing(result,rates,currentCosts);
 const validSample=/^\d+$/.test(draft.sampleInput.trim())&&/^\d+$/.test(draft.sampleOutput.trim());
 const sample=result&&validSample?estimatePricingUsage(draft,result,Number(draft.sampleInput),Number(draft.sampleOutput)):undefined;
 const update=(next:PricingCalculator)=>onChange(next,draft);
 function field(key:Exclude<keyof PricingCalculator,'currency'>,label:string,placeholder?:string){
  const hintId='pricing-hint-'+key;
  return <div className="pricing-field" key={key}><label className="field">{label}<input inputMode="decimal" aria-describedby={hintId} value={draft[key]} placeholder={placeholder||'填写实际数值'} onChange={e=>update({...draft,[key]:e.target.value})}/></label><small id={hintId}>{hints[key]}</small></div>;
 }
 const Container=embedded?'section':'details';
 return <Container className={"model-point-fields pricing-calculator "+(embedded?"embedded":"")}>{embedded?<h3>模型积分计算器</h3>:<summary>模型积分计算器</summary>}
  <p className="muted">{local?'按设备月成本和实测吞吐量估算本地 Token 成本。':'按供应商报价和汇率换算积分费率。'}计算结果仅供参考。点击应用计算结果后写入积分与成本，保存模型后生效。</p>
  <div className="model-config-guide"><strong>{local?"本地部署怎么填":"外部接口怎么填"}</strong><p>{local?"先填设备购置价、电费和运维费用，再填实际吞吐与利用率。吞吐可从压测或服务监控取得。系统会分摊月成本并换算成每百万 Token 成本。":"先从供应商报价表查输入和输出单价，选择报价币种并填写汇率。使用平台兑换比例和定价倍率，系统会计算建议费率。"}</p></div>
  {local?<><h3>设备与运行成本</h3><div className="training-form-grid">
   {field('purchase','设备购置总价（元）')}{field('residual','预计残值（元）')}{field('months','折旧月数')}
   {field('powerKw','整机平均功率（kW）')}{field('electricity','电价（元 / kWh）')}{field('hours','每月运行小时')}
   {field('maintenance','每月运维成本（元）')}{field('utilization','有效利用率（%）')}
  </div><h3>模型吞吐与成本分配</h3><div className="training-form-grid">
   {field('inputTps','活跃时输入吞吐（Token / 秒）')}{field('outputTps','活跃时输出吞吐（Token / 秒）')}{field('inputShare','输入成本分摊（%）')}
  </div><p className="muted">填写整套设备在同一负载下的实测吞吐。输出分摊为剩余百分比，利用率用于分摊空闲成本。平均功率应包含运行期间的空闲功耗。</p>
  </>:<div className="training-form-grid">
   <label className="field">报价币种<select value={draft.currency} onChange={e=>update({...draft,currency:e.target.value as PricingCalculator['currency']})}><option value="USD">美元 USD</option><option value="CNY">人民币 CNY</option></select></label>
   {draft.currency==='USD'&&field('exchange','汇率（元 / 美元）','例如 7.2')}
   {field('externalInput','输入成本（原币 / 百万 Token）','例如 0.1')}{field('externalOutput','输出成本（原币 / 百万 Token）','例如 0.5')}
  </div>}
  <h3>积分定价</h3><div className="training-form-grid"><div className="pricing-field"><strong>平台兑换比例</strong><small>{fixedPoints===undefined?'暂不可用':'1 元 = '+fixedPoints+' 积分'}</small></div>{field('multiplier','定价倍率')}</div>
  {result?<div className="pricing-result" role="status"><p>成本估算 · 输入 {result.costs.input} 元 / 输出 {result.costs.output} 元（每百万 Token）</p>
   {result.monthlyCost!==undefined&&<p>预计月成本 · {result.monthlyCost.toFixed(2)} 元</p>}
   <strong>建议费率 · 输入 {result.rates.inputRate} / 输出 {result.rates.outputRate} 积分 / 1000 Token</strong>
   <p className="muted">{current?'费率和成本已与「积分与成本」一致。保存模型后生效。':'点击「应用计算结果」可写入积分与成本。请核对后保存模型。'}</p></div>:<p className="muted" role="status">{issue}</p>}
  {result&&<CalculationSteps title="费率计算过程与公式" steps={pricingSteps(draft,local,result)}/>}
  <button type="button" disabled={!result||current} onClick={()=>{if(result&&!current){update(draft);onApply(result,draft)}}}>应用计算结果</button>
  <h3>用量试算</h3><p className="muted">按建议费率估算，不会调用模型或扣除积分。</p><div className="training-form-grid">{field('sampleInput','预计输入 Token')}{field('sampleOutput','预计输出 Token')}</div>
  {sample?<p role="status">预计 {sample.points.toFixed(4)} 积分 · 成本 {sample.cost.toFixed(4)} 元 · 预计收益 {sample.profit.toFixed(4)} 元 · 利润率 {sample.margin===undefined?'—':sample.margin.toFixed(2)+'%'}</p>:result&&<p className="muted">请输入非负整数 Token 数。</p>}
  {result&&sample&&<CalculationSteps title="用量试算过程与公式" steps={usagePricingSteps(draft,result,Number(draft.sampleInput),Number(draft.sampleOutput),sample)}/>}
 </Container>;
}
