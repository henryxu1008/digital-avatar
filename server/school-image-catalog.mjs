import {createHash} from 'node:crypto';
import {bailianMediaSupported} from './bailian-media.mjs';
import providers from './providers.json' with {type:'json'};

const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=(status,message)=>Object.assign(Error(message),{status});
const keyFor=issuer=>'platform-models:v1:'+hash(issuer);
export async function publishedImages({request,actor,prior,readSlot,providerSlot,validRate}){
 const rows=request.imageModels;
 if(rows===undefined&&!prior.imageModels?.length)return [];
 if(!Array.isArray(rows)||rows.length>1000||!Number.isSafeInteger(request.expectedRevision)||!Array.isArray(request.editor))
  throw fail(409,'请从最新正式模型目录同时发布图片配置。');
 const seen=new Set(),result=[];
 for(const m of rows){
  const provider=providers.find(p=>p.name===m?.provider&&p.region&&p.kind==='cloud-compatible');
  if(!m||Object.keys(m).some(k=>!['id','provider','name','task','rate','roles'].includes(k))||!provider||
    !Number.isSafeInteger(m.id)||m.id<1||seen.has(m.id)||request.models.some(t=>t.id===m.id)||m.task!=='image-generation'||
    !bailianMediaSupported(m.name,m.task)||!validRate(m.rate)||!Array.isArray(m.roles)||!m.roles.length||
    new Set(m.roles).size!==m.roles.length||m.roles.some(r=>!['教师端','学生端'].includes(r)))
   throw fail(400,'正式生图必须使用已登记的百炼模型、单张费率与明确的师生用途。');
  seen.add(m.id);
  const raw=await readSlot(providerSlot(actor,provider));
  if(!raw||!JSON.parse(raw).workspace||!JSON.parse(raw).secret)throw fail(409,'百炼业务空间或服务端凭据未就绪。');
  const descriptor={id:m.id,provider:m.provider,name:m.name,task:m.task,rate:m.rate,roles:[...m.roles].sort(),owner:actor.sub,providerBinding:hash(raw)};
  const old=prior.imageModels?.find(x=>x.id===m.id),{revision,...previous}=old??{};
  result.push({...descriptor,revision:revision&&JSON.stringify(previous)===JSON.stringify(descriptor)?revision:request.expectedRevision+1});
 }
 return result;
}
function allowed(index,actor,row){
 // The image-capability route, not an unrelated default text slot, selects
 // image generation in ordinary private chat. Absence grants no capability.
 const r=index?.routing;
 return ['教师端','学生端'].includes(actor.role)&&!!row&&row.roles?.includes(actor.role)&&
  !!r?.capabilityRoutes?.['image-generation']?.includes(row.id)&&
  (!r.restrictUsers||r.allowedUserIds?.includes(actor.sub));
}
export function imageCatalogAccess({env,db,actor,providerSlot,resolveCredential}){
 const catalogKey=keyFor(actor.iss);
 async function read(){const raw=await db(['GET',catalogKey]);return {raw,index:raw?JSON.parse(raw):null}}
 async function binding(m){
  const p=providers.find(p=>p.name===m.provider&&p.region);if(!p)return;
  const key=providerSlot({iss:actor.iss,sub:m.owner},p),value=await db(['GET',key]);
  if(value&&hash(value)===m.providerBinding)return {key,value};
 }
 return {
  async list(){
   if(!env.SCHOOL_OIDC_ISSUER||!['教师端','学生端'].includes(actor.role))return [];
   const {index}=await read(),result=[];
   // The configured capability route is ordered. The first authorized
   // usable image entry is the UI's default, never the first row of the
   // physical model catalog. Do not silently add other image models.
   for(const id of index?.routing?.capabilityRoutes?.['image-generation']??[]){
    const m=index.imageModels?.find(x=>x.id===id);
    if(allowed(index,actor,m)&&await binding(m))
     result.push({modelId:m.id,revision:m.revision,model:m.name,imageRate:m.rate});
   }
   return result;
  },
  async resolve(modelId,revision){
   if(!env.SCHOOL_OIDC_ISSUER)throw fail(403,'此入口仅限正式校园私聊。');
   const {raw:catalogRaw,index}=await read(),m=index?.imageModels?.find(x=>x.id===modelId);
   if(!allowed(index,actor,m))throw fail(403,'当前账号没有此图片模型的使用授权。');
   if(m.revision!==revision)throw fail(409,'图片模型发布版本已变化。');
   const bound=await binding(m);if(!bound)throw fail(409,'图片模型服务凭据已更新，请重新发布。');
   const connection=await resolveCredential({...m,issuer:actor.iss},env,db,true);
   if(connection.binding!==m.providerBinding)throw fail(409,'图片模型服务凭据已更新。');
   return {...connection,modelId:m.id,model:m.name,revision:m.revision,provider:m.provider,rate:m.rate,
    catalogKey,catalogRaw,providerKey:bound.key,providerRaw:bound.value};
  }
 };
}
