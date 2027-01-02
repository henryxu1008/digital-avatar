import {schoolImageEntry} from '../shared/school-image-catalog.ts';
import type {Model,Store} from './identity';
import {providerFor,stored,serverAvailable,providers,workspaceFor} from './provider-catalog';
import {automaticTextModels} from './smart-model-routing';
import {courseAIGateway} from './course-ai-gateway';
import {mediaModelAvailable} from './media-billing';

export function publishedModelCatalog(signal?:AbortSignal){
 return courseAIGateway<{models:Model[]}>('platform-model-catalog',{},signal);
}

// Only server-stored provider credentials can be shared with other accounts.
export function platformModelSnapshot(store:Store,owner:string){
 return automaticTextModels(store,'general',false,true,store.modelRouting?.smartRouting?.preferLowCost??true)
  .filter(m=>{const p=providerFor(m);return !!p&&stored(owner,p)})
  .map(m=>({id:m.id,provider:m.provider,name:m.name,inputRate:m.pointRates!.inputRate,outputRate:m.pointRates!.outputRate}));
}
export function schoolImageModelSnapshot(store:Store,owner:string){
 return store.models.filter(m=>m.enabled).flatMap(m=>{
  const row=schoolImageEntry(m,providers);
  if(!row)return [];
  const p=providers.find(p=>p.name===row.provider);
  return p&&stored(owner,p)&&workspaceFor(owner,p)?[row]:[];
 });
}
export function platformProviderState(owner:string){
 return serverAvailable(owner)?providers.filter(p=>stored(owner,p)).map(p=>p.name).join('|'):'unavailable';
}
export function platformSpeechSnapshot(store:Store,owner:string){
 return store.models.filter(m=>mediaModelAvailable(m,'speech-synthesis')&&['openai-speech','qwen-audio-tts'].includes(m.mediaBilling!.protocol)&&
  providers.some(p=>p.name===m.provider&&p.kind==='cloud-compatible'&&p.endpoint===m.mediaBilling?.endpoint.replace(/\/+$/,'')&&stored(owner,p)&&
   (m.mediaBilling?.protocol!=='qwen-audio-tts'||!!p.region&&!!workspaceFor(owner,p))))
  .map(m=>({id:m.id,provider:m.provider,name:m.name,
   ...(m.mediaBilling!.protocol==='qwen-audio-tts'?{protocol:'qwen-audio-tts' as const,voice:m.mediaBilling!.voice!,...m.mediaBilling!.tokenRates!}:
    {rate:m.mediaBilling!.rates['speech-synthesis']!})}));
}
export function platformBailianMediaSnapshot(store:Store,owner:string){
 return store.models.flatMap(m=>{
  const b=m.mediaBilling,p=providers.find(p=>p.name===m.provider&&p.region&&p.endpoint===b?.endpoint.replace(/\/+$/,'')&&stored(owner,p)&&workspaceFor(owner,p));
  const task=b?.protocol==='wan-t2v'?'video-generation' as const:b?.protocol==='openai-image'?'image-generation' as const:undefined;
  if(!p||!b||!task||!mediaModelAvailable(m,task)||!b.rates[task]||
   !(task==='image-generation'?/^qwen-image-(?:2\.1-(?:turbo|pro)|3\.0(?:-pro)?)$/.test(m.name):/^wan2\.7-t2v(?:-2026-06-12)?$/.test(m.name)))return [];
  return [{id:m.id,provider:m.provider,name:m.name,task,rate:b.rates[task]!}];
 });
}
export async function syncPlatformModels(models:ReturnType<typeof platformModelSnapshot>,initialize=false,speechModels?:ReturnType<typeof platformSpeechSnapshot>,mediaModels?:ReturnType<typeof platformBailianMediaSnapshot>){
 const result=await courseAIGateway<{count:number}>('platform-model-sync',{models,initialize});
 if(speechModels)await courseAIGateway('platform-speech-sync',{models:speechModels,initialize});
 if(mediaModels)await courseAIGateway('platform-bailian-media-sync',{models:mediaModels,initialize});
 return result;
}
