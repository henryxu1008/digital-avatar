import {z} from '@hono/zod-openapi';
const text=(n:number)=>z.string().trim().min(1).max(n).refine(v=>!/[\u0000\ud800-\udfff]/u.test(v));
const version=z.int().positive().max(2147483647),counter=z.int().nonnegative().max(2147483646);
export const teacherFlashcardsPath='/teacher-flashcards';
export const sharedFlashcardsPath='/shared-flashcards';
export const flashcardSource=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('personal')}),
 z.strictObject({kind:z.literal('course'),courseId:version,digest:z.string().regex(/^[a-f0-9]{64}$/)}),
]);
export const flashcardSourceQuery=z.object({courseId:z.coerce.number().int().positive().max(2147483647).optional(),digest:z.string().regex(/^[a-f0-9]{64}$/).optional()}).refine(v=>!!v.courseId===!!v.digest);
const draft=z.strictObject({title:text(120),cards:z.array(z.strictObject({heading:text(160),text:text(6000)})).min(1).max(20)});
export const flashcardDraftInput=z.strictObject({source:flashcardSource,expectedRevision:counter,draft});
export const flashcardDraft=draft.extend({revision:version,savedAt:z.iso.datetime()});
export const flashcardTarget=z.strictObject({courseId:version,classId:z.string(),className:z.string(),courseName:z.string(),rosterVersion:version});
const targetPin=flashcardTarget.pick({courseId:true,rosterVersion:true});
export const flashcardPublicationInput=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('publish'),source:flashcardSource,expectedVersion:counter,draftRevision:version,
 targets:z.array(targetPin).min(1).max(100)}).refine(v=>new Set(v.targets.map(t=>t.courseId)).size===v.targets.length),
 z.strictObject({action:z.literal('withdraw'),expectedVersion:version})
]);
export const flashcardState=z.strictObject({draft,revision:counter,targets:z.array(flashcardTarget),
 publication:z.object({version:version,active:z.boolean(),draftRevision:counter,targets:z.array(version)}).optional()});
export const flashcardReceipt=z.strictObject({requestId:z.uuid(),taskId:z.uuid(),version,removed:z.boolean()});
export const studentFlashcard=z.strictObject({id:z.uuid(),version,teacherName:z.string(),title:text(120),createdAt:z.iso.datetime(),
 courseId:version.optional(),courseName:z.string().optional(),
 cards:z.array(z.strictObject({heading:text(160),text:text(6000),source:z.string(),label:z.string()})).min(1).max(20)});
export const studentFlashcardList=z.strictObject({items:z.array(studentFlashcard.omit({cards:true})),hasMore:z.boolean(),total:z.int().nonnegative()});
export type FlashcardSource=z.infer<typeof flashcardSource>;
export type FlashcardDraftInput=z.infer<typeof flashcardDraftInput>;
export type FlashcardPublicationInput=z.infer<typeof flashcardPublicationInput>;
export type FlashcardDraft=z.infer<typeof flashcardDraft>;
export type FlashcardState=z.infer<typeof flashcardState>;
