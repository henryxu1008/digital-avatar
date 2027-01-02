import {z} from '@hono/zod-openapi';
import {bankQuestionSchema,quizTypes} from './question-types.ts';
import {fileInfoSchema} from './resource-files.ts';

const text=(n:number)=>z.string().trim().min(1).max(n).refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const name=text(512).refine(v=>!['__proto__','constructor','prototype'].includes(v));
const version=z.int().positive().max(2147483647);
const tag=z.string().max(160).refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
export const editionInput=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('quiz'),question:bankQuestionSchema}),
 z.strictObject({kind:z.literal('faq'),question:text(300),answer:text(2000),enabled:z.boolean(),scope:z.enum(['course','class']),tags:z.array(text(30)).max(10)}),
 z.strictObject({kind:z.literal('material'),name,book:tag,chapter:tag,fileId:z.uuid(),text:text(100000)}),
]);
const day=z.union([z.iso.date(),z.literal('')]);
const reminder=z.enum(['开课','结课']);
export const coursePlan=z.strictObject({
 revision:version,start:day,end:day,muted:z.array(reminder).max(2),
 snoozed:z.strictObject({kind:reminder,date:z.iso.date(),until:z.iso.date()}).optional()
});
const planChange=coursePlan.extend({revision:z.int().nonnegative(),courseId:version});
const planInput=z.strictObject({kind:z.literal('plan'),changes:z.array(planChange).min(1).max(100)});
const requestIds=z.array(z.uuid()).min(1).max(1000);
export const qaRequestBody=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('submit'),turnId:z.uuid(),question:text(300)}),
 z.strictObject({action:z.literal('withdraw'),id:z.uuid()}),
 z.strictObject({action:z.literal('handle'),ids:requestIds}),
]);
export type QARequestBody=z.infer<typeof qaRequestBody>;
export const qaRequestPage=z.strictObject({courseId:version,canShare:z.boolean(),next:z.uuid().optional(),items:z.array(z.strictObject({
 id:z.uuid(),courseId:version,question:text(300),createdAt:z.iso.datetime(),peer:z.uuid().optional(),
 turnId:z.uuid().optional(),handledAt:z.iso.datetime().optional(),
 published:z.strictObject({id:z.string().min(1),version,question:z.string().min(1),answer:z.string().optional()}).optional(),
}))});
export const editionBody=z.strictObject({
 id:z.union([z.string().regex(/^teacher-[a-z0-9-]{36}$/),z.literal('teaching-plan')]),expected:z.int().nonnegative(),remove:z.boolean(),
 targets:z.array(z.strictObject({courseId:version,rosterVersion:version,bankVersion:version})).min(1).max(100),
 content:z.union([editionInput,planInput]),
 withdraw:z.array(version).max(100).optional(),resolve:requestIds.optional(),
 teacherTask:z.strictObject({courseId:version,operation:z.uuid(),index:z.int().nonnegative().max(99)}).optional(),
});
export const editionReceipt=z.strictObject({id:z.string(),requestId:z.uuid(),version,removed:z.boolean()});
const bankLabel=z.strictObject({kind:z.literal('bank-label'),question:z.string(),point:z.string(),type:z.enum(quizTypes),
 assignmentEnabled:z.boolean(),selfTestEnabled:z.boolean()});
export const editionRow=z.strictObject({
 id:z.string(),version,author:z.string(),createdAt:z.string(),readOnly:z.literal(true).optional(),content:z.union([editionInput,bankLabel]),
 file:fileInfoSchema.optional(),targets:z.array(version),
 history:z.array(z.object({version,updatedAt:z.string(),updatedBy:z.string(),question:z.string(),answer:z.string(),enabled:z.boolean(),tags:z.array(z.string())})).optional(),
});
export const editionPage=z.strictObject({items:z.array(editionRow),next:z.string().optional(),bankVersion:version});
export const reviewStep=z.strictObject({step:z.enum(['start','finish']),expected:z.int().nonnegative(),
 source:z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('quiz'),id:text(128),version,attempt:version}),
  z.strictObject({kind:z.literal('work'),id:version,item:text(128),revision:version})
 ])});
export const reviewed=z.strictObject({id:text(256),revision:version,startedAt:z.iso.datetime(),reviewedAt:z.iso.datetime().optional()});
export const reviews=z.strictObject({courseId:version,items:z.array(reviewed)});
export type ReviewStep=z.infer<typeof reviewStep>;
export type EditionContent=z.infer<typeof editionInput>;
export type EditionRow=z.infer<typeof editionRow>;
export type EditionBody=z.infer<typeof editionBody>;
