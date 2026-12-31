import {z} from '@hono/zod-openapi';
import {timestamp as time} from './teaching-api.ts';

// Relative to /api/teaching/v1. GET the base for catalog, assignments and
// paginated runs, GET /runs/{runId} for history, or append /attachments/{id}
// to that run for an authenticated binary download. POST commands below.
export const experimentBase=(courseId:number)=>'/courses/'+courseId+'/experiments';
export const experimentPaths={
 expTemplate:'/templates',expAssign:'/assignments',expExtend:'/extensions',expStart:'/start',
 expSubmit:'/submissions',expAsk:'/questions',expAnswer:'/answers',expReview:'/reviews',expFinalize:'/finalizations',
} as const;
const text=z.string().refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const required=(limit:number)=>text.trim().min(1).max(limit);
const count=z.int().nonnegative().max(2147483647),id=count.positive();
const uuid=z.uuid();
const points=z.number().min(0).max(1000000).refine(n=>Math.round(n*10000)/10000===n);
const content={
 title:required(200),references:text.trim().max(4000),guide:required(8000),acceptance:required(4000),
 rewardPoints:points,teacherRewardPoints:points,
};
const limits={claimLimit:id.max(1000000).optional(),studentsPerTeacher:id.max(1000000).optional(),
 lifecycle:z.enum(['草稿','已发布','已下架','已归档']).optional()};
const step={runId:uuid,expectedRevision:id};
const evidence=z.strictObject({title:required(200),kind:required(64),content:required(16000)});
const upload=z.strictObject({
 name:required(255).refine(v=>!/[\\/\u0000-\u001f\u007f]/.test(v)&&v!=='.'&&v!=='..'),
 type:text.max(128).refine(v=>!/[\r\n]/.test(v)),base64:z.string().min(4).max(6990508).base64(),
});
const bytes=(value:string)=>value.length/4*3-(value.endsWith('==')?2:value.endsWith('=')?1:0);
const review=z.strictObject({...step,submissionVersion:id,passed:z.boolean(),feedback:required(2000)});
export const experimentInputs={
 expTemplate:z.strictObject({...content,...limits,templateId:uuid,expectedRevision:count,enabled:z.boolean()}),
 expAssign:z.strictObject({
  assignmentId:uuid,templateId:required(128),templateVersion:id,rosterVersion:id,dueAt:time,
  additional:z.array(z.strictObject({courseId:id,assignmentId:uuid,rosterVersion:id,
   studentIds:z.array(required(128)).min(1).max(1000)})).min(1).max(49).optional(),
  wholeClass:z.literal(true).optional(),studentIds:z.array(required(128)).min(1).max(1000)
   .refine(ids=>new Set(ids).size===ids.length).optional(),
 }).refine(v=>!!v.wholeClass!==!!v.studentIds).refine(v=>{
  if(!v.additional)return true;
  const ids=[...(v.studentIds??[]),...v.additional.flatMap(t=>t.studentIds)];
  return !!v.studentIds&&new Set(ids).size===ids.length&&ids.length<=1000&&
   new Set([v.assignmentId,...v.additional.map(t=>t.assignmentId)]).size===1+v.additional.length;
 }),
 expExtend:z.strictObject({assignmentId:uuid,expectedRevision:id,dueAt:time}),
 expStart:z.strictObject(step),
 expSubmit:z.strictObject({
  ...step,result:text.trim().max(10000),evidence:z.array(evidence).max(20),attachments:z.array(upload).max(5),
 }).refine(v=>!!(v.result||v.evidence.length||v.attachments.length)&&
  v.attachments.every(a=>bytes(a.base64)<=5*1024*1024)&&
  v.attachments.reduce((sum,a)=>sum+bytes(a.base64),0)<=20*1024*1024),
 expAsk:z.strictObject({...step,questionId:uuid,question:required(2000)}),
 expAnswer:z.strictObject({...step,questionId:uuid,answer:required(2000)}),
 expReview:review,expFinalize:review,
};
export type ExperimentKind=keyof typeof experimentInputs;
export type ExperimentCommand={
 [K in ExperimentKind]:{kind:K;courseId:number;body:z.infer<typeof experimentInputs[K]>}
}[ExperimentKind];
declare module './teaching-api.ts' {
 interface TeachingCommandModules {experiments:ExperimentCommand}
}

export const experimentTemplateSchema=z.strictObject({
 ...content,...limits,versions:z.array(z.strictObject({...content,...limits,version:id,publishedAt:text,teacherOnly:z.literal(true)})).optional(),
 claims:count.optional(),claimed:z.boolean().optional(),id:text,version:id,enabled:z.boolean(),official:z.boolean(),ownerId:text.optional(),
});
export const experimentAssignmentSchema=z.strictObject({
 ...content,id:uuid,courseId:id,templateId:text,templateVersion:id,revision:id,official:z.boolean(),
 teacherId:text,createdAt:time,dueAt:time,wholeClass:z.boolean(),
});
export const experimentRunSummarySchema=z.strictObject({
 id:uuid,courseId:id,assignmentId:uuid,studentId:text,studentName:text,revision:id,submissionVersion:count,
 status:z.enum(['待开始','进行中','待验收','待平台终验','需补充','已验收']),
 startedAt:time.optional(),submittedAt:time.optional(),unanswered:count,
});
export const experimentsSchema=z.strictObject({
 courseId:id,page:id,pageSize:id,total:count,templates:z.array(experimentTemplateSchema),
 students:z.array(z.strictObject({id:text,name:text})),assignments:z.array(experimentAssignmentSchema),
 items:z.array(experimentRunSummarySchema),
 progress:z.strictObject({total:count,started:count,submitted:count,pendingTeacher:count,pendingPlatform:count,
  returned:count,accepted:count,unanswered:count}),
}).openapi('Experiments');
export const experimentRewardSchema=z.strictObject({
 id:text,recipientId:text,points:points.positive(),status:z.enum(['待入账','已到账']),creditedAt:time.optional(),
});
export const experimentRunSchema=experimentRunSummarySchema.extend({
 assignment:experimentAssignmentSchema,
 submissions:z.array(z.strictObject({
  version:id,result:text,submittedAt:time,
  evidence:z.array(evidence.extend({id:uuid,createdAt:time})),
  attachments:z.array(z.strictObject({id:uuid,name:text,type:text,size:id})),
 })),
 questions:z.array(z.strictObject({
  id:uuid,question:text,askedAt:time,answer:text.optional(),answeredAt:time.optional(),answeredBy:text.optional(),
 })),
 reviews:z.array(z.strictObject({
  stage:z.enum(['teacher','platform']),submissionVersion:id,passed:z.boolean(),
  feedback:text,reviewerId:text,reviewedAt:time,
 })),
 rewards:z.array(experimentRewardSchema),
}).openapi('ExperimentRun');
export const experimentReviewRequest=z.strictObject({...step,courseId:id,submissionVersion:id});
export type ExperimentReviewRequest=z.infer<typeof experimentReviewRequest>;
export type ExperimentTemplate=z.infer<typeof experimentTemplateSchema>;
export type ExperimentAssignment=z.infer<typeof experimentAssignmentSchema>;
export type ExperimentRunSummary=z.infer<typeof experimentRunSummarySchema>;
export type Experiments=z.infer<typeof experimentsSchema>;
export type ExperimentReward=z.infer<typeof experimentRewardSchema>;
export type ExperimentRun=z.infer<typeof experimentRunSchema>;
