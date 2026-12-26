import {z} from '@hono/zod-openapi';

const id=z.number().int().positive().max(2147483647);
const revision=z.number().int().nonnegative().max(2147483647);
const timestamp=z.iso.datetime({offset:true}).refine(s=>{
 const time=Date.parse(s);
 if(!Number.isFinite(time)||s.startsWith('0000'))return false;
 const year=new Date(time).getUTCFullYear();
 return year>=1&&year<=9999&&/(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(s);
});
// PostgreSQL text and JSONB must round-trip every accepted character.
const text=z.string().refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const points=z.number().min(0).max(100).refine(n=>Math.round(n*100)/100===n);
const status=z.enum(['待提交','待批阅','待发布','已发布']);
const itemType=z.enum(['单选题','多选题','判断题','填空题','简答题','其他']);
const source=z.strictObject({id:text.min(1).max(128),version:id});
const question=z.strictObject({
 question:text.max(6000),max:points.refine(n=>n>=0.01),type:itemType.optional(),
 options:z.array(text.max(200)).max(20).optional(),
 referenceAnswer:text.max(6000).optional(),explanation:text.max(2000).optional(),
 sourceQuestion:source.optional(),material:text.max(512).optional(),
});
const item=question.extend({
 id:z.string(),type:itemType,point:z.string().optional(),answer:z.string().optional(),
 awarded:points.optional(),comment:z.string().optional(),releaseAnswer:z.boolean().optional(),
});
const grade=z.strictObject({awarded:points,comment:text.max(2000),releaseAnswer:z.boolean()});
const target=z.strictObject({courseId:id,rosterVersion:revision,bankVersion:revision});
export const batchSchema=z.strictObject({
 title:text.trim().min(1).max(120),dueAt:timestamp.optional(),
 targets:z.array(target).min(1).max(100),questions:z.array(question).min(1).max(100),
}).openapi('BatchInput');
export const submitSchema=z.strictObject({expectedRevision:revision,answers:z.record(z.uuid(),text.max(6000))}).openapi('SubmitInput');
export const gradeSchema=z.strictObject({expectedRevision:revision,grades:z.record(z.uuid(),grade),comment:text.max(3000)}).openapi('GradeInput');
export const publishSchema=z.strictObject({expectedRevision:revision}).openapi('PublishInput');
export const deadlineSchema=z.strictObject({expectedRevision:revision,dueAt:timestamp}).openapi('DeadlineInput');

const course=z.strictObject({
 id,name:z.string(),className:z.string(),term:z.string(),groupId:z.string(),phase:z.enum(['未开始','进行中','已结束']),
 rosterVersion:revision,bankVersion:revision,
 questions:z.array(z.strictObject({id:z.string(),version:id,question:z.string()})),
});
export const meSchema=z.strictObject({
 school:z.string(),userId:z.string(),name:z.string(),role:z.enum(['教师端','学生端']),courses:z.array(course),
}).openapi('Me');
const work=z.strictObject({
 id,assignmentId:z.uuid(),assignmentRevision:revision,courseId:id,studentId:z.string(),studentName:z.string(),
 title:z.string(),revision,status,dueAt:timestamp.optional(),submittedAt:timestamp.optional(),score:points.optional(),
});
export const listSchema=z.strictObject({items:z.array(work),total:z.number().int(),page:id,pageSize:id}).openapi('WorksPage');
export const workSchema=work.extend({
 items:z.array(item),comment:z.string().optional(),gradedAt:timestamp.optional(),publishedAt:timestamp.optional(),
}).openapi('WorkDetail');
const metrics={assigned:z.number().int(),submitted:z.number().int(),published:z.number().int(),average:z.number().nullable()};
export const studySchema=z.strictObject({
 courseId:id,asOf:timestamp,timeZone:z.string(),days:id,...metrics,
 students:z.array(z.strictObject({...metrics,studentId:z.string(),studentName:z.string(),lastSubmittedAt:timestamp.nullable()})),
 trend:z.array(z.strictObject({date:z.iso.date(),submissions:z.number().int()})),
}).openapi('Study');
export const receiptSchema=z.strictObject({
 requestId:z.uuid(),kind:z.enum(['batch','submit','grade','publish','deadline']),committedAt:timestamp,
 targets:z.array(z.strictObject({courseId:id,assignmentId:z.uuid(),workId:id.optional(),revision})),
}).openapi('Receipt');

export type AssignmentQuestionInput=z.infer<typeof question>;
export type AssignmentItem=z.infer<typeof item>;
export type ItemGrade=z.infer<typeof grade>;
export type Me=z.infer<typeof meSchema>;
export type TeachingCourse=z.infer<typeof course>;
export type WorkSummary=z.infer<typeof work>;
export type WorkDetail=z.infer<typeof workSchema>;
export type WorksPage=z.infer<typeof listSchema>;
export type Study=z.infer<typeof studySchema>;
export type Receipt=z.infer<typeof receiptSchema>;
export type BatchInput=z.infer<typeof batchSchema>;
export type SubmitInput=z.infer<typeof submitSchema>;
export type GradeInput=z.infer<typeof gradeSchema>;
export type PublishInput=z.infer<typeof publishSchema>;
export type DeadlineInput=z.infer<typeof deadlineSchema>;
export type Command=
 | {kind:'batch';body:BatchInput}
 | {kind:'submit';workId:number;body:SubmitInput}
 | {kind:'grade';workId:number;body:GradeInput}
 | {kind:'publish';workId:number;body:PublishInput}
 | {kind:'deadline';assignmentId:string;body:DeadlineInput};
