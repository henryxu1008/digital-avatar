import type {Model,Store} from './identity.ts';
import {modelInputs,modelOutputs,supportsText} from './model-capabilities.ts';
import {configuredModel,isLocalConnection,modelConnection} from './model-connection.ts';
import {modelPointRates,validModelPointRates,validProviderCosts} from './model-point-pricing.ts';

export const smartGroups=['general','reasoning','vision'] as const;
export type SmartGroup=typeof smartGroups[number];
export type SmartPrice={input?:number;output?:number};
export type SmartRouting={enabled:boolean;general:number[];reasoning:number[];vision:number[];preferLowCost?:boolean;prices?:Record<number,SmartPrice>};
export const emptySmartRouting=():SmartRouting=>({enabled:false,general:[],reasoning:[],vision:[]});
export const smartGroupLabels:Record<SmartGroup,string>={general:'普通问答',reasoning:'复杂推理',vision:'图片理解'};

export function supportsVision(m:Model){
 const connection=modelConnection(m);
 // These transports have image input adapters. The dedicated text proxy has none.
 return supportsText(m)&&modelInputs(m).includes('image')&&modelOutputs(m).includes('text')&&!!connection&&connection.kind!=='grsai';
}
export function smartModelEligible(m:Model,group:SmartGroup,localOnly=false){
 return m.enabled&&configuredModel(m)&&(!localOnly||isLocalConnection(modelConnection(m)))&&
  (group==='vision'?supportsVision(m):supportsText(m)&&(group!=='reasoning'||!!m.features?.includes('reasoning')));
}
export function classifyConversation(text:string,hasImage:boolean):SmartGroup{
 if(hasImage)return 'vision';
 return /(?:证明|推导|严谨推理|逐步推理|复杂分析|详细分析|求解|排查原因|优化算法|prove\b|derive\b|reason step by step)/i.test(text)?'reasoning':'general';
}
export function chooseSmartModel(store:Store,policy:SmartRouting,group:SmartGroup,localOnly=false,requirePointRates=false):Model|undefined{
 const models=policy[group].map(id=>store.models.find(m=>m.id===id)).filter((m):m is Model=>!!m&&smartModelEligible(m,group,localOnly)&&(!requirePointRates||!!modelPointRates(store,m.id)));
 const cost=(id:number)=>{const p=policy.prices?.[id]||store.models.find(m=>m.id===id)?.providerCosts;return validProviderCosts(p as import('./model-point-pricing.ts').ProviderCosts)?3*p!.input!+p!.output!:Infinity};
 if(policy.preferLowCost)models.sort((a,b)=>cost(a.id)-cost(b.id)||0);
 return models[0];
}

// Automatic routing uses the live catalog, so newly enabled models need no group assignment.
export function automaticTextModels(store:Store,group:SmartGroup,localOnly=false,requirePointRates=false,preferLowCost=true):Model[]{
 const eligible=store.models.filter(m=>smartModelEligible(m,group,localOnly)&&(!requirePointRates||!!modelPointRates(store,m.id)));
 const cost=(m:Model)=>validProviderCosts(m.providerCosts)?3*m.providerCosts!.input+m.providerCosts!.output:Infinity;
 return eligible.sort((a,b)=>(preferLowCost?cost(a)-cost(b)||0:0)||a.id-b.id);
}

export type SmartDecision={group:SmartGroup;modelId?:number;source:'pinned'|'smart'|'automatic'|'capability'|'fallback';fallbackToGeneral?:boolean;error?:string};
export function smartDecision(store:Store,policy:SmartRouting|undefined,request:{text:string;hasImage:boolean},
 options:{pinnedId?:number;fallbackId?:number;visionId?:number;localOnly?:boolean;requirePointRates?:boolean;automatic?:boolean}):SmartDecision{
 const group=classifyConversation(request.text,request.hasImage);
 if(options.automatic&&options.pinnedId===undefined){
  const candidates=automaticTextModels(store,group,options.localOnly,options.requirePointRates,policy?.preferLowCost??true);
  const chosen=candidates[0]||(group==='reasoning'?automaticTextModels(store,'general',options.localOnly,options.requirePointRates,policy?.preferLowCost??true)[0]:undefined);
  return {group,modelId:chosen?.id,source:'automatic',...(chosen&&group==='reasoning'&&!candidates.length?{fallbackToGeneral:true}:{}),...(!chosen?{error:'没有符合本轮能力和权限要求的已启用模型。'}:{})};
 }
 const selected=policy?.enabled&&options.pinnedId===undefined?chooseSmartModel(store,policy,group,options.localOnly,options.requirePointRates):undefined;
 const vision=group==='vision'&&options.visionId!==undefined?store.models.find(m=>m.id===options.visionId&&smartModelEligible(m,'vision',options.localOnly)&&(!options.requirePointRates||!!modelPointRates(store,m.id))):undefined;
 const modelId=options.pinnedId??selected?.id??vision?.id??options.fallbackId;
 const source=options.pinnedId!==undefined?'pinned':selected?'smart':vision?'capability':'fallback';
 const model=store.models.find(m=>m.id===modelId);
 const error=request.hasImage&&(!model||!smartModelEligible(model,'vision',options.localOnly))
  ?'没有符合图片输入要求的模型，请配置图片理解模型或调整单独分配。':undefined;
 return {group,modelId,source,error};
}
