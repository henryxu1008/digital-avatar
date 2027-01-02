import {createHash} from 'node:crypto';
import {enforceRoute} from './workspace-settings.mjs';
const fail=(status,message)=>Object.assign(Error(message),{status});
const validRate=value=>typeof value==='string'&&/^\d{1,4}(?:\.\d{1,4})?$/.test(value)&&Number(value)>0;
const issuer=actor=>createHash('sha256').update(actor.iss).digest('hex');
const configuredVision=r=>r?.capabilityRoutes?.vision?.length?r.capabilityRoutes.vision:
 r?.smartRouting?.enabled&&r.smartRouting.vision?.length?r.smartRouting.vision:undefined;

// The administrator's published editor is the authoritative capability
// declaration. Missing legacy metadata is never treated as vision support.
// Every live slot must still match the exact name and point-price snapshot.
export function authorizeVisionRoute(index,actor,request,config){
 if(!['学生端','教师端'].includes(actor.role)||request.courseId!==undefined||request.service||request.serviceId)
  throw fail(403,'当前仅开放师生普通私聊图片理解。');
 const id=request.modelId,r=index?.routing,order=configuredVision(r);
 // Apply existing user/sensitive-data protections. An explicit vision
 // capability list takes precedence over a general text-only scene pin.
 const path=order?{...index,routing:{...r,automaticRouting:true}}:index;
 const route=enforceRoute(path,actor,{action:'course-ai-chat',scene:'通用对话',modelId:id,revision:request.revision});
 if(order&&!order.includes(id))throw fail(409,'图片理解模型路由已更新，请重新选择。');
 const model=index?.editor?.find(m=>m.id===id);
 if(!index?.ids?.includes(id)||!config?.enabled||config.managedIssuer!==issuer(actor)||!config.managedFingerprint||
  !model?.enabled||model.name!==config.model||model.pointRates?.inputRate!==config.inputRate||model.pointRates?.outputRate!==config.outputRate||
  !model.inputs?.includes('image')||!model.inputs.includes('text')||!model.outputs?.includes('text')||
  (model.tasks&&!model.tasks.includes('chat'))||!validRate(config.inputRate)||!validRate(config.outputRate)||
  !['cloud-compatible','anthropic','gemini'].includes(config.kind)||!config.secret||
  (request.revision!==undefined&&request.revision!==config.revision))
  throw fail(409,'暂无匹配的已发布图片理解模型，请核对能力和积分费率。');
 return {...route,workspaceRevision:index.revision,scene:'通用对话',modality:'image',route:order?'capability':route?.route||'automatic',
  modelId:id,modelRevision:config.revision};
}

export async function availableVisionModels(actor,db){
 const raw=await db(['GET','platform-models:v1:'+issuer(actor)]),index=raw&&JSON.parse(raw);
 if(!index?.ids?.length)return [];
 const order=configuredVision(index.routing)??index.ids;
 const ids=[...new Set(order)].filter(id=>index.ids.includes(id));
 const configs=await Promise.all(ids.map(async id=>{
  const raw=await db(['GET','course-ai:config:'+id]),config=raw&&JSON.parse(raw);
  try{
   authorizeVisionRoute(index,actor,{modelId:id},config);
   return {modelId:id,model:config.model,revision:config.revision,inputRate:config.inputRate,outputRate:config.outputRate};
  }catch(e){if(e.status===403||e.status===409)return null;throw e}
 }));
 return configs.filter(Boolean);
}
