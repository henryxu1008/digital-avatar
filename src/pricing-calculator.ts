import {validModelPointRates} from './model-point-pricing.ts';
import type {ModelPointRates,ProviderCosts} from './model-point-pricing.ts';

export type PricingCalculator={
 localCostSource?:'quote'|'estimate';
 localQuoteInput?:string;localQuoteOutput?:string;
 currency:'CNY'|'USD';exchange:string;pointsPerYuan:string;multiplier:string;
 externalInput:string;externalOutput:string;
 purchase:string;residual:string;months:string;powerKw:string;electricity:string;hours:string;
 maintenance:string;utilization:string;inputTps:string;outputTps:string;inputShare:string;
 sampleInput:string;sampleOutput:string;
};
export const defaultPricingCalculator=():PricingCalculator=>({
 currency:'USD',exchange:'',pointsPerYuan:'100',multiplier:'1.5',externalInput:'',externalOutput:'',
 purchase:'',residual:'0',months:'36',powerKw:'',electricity:'',hours:'720',
 maintenance:'0',utilization:'50',inputTps:'',outputTps:'',inputShare:'30',sampleInput:'1000',sampleOutput:'500'
});
export type PricingCalculation={costs:ProviderCosts;rates:ModelPointRates;monthlyCost?:number};
const pricingNumber=(s:string)=>typeof s==='string'&&/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s.trim())?Number(s):NaN;
export function localCostIssue(d:PricingCalculator):{field:keyof PricingCalculator;message:string}|undefined{
 const n=pricingNumber;
 for(const field of ['purchase','residual','months','powerKw','electricity','hours','maintenance','utilization','inputTps','outputTps','inputShare'] as const){
  if(!Number.isFinite(n(d[field])))return {field,message:'请填写有效的非负数字。'};
 }
 if(n(d.residual)>n(d.purchase))return {field:'residual',message:'预计残值不能超过设备购置总价。'};
 if(n(d.months)<=0)return {field:'months',message:'折旧月数须大于 0。'};
 if(n(d.hours)<=0||n(d.hours)>744)return {field:'hours',message:'每月运行小时须大于 0 且不超过 744。'};
 if(n(d.utilization)<=0||n(d.utilization)>100)return {field:'utilization',message:'有效利用率须大于 0 且不超过 100%。'};
 if(n(d.inputTps)<=0)return {field:'inputTps',message:'输入吞吐须大于 0。'};
 if(n(d.outputTps)<=0)return {field:'outputTps',message:'输出吞吐须大于 0。'};
 if(n(d.inputShare)<=0||n(d.inputShare)>=100)return {field:'inputShare',message:'输入成本分摊须大于 0 且小于 100%。'};
 if((n(d.purchase)-n(d.residual))/n(d.months)+n(d.powerKw)*n(d.hours)*n(d.electricity)+n(d.maintenance)<=0)
  return {field:'purchase',message:'月成本须大于 0，请检查设备、电费和运维数据。'};
}
export function estimateLocalCosts(d:PricingCalculator):{costs:ProviderCosts;monthlyCost:number}|undefined{
 const n=pricingNumber,purchase=n(d.purchase),residual=n(d.residual),months=n(d.months),power=n(d.powerKw),
  electricity=n(d.electricity),hours=n(d.hours),maintenance=n(d.maintenance),util=n(d.utilization)/100,
  ti=n(d.inputTps),to=n(d.outputTps),share=n(d.inputShare)/100;
 if(![purchase,residual,months,power,electricity,hours,maintenance,util,ti,to,share].every(Number.isFinite)||
  purchase<0||residual<0||residual>purchase||months<=0||power<0||hours<=0||hours>744||maintenance<0||
  util<=0||util>1||ti<=0||to<=0||share<=0||share>=1)return;
 const monthlyCost=(purchase-residual)/months+power*hours*electricity+maintenance;
 const activeSeconds=hours*3600*util;
 const costs={input:monthlyCost*share/(ti*activeSeconds)*1000000,output:monthlyCost*(1-share)/(to*activeSeconds)*1000000};
 if(!Number.isFinite(monthlyCost)||![costs.input,costs.output].every(v=>Number.isFinite(v)&&v>0))return;
 return {costs,monthlyCost};
}
export function pricingInputKey(d:PricingCalculator,local:boolean){
 const common=[d.pointsPerYuan,d.multiplier];
 return JSON.stringify([local,...common,...(local?[d.purchase,d.residual,d.months,d.powerKw,d.electricity,d.hours,d.maintenance,d.utilization,d.inputTps,d.outputTps,d.inputShare]:
  [d.currency,d.currency==='USD'?d.exchange:'',d.externalInput,d.externalOutput])]);
}
export function pricingIssue(d:PricingCalculator,local:boolean):string|undefined{
 const n=pricingNumber;
 if(!(n(d.pointsPerYuan)>0))return '每元对应积分须大于 0。';
 if(!(n(d.multiplier)>0))return '定价倍率须大于 0。';
 if(!local){
  if(d.currency==='USD'&&!(n(d.exchange)>0))return '请填写大于 0 的人民币兑美元汇率。';
  if(!(n(d.externalInput)>0)||!(n(d.externalOutput)>0))return '请填写大于 0 的输入和输出成本。';
 }else{
  const required=[d.purchase,d.residual,d.months,d.powerKw,d.electricity,d.hours,d.maintenance,d.utilization,d.inputTps,d.outputTps,d.inputShare];
  if(required.some(v=>!Number.isFinite(n(v))))return '请完整填写设备、运行和吞吐数据，数值须为非负数字。';
  if(n(d.residual)>n(d.purchase))return '设备残值不能超过购置总价。';
  if(n(d.months)<=0||n(d.hours)<=0||n(d.hours)>744)return '折旧月数须大于 0，每月运行小时须在 1 至 744 之间。';
  if(n(d.utilization)<=0||n(d.utilization)>100)return '有效利用率须大于 0 且不超过 100%。';
  if(n(d.inputTps)<=0||n(d.outputTps)<=0)return '输入和输出吞吐量须大于 0。';
  if(n(d.inputShare)<=0||n(d.inputShare)>=100)return '输入成本分摊须大于 0% 且小于 100%。';
 }
 if(!calculatePricing(d,local))return '成本为零或计算费率超出支持范围，请检查成本、倍率和积分比例。';
}
export function matchesPricing(result:PricingCalculation|undefined,rates:ModelPointRates,costs:{input:string;output:string}){
 return !!result&&!!rates.inputRate&&!!rates.outputRate&&!!costs.input&&!!costs.output&&
  Number(rates.inputRate)===Number(result.rates.inputRate)&&Number(rates.outputRate)===Number(result.rates.outputRate)&&
  Number(costs.input)===result.costs.input&&Number(costs.output)===result.costs.output;
}
export function calculatePricing(d:PricingCalculator,local:boolean):PricingCalculation|undefined{
 const num=pricingNumber;
 const ratio=num(d.pointsPerYuan),multiplier=num(d.multiplier);
 if(!Number.isFinite(ratio)||ratio<=0||!Number.isFinite(multiplier)||multiplier<=0)return;
 let input:number,output:number,monthlyCost:number|undefined;
 if(local){
  const estimate=estimateLocalCosts(d);if(!estimate)return;
  ({input,output}=estimate.costs);monthlyCost=estimate.monthlyCost;
 }else{
  const fx=d.currency==='CNY'?1:num(d.exchange);
  input=num(d.externalInput)*fx;output=num(d.externalOutput)*fx;
  if(!Number.isFinite(fx)||fx<=0)return;
 }
 if(!Number.isFinite(input)||!Number.isFinite(output)||input<=0||output<=0)return;
 const rate=(cost:number)=>(cost*ratio*multiplier/1000).toFixed(4);
 const rates={inputRate:rate(input),outputRate:rate(output)};
 if(!validModelPointRates(rates))return;
 return {costs:{input:Number(input.toFixed(6)),output:Number(output.toFixed(6))},rates,monthlyCost};
}
export function estimatePricingUsage(d:PricingCalculator,result:PricingCalculation,input:number,output:number){
 const ratio=Number(d.pointsPerYuan);
 if(!Number.isFinite(ratio)||ratio<=0||![input,output].every(n=>Number.isSafeInteger(n)&&n>=0))return;
 const raw=input*Number(result.rates.inputRate)+output*Number(result.rates.outputRate);
 const points=raw>0?Math.max(0.0001,Math.round(raw*10)/10000):0;
 const revenue=points/ratio,cost=(input*result.costs.input+output*result.costs.output)/1000000;
 return {points,revenue,cost,profit:revenue-cost,margin:revenue>0?(revenue-cost)/revenue*100:undefined};
}

