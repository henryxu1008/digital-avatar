import {z} from 'zod';
import {runtimeConfigFor,runtimeIssues,catalogRuntimeValues,sameRuntimeValues} from '../src/runtime-settings.ts';

const fail=(status,message)=>Object.assign(Error(message),{status});
const id=z.int().positive(),ids=z.array(id).max(1000);
const price=z.strictObject({input:z.number().nonnegative().optional(),output:z.number().nonnegative().optional()});
const scenes=z.enum(['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺','通用对话']);
const routingSchema=z.strictObject({
 defaultModelId:id.optional(),scenes:z.partialRecord(scenes,id),
 localEndpoints:z.strictObject({}),sensitiveCourseIds:ids,allowedUserIds:z.array(z.string().min(1).max(128)).max(5000),
 restrictUsers:z.boolean(),allowCourseWebSearch:z.boolean().optional(),updatedAt:z.string().optional(),
 automaticRouting:z.boolean().optional(),courseModels:z.record(z.string().regex(/^[1-9]\d*$/),id).optional(),
 productModels:z.record(z.string().regex(/^[\w.:-]{1,220}$/),id).optional(),
 smartRouting:z.strictObject({enabled:z.boolean(),general:ids,reasoning:ids,vision:ids,
  preferLowCost:z.boolean().optional(),prices:z.record(z.string().regex(/^[1-9]\d*$/),price).optional()}).optional(),
 capabilityRoutes:z.partialRecord(z.enum(['vision','image-generation','speech-synthesis','video-generation']),ids).optional(),
 failover:z.strictObject({enabled:z.boolean(),modelIds:ids,platformProducts:z.boolean(),
  timeoutSeconds:z.union([z.literal(15),z.literal(30),z.literal(60)])}).optional()
});

export function verifyRouting(routing,available){
 if(!routing)return;
 const check=routingSchema.safeParse(routing);
 if(!check.success)throw fail(400,'场景路由格式无效。');
 const r=check.data;
 const referenced=[r.defaultModelId,...Object.values(r.scenes),...Object.values(r.courseModels??{}),
  ...Object.values(r.productModels??{}),...(r.failover?.modelIds??[]),...(r.smartRouting?.general??[]),
  ...(r.smartRouting?.reasoning??[]),...(r.smartRouting?.vision??[]),...Object.values(r.capabilityRoutes??{}).flat()];
 if(r.restrictUsers&&!r.allowedUserIds.length||r.failover?.enabled&&!r.failover.modelIds.length||
  referenced.some(x=>x!==undefined&&!available.includes(x)))throw fail(409,'路由引用的模型或授权已失效，请先核对。');
}

// Compare every value read while preparing the publication, including
// credentials and disabled slots. No writes occur before the last comparison.
const publishScript=`-- upstream-catalog-v1
local n = #KEYS
for i=1,n do
 if (redis.call('GET',KEYS[i]) or '') ~= ARGV[i] then return 0 end
end
for i=1,n do
 if ARGV[n+i] ~= '' then redis.call('SET',KEYS[i],ARGV[n+i]) end
end
return 1`;
export async function publishCatalog(db,before,writes){
 const keys=[...before.keys()];
 if([...writes.keys()].some(k=>!before.has(k)))throw Error('missing catalog precondition');
 const saved=await db(['EVAL',publishScript,keys.length,...keys,...keys.map(k=>before.get(k)??''),...keys.map(k=>writes.get(k)??'')]);
 if(Number(saved)!==1)throw fail(409,'配置已在其他设备更新，请重新加载后核对。');
}

export function authorizedRouting(index,actor){
 const r=index?.routing;
 if(!r||actor.role==='管理端')return r;
 const allowed=new Set(actor.courseIds??[]);
 return {...r,allowedUserIds:r.allowedUserIds.includes(actor.sub)?[actor.sub]:[],
  sensitiveCourseIds:r.sensitiveCourseIds.filter(id=>allowed.has(id)),
  courseModels:Object.fromEntries(Object.entries(r.courseModels??{}).filter(([k])=>allowed.has(+k))),
  productModels:{}};
}

