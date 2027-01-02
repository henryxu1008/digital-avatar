import type {Model,Store} from './identity.ts';
import {courseAIGateway} from './course-ai-gateway.ts';
import {platformModelSnapshot,schoolImageModelSnapshot} from './platform-model-sync.ts';
import {providerFor,stored} from './provider-catalog.ts';

type Settings={revision:number;requestId?:string;models?:Model[];routing?:Store['modelRouting'];runtimeConfig?:Store['runtimeConfig']};

export async function readWorkspaceSettings(signal?:AbortSignal){
 return courseAIGateway<Settings>('platform-workspace-settings',{},signal,{sameOrigin:true});
}

export function applyWorkspaceSettings(store:Store,settings:Settings):Store{
 if(!Number.isSafeInteger(settings.revision)||settings.revision<0)throw Error('无效的站点版本。');
 return {...store,workspaceRevision:settings.revision,models:settings.models??[],modelRouting:settings.routing,
  runtimeConfig:settings.runtimeConfig};
}

export async function publishWorkspace(store:Store,next:Store,kind:'routing'|'runtime'|'catalog'){
 const me=store.school;
 if(!me||me.role!=='管理端'||!me.permissions?.includes('models:manage')||store.workspaceRevision===undefined)
  throw Error('没有可核对的模型配置版本，请重新加载。');
 const requestId=crypto.randomUUID();
 const common={requestId,expectedRevision:store.workspaceRevision};
 let body:object;
 if(kind==='catalog'){
  const models=platformModelSnapshot(next,me.userId);
  const imageModels=schoolImageModelSnapshot(next,me.userId);
  const enabled=new Set(models.map(m=>m.id)),images=new Set(imageModels.map(m=>m.id));
  // Never silently drop an enabled slot because another administrator
  // does not have the original provider registration.
  if(next.models.some(m=>m.enabled&&!images.has(m.id)&&(!providerFor(m)||!stored(me.userId,providerFor(m)!)||!enabled.has(m.id))))
   throw Error('目录未发布：请核对已启用模型的服务商登记和计费。校园生图仅支持已登记百炼业务空间的文生图模型，须明确选择师生角色并配置每张积分费率。');
  body={...common,models,imageModels,editor:next.models};
 }else body=kind==='routing'?{...common,routing:next.modelRouting}:{...common,runtime:next.runtimeConfig?.versions[0]};
 let result;
 try{
  result=await courseAIGateway<{revision:number}>(kind==='catalog'?'platform-model-sync':'platform-workspace-publish',body,undefined,{sameOrigin:true});
 }catch(e){
  const state=await readWorkspaceSettings().catch(()=>undefined);
  if(state?.requestId===requestId)return applyWorkspaceSettings(next,state);
  throw e;
 }
 if(result.revision!==store.workspaceRevision+1)throw Error('配置已变化，请重新加载后核对。');
 return {...next,workspaceRevision:result.revision};
}
