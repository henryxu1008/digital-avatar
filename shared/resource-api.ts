import {z} from '@hono/zod-openapi';
import {text,count,id} from './graph-schemas.ts';
import {resourceFileInfoSchema} from './resource-files.ts';
import {parseStatusSchema,fragmentSchema} from './resource-search.ts';

export const resourcePath='/resources';
export const resourceKindSchema=z.enum(['knowledge','skill','note','voice','workspace','officialAvatar']);
const revision=id.max(2147483646);
export const resourcePinSchema=z.strictObject({resourceId:z.uuid(),revision});
const links=z.array(resourcePinSchema).max(100).refine(items=>new Set(items.map(i=>i.resourceId)).size===items.length);
const fields={
 kind:resourceKindSchema,title:text.trim().min(1).max(120),text:text.trim().max(100000),
 indexed:z.boolean(),published:z.boolean(),links,fileId:z.uuid().optional(),
 library:z.strictObject({libraryId:z.uuid(),revision}).optional(),runId:z.uuid().optional(),
};
export const resourceInputSchema=z.strictObject({...fields,resourceId:z.uuid().optional(),expectedRevision:count.max(2147483646)})
 .refine(v=>!!v.resourceId===(v.expectedRevision>0)).openapi('ResourceInput');
export const resourceSchema=z.strictObject({
 ...fields,resourceId:z.uuid(),revision:id,canEdit:z.boolean(),available:z.boolean(),archived:z.boolean(),
 status:parseStatusSchema,parser:z.string(),fragmentCount:count,updatedAt:z.iso.datetime({offset:true}),
 file:resourceFileInfoSchema.optional(),indexedAt:z.iso.datetime({offset:true}).optional(),
}).openapi('SchoolResource');
const page={page:id,pageSize:id,total:count};
export const resourceListSchema=z.strictObject({...page,items:z.array(resourceSchema)}).openapi('SchoolResources');
export const fragmentsSchema=z.strictObject({...page,items:z.array(fragmentSchema)}).openapi('ResourceFragments');
export const mountInputSchema=z.strictObject({avatarRevision:revision,expectedRevision:count.max(2147483646),links}).openapi('MountInput');
export const mountsSchema=z.strictObject({
 avatarId:z.uuid(),avatarRevision:id,revision:count,links,unavailable:count,
}).openapi('AvatarResources');
export const resourceReceiptSchema=z.strictObject({
 requestId:z.uuid(),resourceId:z.uuid(),revision:id,
}).openapi('ResourceReceipt');
export const resourceStateSchema=z.strictObject({expectedRevision:revision}).openapi('ResourceState');
export const resourceCommandSchema=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('resource'),body:resourceInputSchema}),
 z.strictObject({kind:z.literal('resourceArchive'),resourceId:z.uuid(),body:resourceStateSchema}),
 z.strictObject({kind:z.literal('resourceRestore'),resourceId:z.uuid(),body:resourceStateSchema}),
 z.strictObject({kind:z.literal('mount'),avatarId:z.uuid(),body:mountInputSchema}),
]);
export type ResourceKind=z.infer<typeof resourceKindSchema>;
export type ResourcePin=z.infer<typeof resourcePinSchema>;
export type Resource=z.infer<typeof resourceSchema>;
export type ResourceInput=z.infer<typeof resourceInputSchema>;
export type ResourceList=z.infer<typeof resourceListSchema>;
export type Fragments=z.infer<typeof fragmentsSchema>;
export type Mounts=z.infer<typeof mountsSchema>;
export type MountInput=z.infer<typeof mountInputSchema>;
export type ResourceCommand=z.infer<typeof resourceCommandSchema>;
export type ResourceReceipt=z.infer<typeof resourceReceiptSchema>;
