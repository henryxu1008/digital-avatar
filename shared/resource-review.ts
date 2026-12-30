import {z} from '@hono/zod-openapi';
import {id,count,text,key} from './graph-schemas.ts';

export const reviewPath=(courseId:number)=>'/courses/'+courseId+'/resource-reviews';
export const resourceReviewInputSchema=z.strictObject({
 resourceId:key,expectedRevision:count.max(2147483646),baseVersion:id,reviewed:z.boolean(),
 body:text.max(100000).refine(value=>value.trim().length>0),
}).openapi('ResourceReviewInput');
export const resourceReviewReceiptSchema=z.strictObject({requestId:z.uuid(),resourceId:key,revision:id})
 .openapi('ResourceReviewReceipt');
export const resourceReviewSchema=z.strictObject({
 resources:z.array(z.strictObject({resourceId:key,title:text.max(512),version:id})),
 current:z.strictObject({resourceId:key,version:id,content:text.max(100000)}).optional(),
 review:z.strictObject({revision:id,baseVersion:id,body:text.max(100000),updatedAt:z.iso.datetime({offset:true})}).optional(),
}).openapi('ResourceReview');
export type ResourceReviewInput=z.infer<typeof resourceReviewInputSchema>;
export type ResourceReviewCommand={kind:'resourceReview';body:ResourceReviewInput};
export type ResourceReviewData=z.infer<typeof resourceReviewSchema>;
export type ResourceReviewReceipt=z.infer<typeof resourceReviewReceiptSchema>;
