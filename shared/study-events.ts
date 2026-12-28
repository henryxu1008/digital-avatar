import {z} from '@hono/zod-openapi';

export const categories={
 assignment:'作业',discussion:'课程答疑',quiz:'自测',resource:'资源学习',intervention:'教学干预',experiment:'实验成果',
} as const;
export type Category=keyof typeof categories;
const keys=<T extends object>(value:T)=>Object.keys(value) as [Extract<keyof T,string>,...Extract<keyof T,string>[]];
const category=z.enum(keys(categories));

// A milestone can appear in the timeline without increasing student activity.
// These buckets are exclusive. The server also uses them for last activity,
// calendar trends and distinct active learners.
type Activity='submissions'|'questions'|'quizzes'|'resources'|'studies'|'experiments';
function event(category:Category,label:string,activity:Activity|null=null){return {category,label,activity}}
export const eventTypes={
 assigned:event('assignment','布置作业'),
 submitted:event('assignment','提交作业','submissions'),
 published:event('assignment','发布成绩'),
 asked:event('discussion','课程提问','questions'),
 answered:event('discussion','收到课程答复'),
 practiced:event('quiz','自主测验','quizzes'),
 retested:event('quiz','干预复测','quizzes'),
 reading:event('resource','更新学习进度'),
 completed:event('resource','完成资源学习','resources'),
 sent:event('intervention','发起教学干预'),
 received:event('intervention','确认收到干预'),
 studied:event('intervention','完成干预学习','studies'),
 confirmedReading:event('intervention','确认完成指定资料'),
 feedback:event('intervention','提交干预反馈'),
 scheduled:event('experiment','安排实验'),
 started:event('experiment','开始实验','experiments'),
 labAsked:event('experiment','实验提问','experiments'),
 labAnswered:event('experiment','收到实验答复'),
 labSubmitted:event('experiment','首次提交实验','experiments'),
 resubmitted:event('experiment','重新提交实验','experiments'),
 reviewed:event('experiment','教师初验通过'),
 returned:event('experiment','教师退回实验'),
 accepted:event('experiment','平台终验通过'),
 finalReturned:event('experiment','平台退回实验'),
} as const;
export type EventKind=keyof typeof eventTypes;
const id=z.int().positive().max(2147483647),count=z.int().nonnegative(),cursor=z.base64url().min(1).max(2048);
const range=z.enum(['all','window']),pageSize=z.coerce.number().int().min(1).max(50);
const filters=z.object({
 days:z.coerce.number().int().refine(n=>[7,14,30].includes(n)).default(7),
 studentId:z.string().min(1).max(128).regex(/^[-\w.:]+$/).optional(),
 gradeBands:z.literal('1').optional().openapi({description:'教师查看全班明细时，可选返回已发布成绩分布。'}),
 category:category.optional(),range:range.optional(),before:cursor.optional(),pageSize:pageSize.optional(),
});
// Negotiate using the actual request before adding any timeline defaults.
export const studyRequestQuery=filters.extend({
 view:z.enum(['summary','timeline']).optional().openapi({
  description:'仅指定 days 或省略参数时返回汇总。指定学生、时间线范围、类别或分页参数时返回明细。',
 }),
});
export const studyQuery=filters.extend({range:range.default('all'),pageSize:pageSize.default(15)});
export type StudyQuery=z.infer<typeof studyQuery>;
const eventDetails=z.union([
 z.strictObject({workId:id,title:z.string()}),
 z.strictObject({discussionId:z.uuid()}),
 z.strictObject({correct:z.boolean(),version:id,revision:id,point:z.string().optional(),itemId:z.uuid().optional()}),
 z.strictObject({title:z.string(),percent:id.max(100),version:id}),
 z.strictObject({itemId:z.uuid(),title:z.string()}),
 z.strictObject({runId:z.uuid(),title:z.string(),submissionVersion:id.optional()}),
]);
export const learningEvent=z.strictObject({
 id:cursor,studentId:z.string(),studentName:z.string(),kind:z.enum(keys(eventTypes)),
 occurredAt:z.iso.datetime(),schoolTime:z.iso.datetime({local:true}),
 score:z.number().min(0).max(100).optional(),details:eventDetails,
}).openapi('LearningEvent');
export type LearningEvent=z.infer<typeof learningEvent>;
export const timelineSchema=z.strictObject({
 category:category.optional(),range:z.enum(['all','window']),total:count,pageSize:id,
 next:cursor.optional(),items:z.array(learningEvent),
}).openapi('LearningTimeline');

export const experimentMetrics=z.strictObject({
 assigned:count,started:count,submitted:count,submissions:count,accepted:count,returns:count,questions:count,
});
export const interventionMetrics=z.strictObject({
 sent:count,received:count,learned:count,retested:count,feedbackCount:count,
});
// Only students with a same-version baseline AND a linked retest are
// included in either side of the comparison. Other retests still count.
export const interventionEffectSchema=interventionMetrics.extend({
 assignedRetests:count,
 comparable:count,beforeCorrect:count,afterCorrect:count,improved:count,
}).openapi('InterventionEffect');
export const summaryDay=z.strictObject({
 date:z.iso.date(),active:count,submissions:count,questions:count,quizzes:count,resources:count,
});
export const dailyActivity=summaryDay.extend({
 studies:count,experiments:count,experimentSubmissions:count,experimentAccepted:count,
});
