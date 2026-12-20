import type {Store} from './identity.ts';
import {activeUser} from './identity.ts';
import {creationAllowed,creationPolicyMatches,creationPolicy} from './skill-creation-policy.ts';
import {resolveModelRoute} from './model-routing.ts';
import {modelPointRates} from './model-point-pricing.ts';
import {serviceCost} from './service-policy.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {postPoints} from './training-commerce.ts';
import {contentBlocked} from './content-safety.ts';
import type {GrsaiResult} from './grsai-client.ts';

export type SkillCreationUsage={id:string;userId:string;modelId:number;modelName:string;provider:string;
 inputTokens:number;outputTokens:number;inputRate:string;outputRate:string;points:number;time:string};
export type CreationAuthorization={id:string;userId:string;modelId:number;signature:string};
function pricingSignature(s:Store,id:number){
 const m=s.models.find(x=>x.id===id);
 return JSON.stringify([m?.id,m?.name,m?.provider,m?.connection,m?.pointRates,creationPolicy(s).revision]);
}
export function creationBillingQuote(s:Store,userId:string,messages:{role:string;content:string}[],preflight=true){
 const user=activeUser(s,userId);
 if(!user||!creationAllowed(s,userId))return {error:'技能创建助手未开放或当前账号无权限。'};
 if(!creationPolicyMatches(s,messages))return {error:'助手配置已更新，请重新生成草稿。'};
 if(messages.some(m=>contentBlocked(s,m.content,'对话输入')))return {error:'创建指令未通过内容安全规则。'};
 const route=resolveModelRoute(s,user,'通用对话',undefined,true);
 if(route.error||route.modelId===undefined)return {error:route.error||'尚未配置模型。'};
 const rates=modelPointRates(s,route.modelId);
 if(!rates)return {error:'当前模型未配置积分费率，请联系管理员。'};
 const wallet=s.personal[userId],balance=Math.min(wallet.points,spendablePoints(wallet.ledger));
 // A planning estimate only. Final charges always use the provider's reported tokens.
 const input=Math.max(1,new TextEncoder().encode(JSON.stringify(messages)).length);
 const estimate=serviceCost({...rates,category:'技能创建',freeCourseIds:[]},input,1024);
 if(preflight&&(balance<=0||balance<estimate))return {error:'共享积分不足以覆盖预估费用，请补充积分。',rates,estimate,balance};
 return {modelId:route.modelId,rates,estimate,balance};
}
export function authorizeCreation(s:Store,userId:string,messages:{role:string;content:string}[]):CreationAuthorization|undefined{
 if(messages.some(m=>contentBlocked(s,m.content,'对话输入')))return;
 const q=creationBillingQuote(s,userId,messages);
 if(q.modelId===undefined)return;
 return {id:crypto.randomUUID(),userId,modelId:q.modelId,signature:pricingSignature(s,q.modelId)};
}
export function settleCreation(s:Store,auth:CreationAuthorization,messages:{role:string;content:string}[],result:GrsaiResult):Store{
 if(s.skillCreationUsage?.some(x=>x.id===auth.id)||!result.text.trim()||
  !Number.isSafeInteger(result.inputTokens)||result.inputTokens<0||!Number.isSafeInteger(result.outputTokens)||result.outputTokens<0||
  contentBlocked(s,result.text,'对话输出')||pricingSignature(s,auth.modelId)!==auth.signature)return s;
 const q=creationBillingQuote(s,auth.userId,messages,false),m=s.models.find(x=>x.id===auth.modelId);
 if(q.modelId!==auth.modelId||!q.rates||!m||q.balance===undefined)return s;
 const points=serviceCost({...q.rates,category:'技能创建',freeCourseIds:[]},result.inputTokens,result.outputTokens);
 if(!Number.isFinite(points)||points<=0||points>q.balance)return s;
 const next=postPoints(s,auth.userId,-points,'AI 技能创建 · '+m.name+' · '+auth.id);
 if(next===s)return s;
 const usage:SkillCreationUsage={id:auth.id,userId:auth.userId,modelId:m.id,modelName:m.name,provider:m.provider,
  inputTokens:result.inputTokens,outputTokens:result.outputTokens,...q.rates,points,time:new Date().toISOString()};
 return {...next,skillCreationUsage:[usage,...(s.skillCreationUsage||[])]};
}
