import {z} from '@hono/zod-openapi';
import {agentEventSchema,agentInputSchema} from './agent-api.ts';
const id=z.uuid();
const revision=z.int().positive();
const text=z.string().refine(s=>!s.includes('\0'));
export const studioGroundedSchema=z.strictObject({
 id,modelId:revision,revision,goal:text.trim().min(1).max(300),
 kind:z.enum(['自测题','记忆闪卡']),count:revision.max(20),agent:agentInputSchema,
});
export type StudioGrounded=z.infer<typeof studioGroundedSchema>;
const status=z.enum(['待复习','复习中','已掌握']);
const citation=z.strictObject({
 title:text.max(250),location:text.max(300),quote:text.max(1024),
 resourceId:id.optional(),revision:revision.optional(),
});
const browserCitation=citation.omit({resourceId:true,revision:true});
const work=z.strictObject({
 title:text.trim().min(1).max(160),template:text.trim().min(1).max(300),
 body:text.trim().min(1).max(500000),
});
export const browserStudioSchema=work.extend({
 kind:z.literal('browser'),sourceId:text.trim().min(1).max(200),citations:z.array(browserCitation).max(512),
 materials:z.array(text.trim().min(1).max(250)).max(128),
}).openapi('BrowserStudio');
export type BrowserStudio=z.infer<typeof browserStudioSchema>;
export const studioArchiveInputSchema=z.discriminatedUnion('kind',[
 browserStudioSchema,
 work.extend({kind:z.literal('manual'),workId:id.optional(),expectedRevision:z.int().nonnegative(),batchId:id.optional()}),
 z.strictObject({kind:z.literal('review'),workId:id,revision,status,expectedRevision:z.int().nonnegative()}),
]).openapi('StudioArchiveInput');
export type StudioArchiveInput=z.infer<typeof studioArchiveInputSchema>;
export type StudioArchiveCommand={kind:'studioArchive';body:StudioArchiveInput};
export const studioArchiveReceiptSchema=z.strictObject({
 requestId:id,workId:id,revision,reviewRevision:revision.optional(),
}).openapi('StudioArchiveReceipt');
export type StudioArchiveReceipt=z.infer<typeof studioArchiveReceiptSchema>;
const entry=z.strictObject({
 id,origin:z.enum(['manual','browser','batch']),title:z.string(),revision:z.int().nonnegative(),
 updatedAt:z.iso.datetime(),status:status.optional(),reviewRevision:revision.optional(),batchId:id.optional(),
 progress:z.strictObject({state:z.enum(['waiting','running','failed','completed']),saved:z.int().nonnegative(),
  count:revision,attempt:z.int().nonnegative(),digest:z.string(),error:z.string().optional()}).optional(),
});
export type StudioEntry=z.infer<typeof entry>;
export const studioPageSchema=z.strictObject({items:z.array(entry),more:z.boolean()}).openapi('StudioPage');
export const studioDetailSchema=entry.extend({
 template:z.string(),body:z.string(),citations:z.array(citation),latest:z.int().nonnegative(),
 events:z.array(z.object({type:z.string(),step:z.int(),at:z.number()})),tools:z.array(agentEventSchema),
}).openapi('StudioDetail');
export type StudioDetail=z.infer<typeof studioDetailSchema>;
export const studioPath=(id:number)=>'/courses/'+id+'/studio';
