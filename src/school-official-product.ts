import {useEffect,useState} from 'react';
import type {Store,User} from './identity.ts';
import type {PlatformAgentInput} from './platform-agents.ts';
import {marketEnabled} from './service-market-route.ts';
import {MarketError,marketRequest,type MarketModel} from './service-market-client.ts';
import {reservePurchase} from './market-purchase.ts';
import {refreshMarket} from './market-catalog.ts';
import {actorKey} from './remote-teaching/client.ts';

type Draft={agent:PlatformAgentInput;category:string;inputRate:string;outputRate:string;pricingMode:'model'|'product';modelRevision?:number};
type Item={id:string;revision:number;state:string|null;draft:Draft};
type View={items:Item[];models:MarketModel[]};
export function useSchoolOfficial(base:Store,user:User,notify:(m:string)=>void){
 const [view,set]=useState<View>(),[epoch,refresh]=useState(0);
 const me=base.school;
 useEffect(()=>{
  if(!marketEnabled||!me)return;
  const controller=new AbortController(),{signal}=controller;
  const renew=()=>refresh(n=>n+1);
  window.addEventListener('online',renew);
  marketRequest({action:'official-list',actorId:user.id},undefined,signal).then(result=>{
   if(!Array.isArray(result.items)||!Array.isArray(result.models))throw Error('服务响应无效');
   if(!signal.aborted)set(result);
  }).catch(e=>{if(!signal.aborted){set(undefined);notify(e.message)}});
  return ()=>{controller.abort();window.removeEventListener('online',renew)};
 },[me,epoch]);
 const store:Store=!marketEnabled?base:{...base,
  models:(view?.models??[]).map(m=>({id:m.modelId,name:m.model,provider:'平台',enabled:true,
   pointRates:{inputRate:m.inputRate,outputRate:m.outputRate}})),
  platformServices:(view?.items??[]).map(({id,revision,state,draft:d})=>({
   id,agentId:id,name:d.agent.name,description:d.agent.intro,version:String(revision),
   inputRate:d.inputRate,outputRate:d.outputRate,category:d.category,pricingMode:d.pricingMode,
   published:state==='live'||state==='publishing'})),
  platformAgents:(view?.items??[]).map(({id,draft})=>({...draft.agent,id}))};
 async function commit(operation:'draft'|'publish'|'withdraw'|'remove',id?:string,revision=0,value?:Draft){
  if(!me||!view)throw Error('目录读取失败，请重试。');
  let draft;
  if(value){
   const {name,intro,prompt,welcome,modelId,knowledge,personality,skillIds,knowledgeIds,image,
    voicePresetId,mcpTools,childAgentIds}=value.agent;
   if(skillIds.length||knowledgeIds?.length||voicePresetId||mcpTools?.length||childAgentIds?.length)
    throw Error('官方商品暂不支持这些挂载，未保存。');
   draft={category:value.category,inputRate:value.inputRate,outputRate:value.outputRate,pricingMode:value.pricingMode,
    modelRevision:view.models.find(m=>m.modelId===modelId)?.revision,
    agent:{name,intro,prompt,welcome,modelId,knowledge,personality,skillIds,knowledgeIds:knowledgeIds??[],image:image||undefined}};
  }
  const request={actorId:user.id,action:'official-save',operation,id,expectedRevision:revision,draft};
  const pending=await reservePurchase(JSON.stringify(['official',actorKey(me),id,revision]),request);
  const send=()=>marketRequest({...request,requestId:pending.id});
  try{
   const result=await send().catch(e=>{if(e instanceof MarketError&&e.status<500)throw e;return send()});
   if(!result.id||id&&result.id!==id||result.revision!==revision+1)throw Error('服务回执不一致。');
   await pending.complete();
   refreshMarket();
   return result as {id:string;revision:number};
  }catch(e){
   if(e instanceof MarketError&&e.status<500)await pending.complete();
   throw e;
  }finally{refresh(n=>n+1)}
 }
 return {store,commit,publishing:(id:string)=>view?.items.some(i=>i.id===id&&i.state==='publishing')};
}
