import {z} from '@hono/zod-openapi';
import {teachingQuestionLimit} from './teaching-limits.mjs';

const id=z.int().positive().max(2147483647);
const model={modelId:z.int().positive(),revision:z.int().positive()};
const scope={assignmentId:z.uuid(),expectedRevision:id,courseId:id,...model};
const question=z.string().min(1).max(teachingQuestionLimit('批阅'));
const digest=z.string().regex(/^[0-9a-f]{64}$/);
export const reviewRequestInput=z.strictObject({...scope,question,replaceId:z.uuid().optional()});
export const assignmentReviewTarget=z.strictObject({...scope,workId:id,id:z.uuid(),digest,question:question.optional()});
export const reviewRequestSchema=z.strictObject({
 id:z.uuid(),digest,itemIds:z.array(z.uuid()).min(1).max(100),...model,
 expired:z.boolean(),createdAt:z.iso.datetime(),
});
export const reviewRequestsSchema=z.strictObject({items:z.array(reviewRequestSchema)});
export type ReviewRequest=z.infer<typeof reviewRequestSchema>;
export type ReviewRequestInput=z.infer<typeof reviewRequestInput>;
