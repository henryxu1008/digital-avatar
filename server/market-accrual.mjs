import {creatorCharge,retailPointRates,splitCreatorCharge} from '../src/creator-pricing.ts';
import {validMarkupMultiplier} from '../src/service-policy.ts';
import {validModelPointRates} from '../src/model-point-rates.ts';
import {tokenUsageUnits} from '../shared/token-points.mjs';

const version=v=>typeof v==='string'&&/^[-\w]{1,100}$/.test(v);
const sameRates=(left,right)=>Number(left.inputRate)===Number(right.inputRate)&&Number(left.outputRate)===Number(right.outputRate);

// Only the administrator's published directory may carry this policy.
// Older entries stay usable, but have no provable author or commission.
export function validateMarketPolicy(service){
 const policy=service.accrual;
 if(policy===undefined)return true;
 if(!policy||!version(service.id)||!version(service.version)||!Number.isSafeInteger(service.modelId)||service.modelId<1)return false;
 const {ownerId,commissionRate,commissionVersion,pricingMode,multiplier}=policy;
 if(typeof ownerId!=='string'||!/^[-\w.:]{1,128}$/.test(ownerId)||ownerId.startsWith('visitor:')||
  (ownerId==='platform')===service.id.startsWith('personal-'))return false;
 if(!Number.isFinite(commissionRate)||commissionRate<0||commissionRate>100||
  Number(commissionRate.toFixed(2))!==commissionRate||!version(commissionVersion))return false;
 if(pricingMode==='markup')return service.pricingMode==='product'&&ownerId!=='platform'&&
  typeof multiplier==='string'&&validMarkupMultiplier(multiplier);
 // Personal model prices are published as fixed retail product rates.
 return ['model','product'].includes(pricingMode)&&multiplier===undefined&&
  (pricingMode===service.pricingMode||pricingMode==='model'&&ownerId!=='platform'&&service.pricingMode==='product');
}

// Keep the inputs rather than a caller-supplied share. Never persist model
// credentials, private prompts or the purchaser's copy of the catalog.
export function marketEvidence(service,config){
 const {id,version,modelId,pricingMode}=service;
 const market={id,version,modelId,pricingMode};
 if(service.accrual&&validateMarketPolicy(service)){
  const {ownerId,commissionRate,commissionVersion,pricingMode, multiplier}=service.accrual;
  market.accrual={ownerId,commissionRate,commissionVersion,pricingMode,multiplier};
  market.base={inputRate:config.inputRate,outputRate:config.outputRate};
 }
 return {market};
}

// An accrual is a liability estimate only. No author wallet entry, payment
// receipt or finance confirmation can be inferred from a buyer's charge.
export function marketAccrual(row){
 const {market,units,inputTokens,outputTokens}=row;
 const unknown={status:'unverified',chargedUnits:units};
 if(row.kind!=='market-ai-chat'||row.account!=='个人'||!market?.accrual||!validateMarketPolicy(market)||
  !validModelPointRates(row)||!validModelPointRates(market.base))return unknown;
 const policy=market.accrual;
 const {ownerId,commissionRate,commissionVersion,pricingMode}=policy;
 try{
  if(tokenUsageUnits(row,inputTokens,outputTokens)!==units)return unknown;
  const rates=pricingMode==='product'?row:market.base;
  if(!sameRates(retailPointRates(policy,rates),row))return unknown;
  const {points,basePoints}=creatorCharge(policy,rates,inputTokens,outputTokens);
  if(points!==units/10000)return unknown;
  const rule={commissionPolicy:{rate:commissionRate,version:commissionVersion}};
  const split=splitCreatorCharge(rule,policy,points,basePoints,row.userId,ownerId);
  const authorUnits=Math.round(split.authorShare*10000),platformUnits=Math.round(split.platformRetained*10000);
  const commissionUnits=Math.round(split.commission*10000);
  if(![authorUnits,platformUnits,commissionUnits].every(n=>Number.isSafeInteger(n)&&n>=0)||
   authorUnits+platformUnits!==units||commissionUnits>platformUnits)return unknown;
  return {status:'accrued',chargedUnits:units,authorUnits,platformUnits,commissionUnits,
   serviceId:market.id,serviceVersion:market.version,ownerId,commissionRate,commissionVersion};
 }catch(error){
  if(error instanceof RangeError)return unknown;
  throw error;
 }
}
