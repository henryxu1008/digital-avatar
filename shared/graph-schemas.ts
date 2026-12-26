import {z} from '@hono/zod-openapi';

export const count=z.int().nonnegative().max(2147483647),id=count.positive();
export const text=z.string().refine(v=>!/[\u0000\ud800-\udfff]/u.test(v));
export const key=text.min(1).max(128).refine(v=>v.trim()===v);
export const entity={id:key,name:text.trim().min(1).max(100),description:text.trim().max(500)};
export const relations=z.array(z.strictObject({
  id:key,source:key,target:key,relation:z.enum(['先修','依赖']),
 })).max(5000);
export const versionPage={
 page:id,pageSize:id,total:count,
 items:z.array(z.strictObject({
  revision:id,createdAt:z.iso.datetime({offset:true}),author:text,entityCount:count,relationCount:count,restoredFrom:id.optional(),
 })),
};
