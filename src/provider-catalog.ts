import {validCapabilities} from './model-capabilities.ts';
import type {ModelConnection} from './model-connection';
import {discover} from './provider-metadata.ts';
import type {Discovery} from './provider-metadata';
import type {Model} from './identity';
import {validModelName} from './model-connection.ts';

export type Provider={region?:'cn-beijing'|'ap-southeast-1';name:string;endpoint:string;kind:'cloud-compatible'|'anthropic'|'gemini'};
import registry from '../server/providers.json' with {type:'json'}
import {providerCall} from './provider-storage.ts'
export const providers=registry as Provider[]
const remote=new Map<string,Map<string,string>>()
export function serverAvailable(owner:string){return remote.has(owner)}
export function stored(owner:string,p:Provider){return !!remote.get(owner)?.has(p.name)}
export async function refreshProviders(owner:string,signal:AbortSignal){
 try{
  const {saved}=await providerCall<{saved:{name:string;workspace:string}[]}>(owner,'status',{},signal)
  if(!signal.aborted&&Array.isArray(saved)){
   remote.set(owner,new Map(saved.map(x=>[x.name,x.workspace])))
   for(const p of providers)if(stored(owner,p))configureProvider(owner,p,'')
  }
 }catch{if(!signal.aborted)remote.delete(owner)}
}
export async function changeStored(owner:string,p:Provider,apiKey:string,workspace:string){
 const result=await providerCall<{ok:boolean}>(owner,apiKey?'save':'clear',{provider:p.name,apiKey,workspace})
 if(!result.ok)throw Error('服务端未确认保存')
 if(apiKey)remote.get(owner)?.set(p.name,workspace)
 else remote.get(owner)?.delete(p.name)
 configureProvider(owner,p,'')
}
export function providerFor(m?:Model){
 return providers.find(p=>m?.provider===p.name&&m.connection?.kind===p.kind&&m.connection.endpoint?.replace(/\/+$/,'')===p.endpoint)
}
export function serverModel(owner:string,m?:Model){
 const p=providerFor(m)
 return p&&stored(owner,p)&&!providerKey(owner,m)?p:undefined
}
export function serverChat(owner:string,m:Model,system:string,input:string,signal:AbortSignal,revision?:number,requestId?:string){
 const p=serverModel(owner,m)
 if(!p)throw Error('当前模型没有匹配的服务端密钥')
 return providerCall<{text:string;model:string;inputTokens:number;outputTokens:number}>(owner,'chat',{id:requestId??crypto.randomUUID(),provider:p.name,model:m.name,system,input,...(revision!==undefined?{modelId:m.id,revision}:{})},signal)
}
// Never attach credentials to the serializable store, audit records or form values.
const keys=new Map<string,string>();
const spaces=new Map<string,string>();
export function workspaceFor(owner:string,p:Provider){return keys.has(slot(owner,p))?spaces.get(slot(owner,p))||'':remote.get(owner)?.get(p.name)||''}
const slot=(owner:string,p:Provider)=>JSON.stringify([owner,p.name,p.kind,p.endpoint]);
export function configureProvider(owner:string,p:Provider,value:string,workspace=''){
 if(workspace&&(!p.region||!(/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/i.test(workspace))))throw Error('请检查业务空间 ID。');
 const id=slot(owner,p);
 if(workspace&&value.trim())spaces.set(id,workspace);else spaces.delete(id);
 if(value.trim())keys.set(id,value.trim());else keys.delete(id);
}
export function clearProviderKeys(){keys.clear();spaces.clear();remote.clear()}
export function providerKey(owner:string,m?:Model,media=false){
 const c=media?m?.mediaBilling:m?.connection;
 const p=providers.find(p=>p.name===m?.provider&&p.endpoint===c?.endpoint?.replace(/\/+$/,'')&&
  (media?m?.mediaBilling?.scope==='external':p.kind===m?.connection?.kind));
 return p?keys.get(slot(owner,p))||'':'';
}
export function hasProviderKey(owner:string,p:Provider){return keys.has(slot(owner,p))||stored(owner,p)}
export function parseNames(raw:string,p:Provider){
 const names=[...new Set(raw.split(/[\s,，]+/).filter(Boolean))];
 if(names.some(n=>!validModelName(n)||p.kind==='gemini'&&n.includes('/')))throw Error('请检查模型 ID，可用逗号或换行分隔。');
 return names;
}
export async function listModels(owner:string,p:Provider,signal:AbortSignal,hints=new Map<string,Discovery>()){
 const key=keys.get(slot(owner,p))||'';
 if(!key&&!stored(owner,p))throw Error('请先设置密钥。');
 const headers:Record<string,string>=p.kind==='gemini'?{'x-goog-api-key':key}:p.kind==='anthropic'?
  {'x-api-key':key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'}:{Authorization:'Bearer '+key};
 const names=new Set<string>(),seen=new Set<string>();
 const workspace=workspaceFor(owner,p);
 const endpoint=workspace?'https://'+workspace+'.'+p.region+'.maas.aliyuncs.com/api/v1':p.endpoint;
 let cursor='',count=0;
 do{
  if(seen.has(cursor)||seen.size>=100)throw Error('目录分页异常，请手动填写模型 ID。');
  seen.add(cursor);
  const url=new URL(endpoint+'/models');
  if(workspace){
   url.searchParams.set('page_no',String(seen.size));url.searchParams.set('page_size','20');
  }else if(cursor)url.searchParams.set(p.kind==='gemini'?'pageToken':'after_id',cursor);
  let body;
  if(!key){
   const response=await providerCall<{catalog:any}>(owner,'list',{provider:p.name,cursor,page:seen.size},signal)
   body=response.catalog
  }else{
  let res;
  try{res=await fetch(url,{headers,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal})}
  catch{throw Error('目录请求失败，请检查网络或浏览器跨域限制，可手动填写模型 ID。')}
  if([401,403].includes(res.status))throw Error('密钥无效或没有目录权限，请检查账号和区域。');
  if(!res.ok)throw Error('目录请求失败（'+res.status+'），可手动填写模型 ID。');
  body=await res.json().catch(()=>null);
  }
  if(body?.success===false)throw Error('目录请求被拒绝，请检查业务空间和密钥权限。');
  const rows=workspace?body?.output?.models:p.kind==='gemini'?body?.models:body?.data;
  if(!Array.isArray(rows))throw Error('未识别目录格式，请手动填写模型 ID。');
  for(const row of rows){
   const id=workspace?row?.model:p.kind==='gemini'?row?.name:row?.id;
   if(typeof id!=='string'||id===key||key.length>=8&&id.includes(key))continue;
   const name=p.kind==='gemini'?id.replace(/^models\//,''):id;
   if(validModelName(name)&&!(p.kind==='gemini'&&name.includes('/'))){
    names.add(name);
    hints.set(name,discover(p,row));
   }
  }
  count+=rows.length;
  if(workspace){
   const total=body.output.total;
   if(!Number.isSafeInteger(total)||total<0||!rows.length&&count<total)throw Error('业务空间目录分页不完整。');
   cursor=count<total?String(seen.size+1):'';
  }else if(p.kind==='gemini')cursor=body.nextPageToken??'';
  else if(body.has_more===true){
   cursor=body.last_id;
   if(!cursor)throw Error('目录缺少下一页游标。');
  }else cursor='';
  if(typeof cursor!=='string')throw Error('目录分页格式无效。');
 }while(cursor);
 return [...names].sort();
}
export function newModels(existing:Model[],next:number,p:Provider,names:string[],hints=new Map<string,Discovery>()){
 const connection:ModelConnection={kind:p.kind,endpoint:p.endpoint};
 const used=new Set(existing.filter(m=>m.connection?.kind===p.kind&&m.connection.endpoint?.replace(/\/+$/,'')===p.endpoint).map(m=>m.name));
 let id=Math.max(next,...existing.map(m=>m.id+1));
 return [...new Set(names)].filter(name=>!used.has(name)).map((name):Model=>{
  const info=hints.get(name)??{inputs:[],outputs:[],tasks:[],features:[]};
  return {id:id++,provider:p.name,name,connection,enabled:false,...info};
 });
}

// Only backfill explicitly empty, inactive imports. Never change a routed model
// or overwrite the administrator's own task selection, prices or context limit.
export function pendingImports(models:Model[],p:Provider,hints:Map<string,Discovery>){
 return models.filter(m=>m.provider===p.name&&m.connection?.kind===p.kind&&
  m.connection.endpoint?.replace(/\/+$/,'')===p.endpoint&&!m.enabled&&
  m.tasks?.length===0&&!m.inputs?.length&&!m.outputs?.length&&!m.features?.length&&
  !m.mediaBilling&&!!hints.get(m.name)?.tasks.length);
}
export function backfillModels(models:Model[],p:Provider,names:string[],hints:Map<string,Discovery>){
 const selected=new Set(names);
 return pendingImports(models,p,hints).filter(m=>selected.has(m.name)).map(m=>{
  const info=hints.get(m.name)!;
  return {...m,...info,contextWindow:m.contextWindow??info.contextWindow};
 });
}

// Embedding and reranking are independently usable without a text or media route.
export function memoryModel(m:Model){
 return providerFor(m)?.kind==='cloud-compatible'&&validModelName(m.name)&&validCapabilities(m)&&
  !!m.tasks?.some(t=>t==='embedding'||t==='rerank');
}
