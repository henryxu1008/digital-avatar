import {z} from '@hono/zod-openapi';

export const graphLimits={entities:1000,relations:5000,bindings:5000} as const;
export const graphLimitMessages={
 entities:'远程图谱最多包含 '+graphLimits.entities+' 个知识点。',
 relations:'远程图谱最多包含 '+graphLimits.relations+' 条关系。',
 bindings:'远程图谱最多绑定 '+graphLimits.bindings+' 道自测题。',
};
export function graphList<T extends z.ZodType>(item:T,field:keyof typeof graphLimits){
 return z.array(item).max(graphLimits[field],graphLimitMessages[field]);
}
export function withinBindingLimit(entities:{quiz?:{questionIds:string[]}}[]){
 return entities.reduce((sum,e)=>sum+(e.quiz?.questionIds.length??0),0)<=graphLimits.bindings;
}

export const count=z.int().nonnegative().max(2147483647),id=count.positive();
export const text=z.string().refine(v=>!/[\u0000\ud800-\udfff]/u.test(v));
export const key=text.min(1).max(128).refine(v=>v.trim()===v);
export const entity={id:key,name:text.trim().min(1).max(100),description:text.trim().max(500)};
export const relations=graphList(z.strictObject({
  id:key,source:key,target:key,relation:z.enum(['先修','依赖']),
 }),'relations');
export const versionPage={
 page:id,pageSize:id,total:count,
 items:z.array(z.strictObject({
  revision:id,createdAt:z.iso.datetime({offset:true}),author:text,entityCount:count,relationCount:count,restoredFrom:id.optional(),
 })),
};
