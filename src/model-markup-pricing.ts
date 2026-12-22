import {validPointBasis} from './platform-point-basis';
import {validModelPointRates} from './model-point-pricing';
import type {ModelPointRates,ProviderCosts} from './model-point-pricing';

export function markupMultiplier(percent:string):string{
 if(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(percent.trim()))return '';
 const n=Number(percent);return Number.isFinite(n)&&n>=0&&n<=10000?String(Number((1+n/100).toFixed(8))):'';
}
export function markupPercent(multiplier:string):string{
 const n=Number(multiplier);return multiplier&&Number.isFinite(n)&&n>=1?String(Number(((n-1)*100).toFixed(6))):'';
}
export function calculateMarkupRates(costs:ProviderCosts,basis:number|undefined,percent:string):ModelPointRates|undefined{
 const multiplier=Number(markupMultiplier(percent));
 if(!validPointBasis(basis)||!multiplier||![costs.input,costs.output].every(n=>Number.isFinite(n)&&n>0))return;
 const rate=(cost:number)=>(cost*basis*multiplier/1000).toFixed(4);
 const rates={inputRate:rate(costs.input),outputRate:rate(costs.output)};
 return validModelPointRates(rates)?rates:undefined;
}

export const positivePricingNumber=(value:string):number=>/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())?Number(value):NaN;
export type MarkupField='input'|'output'|'exchange'|'percent';
export function markupIssue(input:string,output:string,exchange:string|undefined,percent:string,basis:number|undefined):{field:MarkupField;message:string}|undefined{
 const positive=(s:string)=>Number.isFinite(positivePricingNumber(s))&&positivePricingNumber(s)>0;
 if(!positive(input))return {field:'input',message:'请填写大于 0 的输入成本。'};
 if(!positive(output))return {field:'output',message:'请填写大于 0 的输出成本。'};
 if(exchange!==undefined&&!positive(exchange))return {field:'exchange',message:'请填写大于 0 的人民币兑美元汇率。'};
 if(!markupMultiplier(percent))return {field:'percent',message:'溢价须为 0 至 10000 之间的数字。'};
 if(!validPointBasis(basis))return {field:'percent',message:'平台兑换比例不可用，请先恢复读取。'};
 const fx=exchange===undefined?1:positivePricingNumber(exchange);
 const rate=(s:string)=>positivePricingNumber(s)*fx*basis*Number(markupMultiplier(percent))/1000;
 if(!calculateMarkupRates({input:positivePricingNumber(input)*fx,output:positivePricingNumber(output)*fx},basis,percent))
  return {field:rate(input)<=0||Number(rate(input).toFixed(4))===0||Number(rate(input).toFixed(4))>9999.9999?'input':'output',message:'换算费率超出范围。每千 Token 费率须为 0.0001 至 9999.9999，最多四位小数。'};
}