export function enforceRoute(index,actor,b){
 const r=index?.routing;
 if(!r||actor.role==='管理端')return;
 if(r.restrictUsers&&!r.allowedUserIds.includes(actor.sub))throw fail(403,'未列入模型调用白名单。');
 if(b.courseId&&r.sensitiveCourseIds.includes(b.courseId))throw fail(403,'敏感课程不可使用远程模型。');
 const pin=r.courseModels?.[b.courseId]??r.productModels?.[b.serviceId??b.service?.id];
 const supplied=scenes.safeParse(b.scene??b.mode);
 const scene=b.action==='general-ai-chat'?'通用对话':supplied.success?supplied.data:b.action==='course-ai-chat'?'课堂答疑':undefined;
 const fixed=pin??(!r.automaticRouting&&scene?(r.scenes[scene]??r.defaultModelId):undefined);
 if(fixed!==undefined&&fixed!==b.modelId&&!(r.failover?.enabled&&r.failover.modelIds.includes(b.modelId)))
  throw fail(409,'当前场景的模型分配已更新，请刷新后重试。');
 if(!Number.isSafeInteger(b.modelId))return;
 return {workspaceRevision:index.revision,modelId:b.modelId,modelRevision:b.revision,scene,
  route:fixed!==undefined&&b.modelId!==fixed?'failover':pin!==undefined?'pinned':
   r.automaticRouting?'automatic':scene&&r.scenes[scene]!==undefined?'scene':'default'};
}

export function nextRuntime(previous,input,actor){
 const c=runtimeConfigFor(previous);
 if(!input||input.version!==c.activeVersion+1||!input.values||runtimeIssues(input.values).length||
  typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>200)throw fail(400,'运行配置无效。');
 const values=catalogRuntimeValues(input.values);
 if(input.rollbackFrom!==undefined&&!c.versions.some(v=>v.version===input.rollbackFrom&&sameRuntimeValues(v.values,values)))
  throw fail(409,'回滚版本与配置不匹配。');
 const row={version:input.version,values,reason:input.reason.trim(),actorId:actor.sub,time:new Date().toISOString(),
  ...(input.rollbackFrom!==undefined?{rollbackFrom:input.rollbackFrom}:{})};
 return {activeVersion:row.version,versions:[row,...c.versions]};
}

const names=z.array(z.string().max(60)).max(30).optional();
const values=z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/),z.union([z.number(),z.boolean(),z.string().max(80)]));
const editorModel=z.strictObject({
 id,provider:z.string().max(120),name:z.string().min(1).max(150),enabled:z.boolean(),
 tasks:names,inputs:names,outputs:names,features:names,contextWindow:id.optional(),
 pointRates:z.strictObject({inputRate:z.string(),outputRate:z.string()}).optional(),
 pricingMethod:z.enum(['auto','manual']).optional(),providerCosts:values.optional(),pricingCalculator:values.optional(),
 connection:z.strictObject({kind:z.string(),endpoint:z.string().optional(),region:z.string().optional(),
  transport:z.enum(['direct','proxy']).optional()}).optional()
});

// Store editable text catalog metadata, including disabled entries, without
// turning the public model lookup into a source of operator credentials.
export function validateEditor(editor,models,providers){
 if(editor===undefined)return;
 const checked=z.array(editorModel).max(1000).safeParse(editor);
 const active=new Map(models.map(m=>[m.id,m]));
 if(!checked.success||new Set(editor.map(m=>m.id)).size!==editor.length)throw fail(400,'当前目录包含无法正式发布的模型字段。');
 for(const m of checked.data){
  const live=active.get(m.id);
  if(m.enabled!==!!live||live&&(live.name!==m.name||live.provider!==m.provider||
   live.inputRate!==m.pointRates?.inputRate||live.outputRate!==m.pointRates?.outputRate))throw fail(400,'模型配置与发布目录不一致。');
  if(m.connection&&!providers.some(p=>p.name===m.provider&&p.kind===m.connection.kind&&p.endpoint===m.connection.endpoint?.replace(/\/+$/,'')))
   throw fail(400,'请使用服务端已登记的模型地址。');
  active.delete(m.id);
 }
 if(active.size)throw fail(400,'发布目录包含未核对的模型。');
 return checked.data;
}
