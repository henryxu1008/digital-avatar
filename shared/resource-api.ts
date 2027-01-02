import {z} from '@hono/zod-openapi';
import {toolPin} from './school-tools.ts';
import {text,count,id} from './graph-schemas.ts';
import {resourceFileInfoSchema} from './resource-files.ts';
import {parseStatusSchema,fragmentSchema} from './resource-search.ts';

export const resourcePath='/resources';
export const resourceKindSchema=z.enum(['knowledge','skill','note','voice','workspace','officialAvatar']);
const revision=id.max(2147483646);
export const resourcePinSchema=z.strictObject({resourceId:z.uuid(),revision});
const links=z.array(resourcePinSchema).max(100).refine(items=>new Set(items.map(i=>i.resourceId)).size===items.length);
const section={courseId:id.optional(),material:text.trim().max(255).optional()};
// A teacher may save a separate, text-edited copy. The source proof itself
// is only written by the server after verifying the original task and receipt.
const studioOrigin={courseId:id.max(2147483647),taskId:z.uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/)};
const teacherDraftSchema=z.strictObject({title:z.string().trim().min(1).max(120),cards:z.array(z.strictObject({heading:z.string().trim().min(1).max(160),text:z.string().trim().min(1).max(6000)})).min(1).max(10)});
export const teacherStudioDraftInputSchema=z.strictObject({...studioOrigin,draft:teacherDraftSchema});
export type TeacherStudioDraftInput=z.infer<typeof teacherStudioDraftInputSchema>;
export const teacherStudioSourceSchema=z.strictObject({...studioOrigin,draftHash:z.string().regex(/^[a-f0-9]{64}$/)});
export type TeacherStudioSource=z.infer<typeof teacherStudioSourceSchema>;
export const teacherStudioKnowledgeInputSchema=teacherStudioDraftInputSchema.extend({
 draftRevision:revision,avatarId:z.uuid(),avatarRevision:revision,mountRevision:count.max(2147483646),
 library:z.strictObject({libraryId:z.uuid(),revision}),
}).openapi('TeacherStudioKnowledgeInput');
export type TeacherStudioKnowledgeInput=z.infer<typeof teacherStudioKnowledgeInputSchema>;
export const teacherStudioKnowledgeSourceSchema=teacherStudioSourceSchema.extend({draftRevision:revision});
export const studioNoteInputSchema=z.strictObject({...studioOrigin,draft:teacherDraftSchema.optional()}).openapi('StudioNoteInput');
export type StudioNoteInput=z.infer<typeof studioNoteInputSchema>;
const studioNoteSource=z.strictObject({
 taskId:z.uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/),teacherDraftHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 sources:z.array(z.strictObject({material:text.min(1).max(250),fileId:z.uuid(),
  labels:z.array(text.max(150)).max(20)})).min(1).max(12),
});
export const conversationNoteSource=z.strictObject({roomId:z.uuid(),seq:id.max(2147483646)});
export const courseDiscussionNoteSource=z.strictObject({discussionId:z.uuid(),revision,digest:z.string().regex(/^[a-f0-9]{64}$/)});
export const courseDiscussionNoteInput=z.strictObject({source:courseDiscussionNoteSource,expectedRevision:count.max(2147483646),content:text.trim().min(1).max(20000)});
export type CourseDiscussionNoteInput=z.infer<typeof courseDiscussionNoteInput>;
const privateMeta=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('note'),...section,book:text.trim().max(200).optional(),chapter:text.trim().max(200).optional(),
  files:z.array(resourceFileInfoSchema).max(5).optional(),studio:studioNoteSource.optional(),conversation:conversationNoteSource.optional(),courseDiscussion:courseDiscussionNoteSource.optional()}),
 z.strictObject({kind:z.literal('knowledge'),...section,source:z.enum(['手工文本','上传文件','学习笔记','课程资料','学习产物']),
  sourceId:z.uuid().optional(),officialEntry:text.min(1).max(256).optional(),enabled:z.boolean(),teacherStudio:teacherStudioKnowledgeSourceSchema.optional()}),
 z.strictObject({kind:z.literal('skill'),enabled:z.boolean(),roles:z.array(z.enum(['教师端','学生端'])).min(1).max(2).optional(),category:text.trim().max(80).optional(),
  fields:z.array(z.strictObject({name:text.regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/),type:z.enum(['string','number','boolean']),required:z.boolean()})).max(20),
  outputSchema:text.max(10000)}),
]);
const fields={
 privateMeta:privateMeta.optional(),
 kind:resourceKindSchema,title:text.trim().min(1).max(120),text:text.trim().max(100000),
 indexed:z.boolean(),published:z.boolean(),links,fileId:z.uuid().optional(),
 library:z.strictObject({libraryId:z.uuid(),revision}).optional(),runId:z.uuid().optional(),
};
export const freeReplySourceSchema=z.strictObject({roomId:z.uuid(),seq:id.max(2147483646),avatarId:z.uuid(),editedPrompt:z.string().trim().min(1).max(2000).optional()});
export type FreeReplySource=z.infer<typeof freeReplySourceSchema>;
export const resourceInputSchema=z.strictObject({...fields,noteReply:conversationNoteSource.optional(),freeReply:freeReplySourceSchema.optional(),resourceId:z.uuid().optional(),expectedRevision:count.max(2147483646)})
 .refine(v=>!!v.resourceId===(v.expectedRevision>0)).openapi('ResourceInput');
export const resourceSchema=z.strictObject({
 ...fields,resourceId:z.uuid(),revision:id,canEdit:z.boolean(),available:z.boolean(),archived:z.boolean(),
 status:parseStatusSchema,parser:z.string(),fragmentCount:count,updatedAt:z.iso.datetime({offset:true}),
 file:resourceFileInfoSchema.optional(),indexedAt:z.iso.datetime({offset:true}).optional(),
}).openapi('SchoolResource');
export const courseDiscussionNoteView=z.strictObject({courseId:id,source:courseDiscussionNoteSource,question:text,answer:text,note:resourceSchema.optional()});
export type CourseDiscussionNoteView=z.infer<typeof courseDiscussionNoteView>;
const page={page:id,pageSize:id,total:count};
export const resourceListSchema=z.strictObject({...page,items:z.array(resourceSchema)}).openapi('SchoolResources');
export const fragmentsSchema=z.strictObject({...page,items:z.array(fragmentSchema)}).openapi('ResourceFragments');
export const mountInputSchema=z.strictObject({avatarRevision:revision,expectedRevision:count.max(2147483646),links,mcp:z.array(toolPin).max(100).optional()}).openapi('MountInput');
export const mountsSchema=z.strictObject({
 avatarId:z.uuid(),avatarRevision:id,revision:count,links,unavailable:count,mcp:z.array(toolPin).max(100).optional(),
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
