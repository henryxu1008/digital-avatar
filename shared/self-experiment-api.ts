import {z} from '@hono/zod-openapi';
import {timestamp} from './teaching-api.ts';

export const selfPath='/self-experiments';
const text=z.string().refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const bounded=text.trim().max(4000),uuid=z.uuid(),count=z.int().min(0).max(2147483647),revision=count.positive();
const points=z.number().min(0).max(1000000).refine(n=>Math.round(n*10000)/10000===n);
const content={title:text.trim().min(1).max(100),references:bounded,guide:bounded,acceptance:bounded};
export const openProject=z.strictObject({...content,openRewardPoints:points,openClaimLimit:count.max(1000000),
 lifecycle:z.enum(['草稿','已发布','已下架','已归档','已删除'])})
 .refine(p=>p.lifecycle==='草稿'||p.lifecycle==='已删除'||!!(p.references&&p.guide&&p.acceptance));
const step={id:uuid,expectedRevision:revision};
const result=text.trim().max(10000),feedback=text.trim().min(1).max(2000);
export const selfInput=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('project'),id:uuid.optional(),expectedRevision:count,project:openProject}),
 z.strictObject({kind:z.literal('claim'),...step}),
 z.strictObject({kind:z.literal('save'),...step,result,complete:z.boolean()}),
 z.strictObject({kind:z.literal('discard'),...step}),
 z.strictObject({kind:z.literal('review'),...step,passed:z.boolean(),feedback}),
]);
const review=z.strictObject({reviewerId:text,passed:z.boolean(),feedback,time:timestamp});
export const selfSnapshot=z.strictObject({
 projects:z.array(z.strictObject({id:uuid,revision,project:openProject,used:count,
  versions:z.array(z.strictObject({project:openProject,version:revision,publishedAt:timestamp}))})),
 runs:z.array(z.strictObject({...content,id:uuid,revision,studentId:text,participantName:text,
  participantRole:z.enum(['教师端','学生端']),templateId:uuid,rewardPoints:points,
  status:z.enum(['进行中','待平台终验','需补充','已完成','已放弃']),result,reviews:z.array(review),
  startedAt:timestamp,updatedAt:timestamp})),
});
export const selfReceipt=z.strictObject({requestId:uuid,id:uuid,revision});
export type SelfInput=z.infer<typeof selfInput>;
export type OpenProject=z.infer<typeof openProject>;
export type SelfSnapshot=z.infer<typeof selfSnapshot>;
export type SelfReceipt=z.infer<typeof selfReceipt>;
