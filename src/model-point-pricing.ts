import type {Model,Store} from './identity.ts';
import type {ServicePolicy} from './service-policy.ts';
import {usesModelRates,validMarkupMultiplier} from './service-policy.ts';
import {configuredModel} from './model-connection.ts';
export type ModelPointRates={inputRate:string;outputRate:string};
export type ProviderCosts={input:number;output:number};
export function validProviderCosts(c?:ProviderCosts){return !!c&&Number.isFinite(c.input)&&Number.isFinite(c.output)&&c.input>=0&&c.output>=0}
export const validPointRate=(v:string)=>/^\d{1,4}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
export function validModelPointRates(r?:ModelPointRates){return !!r&&validPointRate(r.inputRate)&&validPointRate(r.outputRate)}
export function modelPointRates(s:Store,id?:number):ModelPointRates|undefined{
 const rates=s.models.find(m=>m.id===id)?.pointRates;
 return validModelPointRates(rates)?rates:undefined;
}
export function effectivePointRates(s:Store,policy:ServicePolicy,modelId?:number):ModelPointRates|undefined{
 if(policy.pricingMode==='markup'&&!validMarkupMultiplier(policy.multiplier))return;
 return usesModelRates(policy)?modelPointRates(s,modelId):
  validModelPointRates(policy)?{inputRate:policy.inputRate,outputRate:policy.outputRate}:undefined;
}
export function hasPricedModels(s:Store){return s.models.some(m=>m.enabled&&configuredModel(m)&&validModelPointRates(m.pointRates))}
export function affordableFallback(s:Store,primaryId:number,backupId:number){
 const primary=modelPointRates(s,primaryId),backup=modelPointRates(s,backupId);
 return !!primary&&!!backup&&Number(backup.inputRate)<=Number(primary.inputRate)&&Number(backup.outputRate)<=Number(primary.outputRate);
}
export function pointRateLabel(policy:Pick<ServicePolicy,'inputRate'|'outputRate'|'pricingMode'|'multiplier'>,language:'zh'|'en'='zh'){
 if(policy.pricingMode==='markup')return language==='en'?'Platform model rates × '+(policy.multiplier||'—'):'平台模型费率 × '+(policy.multiplier||'—')+' 倍';
 if(language==='en')return policy.pricingMode==='model'?'Billed by the model used':'Input '+policy.inputRate+' / output '+policy.outputRate+' credits / 1,000 tokens';
 return policy.pricingMode==='model'?'按实际调用模型计费':'输入 '+policy.inputRate+' / 输出 '+policy.outputRate+' 积分 / 1000 Token';
}
