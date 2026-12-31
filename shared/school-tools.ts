import {z} from '@hono/zod-openapi';
import {text} from './graph-schemas.ts';
export const toolsPath='/school-tools';
const role=z.enum(['学生端','教师端']),id=z.uuid(),revision=z.int().min(1).max(2147483647);
const expectedRevision=z.int().min(0).max(2147483646);
const tool=text.regex(/^[-a-zA-Z0-9_.]{1,128}$/),serviceId=text.regex(/^mcp-[0-9a-f-]{36}$/);
export const toolPin=z.strictObject({serviceId,toolName:tool,revision});
const mcp=z.strictObject({
 id:serviceId,name:text.trim().min(1).max(80),endpoint:text.max(2048).refine(value=>{
  try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash}
  catch{return false}
 }),enabled:z.boolean(),tools:z.array(z.strictObject({
  name:tool,description:text.max(500),inputSchema:z.record(z.string(),z.unknown()).refine(s=>s.type==='object'),
  enabled:z.boolean(),roles:z.array(role).max(2),readOnly:z.boolean(),
 })).max(100).refine(t=>new Set(t.map(v=>v.name)).size===t.length),
});
const marker=text.refine(v=>!/^skill-asset:v1:[a-f0-9]{64}$/.test(v));
const file=z.strictObject({path:text.max(180),encoding:z.enum(['utf8','base64']),content:marker});
const field=z.strictObject({name:text.regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/),type:z.enum(['string','number','boolean']),required:z.boolean()});
const draft=z.strictObject({
 name:text.trim().min(1).max(80),category:text.max(40),desc:text.max(500),instruction:text.max(4000),
 sample:text.max(4000),roles:z.array(z.enum(['教师','学生'])).max(2),model:text.max(255),kind:z.int().min(0).max(100),
 param:text.max(40),paramType:z.enum(['string','number','boolean']),extras:z.array(file).max(99),slug:text.max(80).optional(),
 main:file.optional(),fields:z.array(field).max(20).optional(),schema:text.max(10000).optional(),
});
const version=z.strictObject({n:revision,note:text.max(500),date:text,data:draft});
const categories=z.array(z.strictObject({name:text.trim().min(1).max(40),enabled:z.boolean()})).min(1).max(100)
 .refine(rows=>new Set(rows.map(r=>r.name.toLowerCase())).size===rows.length);
const skillId=text.regex(/^builtin-[0-9a-f-]{36}$/).refine(v=>id.safeParse(v.slice(8)).success);
const record=z.strictObject({id,actorId:text,origin:z.enum(['admin','avatar']).optional(),time:text,ref:toolPin,durationMs:z.int().nonnegative(),status:z.enum(['成功','失败'])});
export const toolsData=z.strictObject({
 services:z.array(mcp.extend({revision,updatedAt:text})),records:z.array(record),
 entries:z.array(z.strictObject({id:skillId,revision,data:draft,history:z.array(version),draft:z.boolean(),off:z.boolean(),updated:text})),
 categories:categories.optional(),categoryRevision:expectedRevision,
});
export const toolInput=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('mcp'),expectedRevision,service:mcp}),
 z.strictObject({kind:z.literal('test'),ref:toolPin,avatarId:id.optional(),status:z.enum(['成功','失败']),durationMs:z.int().nonnegative()}),
 z.strictObject({kind:z.literal('categories'),expectedRevision,categories}),
 z.strictObject({kind:z.literal('skill'),expectedRevision,id:skillId,action:z.enum(['draft','publish','disable','enable','discard','delete']),
  data:draft.optional(),note:text.max(500).optional(),fileId:id.optional()}),
]);
export const toolAck=z.strictObject({requestId:id,revision});
export type ToolInput=z.infer<typeof toolInput>;
export type ToolData=z.infer<typeof toolsData>;
export type McpPin=z.infer<typeof toolPin>;
