import type {ModelConnection} from './model-connection';
import {discover} from './provider-metadata.ts';
import type {Discovery} from './provider-metadata';
import type {Model} from './identity';
import {validModelName} from './model-connection.ts';

export type Provider={region?:'cn-beijing'|'ap-southeast-1';name:string;endpoint:string;kind:'cloud-compatible'|'anthropic'|'gemini'};
const compatible=(name:string,endpoint:string):Provider=>({name,endpoint,kind:'cloud-compatible'});
export const providers:Provider[]=[
 compatible('OpenAI','https://api.openai.com/v1'),
 {name:'Anthropic',endpoint:'https://api.anthropic.com/v1',kind:'anthropic'},
 {name:'Google Gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta',kind:'gemini'},
 compatible('DeepSeek','https://api.deepseek.com/v1'),
 {...compatible('阿里云百炼（北京）','https://dashscope.aliyuncs.com/compatible-mode/v1'),region:'cn-beijing'},
 {...compatible('阿里云百炼（新加坡）','https://dashscope-intl.aliyuncs.com/compatible-mode/v1'),region:'ap-southeast-1'},
 compatible('月之暗面 Kimi','https://api.moonshot.cn/v1'),
 compatible('智谱 GLM','https://open.bigmodel.cn/api/paas/v4'),
 compatible('火山方舟','https://ark.cn-beijing.volces.com/api/v3'),
 compatible('硅基流动','https://api.siliconflow.cn/v1'),
 compatible('Mistral','https://api.mistral.ai/v1'),
 compatible('xAI','https://api.x.ai/v1'),
 compatible('OpenRouter','https://openrouter.ai/api/v1')
];

// Never attach credentials to the serializable store, audit records or form values.
const keys=new Map<string,string>();
const spaces=new Map<string,string>();
export function workspaceFor(owner:string,p:Provider){return spaces.get(slot(owner,p))||''}
const slot=(owner:string,p:Provider)=>JSON.stringify([owner,p.name,p.kind,p.endpoint]);
export function configureProvider(owner:string,p:Provider,value:string,workspace=''){
 if(workspace&&(!p.region||!(/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/i.test(workspace))))throw Error('请检查业务空间 ID。');
 const id=slot(owner,p);
 if(workspace&&value.trim())spaces.set(id,workspace);else spaces.delete(id);
 if(value.trim())keys.set(id,value.trim());else keys.delete(id);
}
export function clearProviderKeys(){keys.clear();spaces.clear()}
export function providerKey(owner:string,m?:Model,media=false){
 const c=media?m?.mediaBilling:m?.connection;
 const p=providers.find(p=>p.name===m?.provider&&p.endpoint===c?.endpoint?.replace(/\/+$/,'')&&
  (media?m?.mediaBilling?.scope==='external':p.kind===m?.connection?.kind));
 return p?keys.get(slot(owner,p))||'':'';
}
export function hasProviderKey(owner:string,p:Provider){return keys.has(slot(owner,p))}
export function parseNames(raw:string,p:Provider){
 const names=[...new Set(raw.split(/[\s,，]+/).filter(Boolean))];
 if(names.some(n=>!validModelName(n)||p.kind==='gemini'&&n.includes('/')))throw Error('请检查模型 ID，可用逗号或换行分隔。');
 return names;
}
export async function listModels(owner:string,p:Provider,signal:AbortSignal,hints=new Map<string,Discovery>()){
 const key=keys.get(slot(owner,p));
 if(!key)throw Error('请先设置密钥。');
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
  let res;
  try{res=await fetch(url,{headers,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal})}
  catch{throw Error('目录请求失败，请检查网络或浏览器跨域限制，可手动填写模型 ID。')}
  if([401,403].includes(res.status))throw Error('密钥无效或没有目录权限，请检查账号和区域。');
  if(!res.ok)throw Error('目录请求失败（'+res.status+'），可手动填写模型 ID。');
  const body=await res.json().catch(()=>null);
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
