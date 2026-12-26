import {z} from '@hono/zod-openapi';
import {interventionEffectSchema} from './study-events.ts';

// Calendar-day thresholds. Keep the rule revision with each teacher decision.
export const alertPolicy={version:1,lateCount:2,lateDays:7,practiceDays:14,inactiveDays:7,returns:2,watchDays:3} as const;
export const riskNames={
 overdue:'作业持续未交',repeat:'同题连续答错',inactive:'学习中断',retest:'复测仍答错',returns:'实验多次退回',
} as const;
export const stageNames={
 pending:'待干预',tracking:'干预中',followUp:'建议跟进',watching:'观察中',review:'待复盘',closed:'已复盘',clear:'暂无预警',
} as const;
const positive=z.int().positive().max(2147483647);
const student=z.string().min(1).max(128).regex(/^[-\w.:]+$/);
const number=z.int().nonnegative();
const time=z.iso.datetime();
const quiz=z.strictObject({id:z.string(),version:positive,point:z.string(),material:z.string().optional()});
const quizEvidence={at:time,quiz,count:positive};
const signal=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('overdue'),at:time,count:positive,workId:positive,title:z.string()}),
 z.strictObject({kind:z.literal('inactive'),at:time}),
 z.strictObject({kind:z.literal('repeat'),...quizEvidence}),
 z.strictObject({kind:z.literal('retest'),...quizEvidence,itemId:z.uuid()}),
 z.strictObject({kind:z.literal('returns'),at:time,count:positive,runId:z.uuid(),title:z.string(),round:positive}),
]).openapi('RiskSignal');
export const evidenceSchema=z.strictObject({
 policyVersion:positive,signals:z.array(signal),lastActivityAt:time.nullable(),
 overdue:number,repeat:number,retest:number,returns:number,
}).openapi('AlertEvidence');
export const alertVersion=z.string().regex(/^[a-f0-9]{64}$/);
const progress=z.strictObject({
 itemId:z.uuid(),revision:positive,teacherName:z.string(),sentAt:time,
 receivedAt:time.optional(),learnedAt:time.optional(),retestedAt:time.optional(),feedbackAt:time.optional(),
 hasQuiz:z.boolean(),baselineCorrect:z.boolean().optional(),retestCorrect:z.boolean().optional(),
}).openapi('AlertProgress');
const record=z.strictObject({
 id:z.uuid(),revision:positive,action:z.enum(['intervene','watch','review']),teacherName:z.string(),
 createdAt:time,note:z.string().optional(),watchUntil:z.iso.date().optional(),
 evidence:evidenceSchema,progress:progress.optional(),
}).openapi('AlertDecisionRecord');
const row=z.strictObject({
 studentId:student,studentName:z.string(),stage:z.enum(['pending','tracking','followUp','watching','review','closed','clear']),
 alertVersion,revision:number,evidence:evidenceSchema,progress:progress.optional(),
 watchUntil:z.iso.date().optional(),lastDecisionAt:time.optional(),
}).openapi('TeachingAlert');
export const alertsQuery=z.object({
 studentId:student.optional(),page:z.coerce.number().int().min(1).max(1000000).default(1),
 search:z.string().trim().max(128).optional(),
 stage:z.enum(['pending','tracking','followUp','watching','review','closed']).optional(),
 rule:z.enum(['overdue','repeat','inactive','retest','returns']).optional(),
});
export const alertsSchema=z.strictObject({
 courseId:positive,rosterVersion:positive,asOf:time,timeZone:z.string(),policyVersion:positive,
 population:number,active:number,actionable:number,tracking:number,items:z.array(row),
 effect:interventionEffectSchema,
 studentId:student.optional(),history:z.array(record),page:positive,pageSize:positive,total:number,
}).openapi('TeachingAlerts');
export const alertDecisionSchema=z.strictObject({
 decisionId:z.uuid(),studentId:student,rosterVersion:positive,expectedRevision:number,alertVersion,
 action:z.enum(['watch','review']),note:z.string().trim().min(1).max(500).refine(s=>!/[\u0000\ud800-\udfff]/u.test(s)),
}).openapi('AlertDecisionInput');
export type RiskSignal=z.infer<typeof signal>;
export type AlertEvidence=z.infer<typeof evidenceSchema>;
export type AlertProgress=z.infer<typeof progress>;
export type AlertRecord=z.infer<typeof record>;
export type TeachingAlert=z.infer<typeof row>;
export type TeachingAlerts=z.infer<typeof alertsSchema>;
export type AlertDecisionInput=z.infer<typeof alertDecisionSchema>;
export type AlertsQuery=z.infer<typeof alertsQuery>;
export function alertsPath(courseId:number,{studentId,page,search,stage,rule}:AlertsQuery={page:1}){
 const params=new URLSearchParams({page:String(page)});
 if(studentId)params.set('studentId',studentId);
 else{
  if(search)params.set('search',search);
  if(stage)params.set('stage',stage);
  if(rule)params.set('rule',rule);
 }
 return '/courses/'+courseId+'/alerts?'+params;
}
