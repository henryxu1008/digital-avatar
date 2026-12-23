import type {Model,Store} from './identity';
import {providerFor,stored,serverAvailable,providers} from './provider-catalog';
import {automaticTextModels} from './smart-model-routing';
import {courseAIGateway} from './course-ai-gateway';

export function publishedModelCatalog(signal?:AbortSignal){
 return courseAIGateway<{models:Model[]}>('platform-model-catalog',{},signal);
}

// Only server-stored provider credentials can be shared with other accounts.
export function platformModelSnapshot(store:Store,owner:string){
 return automaticTextModels(store,'general',false,true,store.modelRouting?.smartRouting?.preferLowCost??true)
  .filter(m=>{const p=providerFor(m);return !!p&&stored(owner,p)})
  .map(m=>({id:m.id,provider:m.provider,name:m.name,inputRate:m.pointRates!.inputRate,outputRate:m.pointRates!.outputRate}));
}
export function platformProviderState(owner:string){
 return serverAvailable(owner)?providers.filter(p=>stored(owner,p)).map(p=>p.name).join('|'):'unavailable';
}
export function syncPlatformModels(models:ReturnType<typeof platformModelSnapshot>,initialize=false){
 return courseAIGateway<{count:number}>('platform-model-sync',{models,initialize});
}
