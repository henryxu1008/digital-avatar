import type {Store} from './identity.ts';
import {roundPoints} from './identity.ts';
import type {ServicePolicy} from './service-policy.ts';
import {serviceCost,validMarkupMultiplier} from './service-policy.ts';
import type {ModelPointRates} from './model-point-pricing.ts';
import {commissionPolicy,splitServiceCharge} from './settlement-policy.ts';

export const creatorRawBase=(rates:ModelPointRates,input:number,output:number)=>
 (input*Number(rates.inputRate)+output*Number(rates.outputRate))/1000;
const roundedCharge=(raw:number)=>raw>0?Math.max(0.0001,roundPoints(raw)):0;

// Model rates are the platform's base charge. The creator sets the retail
// multiplier and the platform commission applies only to the added amount.
export function creatorCharge(policy:ServicePolicy,rates:ModelPointRates,input:number,output:number){
 const basePoints=serviceCost({...policy,...rates},input,output);
 if(policy.pricingMode!=='markup')return {basePoints,points:basePoints};
 const multiplier=validMarkupMultiplier(policy.multiplier)?Number(policy.multiplier):1;
 return {basePoints,points:Math.max(basePoints,roundedCharge(creatorRawBase(rates,input,output)*multiplier))};
}

export function splitCreatorCharge(s:Store,policy:ServicePolicy,points:number,basePoints:number,buyerId:string,ownerId:string){
 if(policy.pricingMode!=='markup')return splitServiceCharge(s,points,buyerId,ownerId);
 const rule=commissionPolicy(s);
 const markup=Math.max(0,roundPoints(points-basePoints));
 const commission=Math.min(markup,roundPoints(markup*rule.rate/100));
 const authorShare=ownerId==='platform'||ownerId===buyerId?0:roundPoints(markup-commission);
 return {commission,authorShare,platformRetained:roundPoints(points-authorShare),commissionRate:rule.rate,commissionVersion:rule.version};
}

// For display and exported price tables only. Billing uses the unmodified
// platform rates and the multiplier in creatorCharge.
export function retailPointRates(policy:ServicePolicy,rates:ModelPointRates):ModelPointRates{
 const multiplier=policy.pricingMode==='markup'&&validMarkupMultiplier(policy.multiplier)?Number(policy.multiplier):1;
 const multiply=(v:string)=>String(Number((Number(v)*multiplier).toFixed(8)));
 return {inputRate:multiply(rates.inputRate),outputRate:multiply(rates.outputRate)};
}

// Find a four-decimal multiplier using the unrounded base, as in billing.
export function multiplierForTarget(rawBase:number,target:number,commissionRate:number):string|undefined{
 if(!Number.isFinite(rawBase)||rawBase<=0||!Number.isFinite(target)||target<=0||
  !Number.isFinite(commissionRate)||commissionRate<0||commissionRate>=100)return;
 const basePoints=roundedCharge(rawBase);
 const incomeAt=(units:number)=>{
  const points=Math.max(basePoints,roundedCharge(rawBase*units/10000)),markup=roundPoints(points-basePoints);
  return roundPoints(markup-roundPoints(markup*commissionRate/100));
 };
 if(incomeAt(1000000)<target)return;
 let low=10000,high=1000000;
 while(low<high){const mid=Math.floor((low+high)/2);if(incomeAt(mid)>=target)high=mid;else low=mid+1}
 return String(low/10000);
}