export type PricingStep={title:string;formula:string;explanation:string};
const show=(n:number)=>Number(n.toPrecision(10)).toString();
export function pricingSteps(d:PricingCalculator,local:boolean,result:PricingCalculation):PricingStep[]{
 const n=pricingNumber,f=show,steps:PricingStep[]=[];
 if(local){
  const depreciation=(n(d.purchase)-n(d.residual))/n(d.months),electricity=n(d.powerKw)*n(d.hours)*n(d.electricity);
  const active=n(d.hours)*3600*n(d.utilization)/100,share=n(d.inputShare)/100;
  steps.push(
   {title:'每月设备折旧',formula:'('+d.purchase+' − '+d.residual+') ÷ '+d.months+' = '+f(depreciation)+' 元',explanation:'将设备购置价扣除预计残值，分摊到使用月数。'},
   {title:'每月电费',formula:d.powerKw+' × '+d.hours+' × '+d.electricity+' = '+f(electricity)+' 元',explanation:'整机平均功率乘运行小时，再乘每度电价格。平均功率应包含空闲功耗。'},
   {title:'每月总成本',formula:f(depreciation)+' + '+f(electricity)+' + '+d.maintenance+' = '+f(result.monthlyCost!)+' 元',explanation:'合计折旧、电费和每月运维费用。'},
   {title:'有效运行时间',formula:d.hours+' × 3600 × '+d.utilization+'% = '+f(active)+' 秒',explanation:'按有效利用率估算每月实际处理任务的时间。空闲成本仍计入月总成本。'},
   {title:'输入每百万 Token 成本',formula:f(result.monthlyCost!)+' × '+d.inputShare+'% ÷ ('+d.inputTps+' × '+f(active)+') × 1000000 ≈ '+result.costs.input+' 元',explanation:'将分给输入的月成本除以预计输入 Token 总量，再换算为每百万 Token。'},
   {title:'输出每百万 Token 成本',formula:f(result.monthlyCost!)+' × '+f(100-n(d.inputShare))+'% ÷ ('+d.outputTps+' × '+f(active)+') × 1000000 ≈ '+result.costs.output+' 元',explanation:'剩余成本分给输出。输入和输出分摊合计为 100%。'}
  );
 }else{
  const fx=d.currency==='CNY'?1:n(d.exchange);
  for(const [label,price,cost] of [['输入',d.externalInput,result.costs.input],['输出',d.externalOutput,result.costs.output]] as const){
   steps.push({title:label+'每百万 Token 成本',formula:price+' × '+f(fx)+' ≈ '+cost+' 元',explanation:d.currency==='USD'?'将供应商美元报价乘人民币兑美元汇率。':'报价已是人民币，直接使用每百万 Token 的报价。'});
  }
 }
 const active=local?n(d.hours)*3600*n(d.utilization)/100:0;
 const rawCosts=local?[
  result.monthlyCost!*n(d.inputShare)/100/(n(d.inputTps)*active)*1000000,
  result.monthlyCost!*(1-n(d.inputShare)/100)/(n(d.outputTps)*active)*1000000
 ]:[n(d.externalInput)*(d.currency==='CNY'?1:n(d.exchange)),n(d.externalOutput)*(d.currency==='CNY'?1:n(d.exchange))];
 for(const [label,cost,rate] of [['输入',rawCosts[0],result.rates.inputRate],['输出',rawCosts[1],result.rates.outputRate]] as const){
  steps.push({title:label+'每千 Token 积分费率',formula:f(cost)+' × '+d.pointsPerYuan+' × '+d.multiplier+' ÷ 1000 ≈ '+rate+' 积分',explanation:'人民币成本乘每元积分数和定价倍率，再从百万 Token 换算到千 Token。按未舍入成本计算，费率保留四位小数。'});
 }
 return steps;
}
export function usagePricingSteps(d:PricingCalculator,result:PricingCalculation,input:number,output:number,sample:NonNullable<ReturnType<typeof estimatePricingUsage>>):PricingStep[]{
 return [
  {title:'预计扣除积分',formula:'('+input+' × '+result.rates.inputRate+' + '+output+' × '+result.rates.outputRate+') ÷ 1000 ≈ '+show(sample.points)+' 积分',explanation:'输入和输出分别按对应费率计算。按系统规则保留四位小数，非零用量最低 0.0001 积分。'},
  {title:'积分折合收入',formula:show(sample.points)+' ÷ '+d.pointsPerYuan+' ≈ '+show(sample.revenue)+' 元',explanation:'按填写的每元积分数，将预计扣分换算为收入。'},
  {title:'预计成本',formula:'('+input+' × '+result.costs.input+' + '+output+' × '+result.costs.output+') ÷ 1000000 ≈ '+show(sample.cost)+' 元',explanation:'用输入和输出的每百万 Token 成本分别乘用量后相加。'},
  {title:'预计收益',formula:show(sample.revenue)+' − '+show(sample.cost)+' ≈ '+show(sample.profit)+' 元',explanation:'积分折合收入减去本次估算成本。'},
  {title:'利润率',formula:sample.margin===undefined?'收入为 0，无法计算':show(sample.profit)+' ÷ '+show(sample.revenue)+' × 100 ≈ '+show(sample.margin)+'%',explanation:'收益除以收入得到利润率。'}
 ];
}
