import type {Model,Store} from './identity.ts';
import {automaticTextModels} from './smart-model-routing.ts';
import {isLocalConnection,modelConnection} from './model-connection.ts';

// Only request an additional paid call when independent verification is requested.
export function requestsIndependentReview(text:string){
 return /交叉验证|独立复核|独立审核|另一个模型|多个模型|双模型|多模型|independent review|cross.check|multiple models/i.test(text);
}

export function conversationReviewModels(store:Store,primary:Model){
 const local=isLocalConnection(modelConnection(primary)),preferLowCost=store.modelRouting?.smartRouting?.preferLowCost??true;
 const candidates=[...automaticTextModels(store,'reasoning',local,true,preferLowCost),...automaticTextModels(store,'general',local,true,preferLowCost)];
 const seen=new Set([primary.id]);
 return candidates.filter(m=>{
  if(seen.has(m.id)||m.provider===primary.provider&&m.name===primary.name||isLocalConnection(modelConnection(m))!==local)return false;
  seen.add(m.id);return true;
 });
}
