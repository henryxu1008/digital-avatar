import type {Store} from './identity';
import {courseAIGateway} from './course-ai-gateway';

export function platformServiceSnapshot(store:Store){
 return (store.platformServices||[]).filter(p=>p.published).flatMap(p=>{
  const agent=store.platformAgents?.find(a=>a.id===p.agentId);
  if(!agent?.modelId)return [];
  return [{id:p.id,version:p.version,modelId:agent.modelId,pricingMode:p.pricingMode||'product',
   inputRate:p.inputRate,outputRate:p.outputRate,voicePresetId:agent.voicePresetId}];
 });
}
export function syncPlatformServices(store:Store,initialize=false){
 return courseAIGateway<{count?:number;initialized?:boolean}>('platform-service-sync',
  {services:platformServiceSnapshot(store),initialize});
}
