import {coursePlan} from './teaching-editions.ts';
import {z} from '@hono/zod-openapi';
import {assignmentTypes,blanks,practiceTypes,questionFaceSchema,quizTypes} from './question-types.ts';
import {dailyActivity,experimentMetrics,interventionEffectSchema,interventionMetrics,summaryDay,timelineSchema} from './study-events.ts';
export {interventionEffectSchema} from './study-events.ts';
import {alertVersion,type AlertDecisionInput} from './teaching-alerts.ts';
import {scoreBands} from './study-policy.ts';

const id=z.number().int().positive().max(2147483647);
const revision=z.number().int().nonnegative().max(2147483647);
export const timestamp=z.iso.datetime({offset:true}).refine(s=>{
 const time=Date.parse(s);
 if(!Number.isFinite(time)||s.startsWith('0000'))return false;
 const year=new Date(time).getUTCFullYear();
 return year>=1&&year<=9999&&/(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(s);
});
// PostgreSQL text and JSONB must round-trip every accepted character.
const text=z.string().refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const points=z.number().min(0).max(100).refine(n=>Math.round(n*100)/100===n);
const status=z.enum(['待提交','待批阅','待发布','已发布']);
const itemType=z.enum(assignmentTypes);
const paperVersion=z.union([z.literal(1),z.literal(2)]).optional();
const taskKind=z.enum(['作业','测验']).optional();
const column=z.array(text.trim().min(1).max(200)).min(2).max(10).optional();
const source=z.strictObject({id:text.min(1).max(128),version:id});
const question=z.strictObject({
 question:text.max(6000),max:points.refine(n=>n>=0.01),type:itemType.optional(),
 options:z.array(text.max(200)).max(20).optional(),
 matchingLeft:column,matchingRight:column,blankCount:id.max(10).optional(),blankAnswers:blanks.optional(),
 tolerance:z.number().min(0).max(1000000).optional(),materialText:text.trim().min(1).max(6000).optional(),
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
 paperVersion,kind:taskKind,allowPublished:z.boolean().optional(),
 title:text.trim().min(1).max(120),dueAt:timestamp.optional(),
 sourceCourse:target.optional(),targets:z.array(target).min(1).max(100),questions:z.array(question).min(1).max(100),
}).openapi('BatchInput');
export const submitSchema=z.strictObject({paperVersion,expectedRevision:revision,answers:z.record(z.uuid(),text.max(6000))}).openapi('SubmitInput');
export const gradeSchema=z.strictObject({expectedRevision:revision,grades:z.record(z.uuid(),grade),comment:text.max(3000)}).openapi('GradeInput');
// Publication may only narrow a saved review, never supply new grades or
// release additional answers. Bind withdrawals to the frozen paper's IDs.
const withdrawals=z.array(z.uuid()).min(1).max(100).refine(ids=>new Set(ids).size===ids.length).optional();
export const publishSchema=z.strictObject({expectedRevision:revision,withdrawAnswers:withdrawals}).openapi('PublishInput');
export const deadlineSchema=z.strictObject({expectedRevision:revision,dueAt:timestamp}).openapi('DeadlineInput');

const course=z.strictObject({
 id,name:z.string(),className:z.string(),term:z.string(),academicYear:z.string().optional(),groupId:z.string(),phase:z.enum(['未开始','进行中','已结束']),
 rosterVersion:revision,bankVersion:revision,pendingInterventions:revision,
 students:z.array(z.strictObject({id:z.string(),name:z.string()})).optional(),materials:z.array(z.string()).optional(),hasCourseFiles:z.literal(true).optional(),plan:coursePlan.optional(),
 questions:z.array(z.strictObject({id:z.string(),version:id,question:z.string(),type:z.enum(quizTypes).optional(),
  disclosure:z.enum(['practice','retest','feedback','legacy']).optional()})),
});
export const meSchema=z.strictObject({
 personalLanguage:z.literal(true).optional(),campusAnnouncements:z.literal(true).optional(),campusAnnouncementMedia:z.literal(true).optional(),
 permissions:z.array(z.string()).optional(),
 routingTargets:z.strictObject({
  people:z.array(z.strictObject({id:z.string(),name:z.string(),role:z.enum(['学生端','教师端'])})),
  courses:z.array(z.strictObject({id,name:z.string(),className:z.string(),groupId:z.string()}))
 }).optional(),
 knowledgeManager:z.literal(true).optional(),
 creditManager:z.literal(true).optional(),
 school:z.string(),userId:z.string(),name:z.string(),role:z.enum(['教师端','学生端','管理端']),courses:z.array(course),
}).openapi('Me');
const work=z.strictObject({
 paperVersion,kind:taskKind,
 id,assignmentId:z.uuid(),assignmentRevision:revision,courseId:id,studentId:z.string(),studentName:z.string(),
 title:z.string(),revision,status,dueAt:timestamp.optional(),submittedAt:timestamp.optional(),score:points.optional(),
});
export const listSchema=z.strictObject({items:z.array(work),total:z.number().int(),page:id,pageSize:id}).openapi('WorksPage');
export const workSchema=work.extend({
 allowPublished:z.boolean().optional(),blockedAnswers:z.array(z.string()).optional(),
 items:z.array(item),comment:z.string().optional(),gradedAt:timestamp.optional(),publishedAt:timestamp.optional(),
}).openapi('WorkDetail');
const labelId=text.min(1).max(128);
const count=z.number().int().nonnegative();
export const schoolPermissionSchema=z.enum(['knowledge:manage','experiments:manage','experiments:finalize','credits:manage',
 'products:manage','products:operate','ops:read','safety:manage','content:review','models:manage','open:manage','directory:read','courses:read','memory:manage','memory:use','voice:manage','payments:manage','payments:finance','skills:manage','mcp:manage','sandbox:manage','roster:review']);
export const schoolDirectoryPageSchema=z.strictObject({
 school:z.string(),revision:id,page:id,pageSize:id.max(100),total:count,
 counts:z.strictObject({teachers:count,students:count,admins:count,activeAdmins:count,classes:count}),
 grants:z.array(z.strictObject({permission:schoolPermissionSchema,count})),
 items:z.array(z.strictObject({id:z.string(),name:z.string(),role:z.enum(['教师端','学生端','管理端']),
  enabled:z.boolean(),permissions:z.array(schoolPermissionSchema)})).max(100)
}).openapi('SchoolDirectoryPage');
export type SchoolDirectoryPage=z.infer<typeof schoolDirectoryPageSchema>;
const page={courseId:id,page:id,pageSize:id,total:count};
const quizResult={selected:count,correct:count,explanation:text};
const structuredResult={answer:text,expectedAnswer:text,isCorrect:z.boolean(),explanation:text};
const quizFeedback={...quizResult,createdAt:timestamp};
const structuredFeedback={...structuredResult,createdAt:timestamp};
const quizContent={version:id,question:text,revision};
const oldChoices={options:z.array(text)};
const practiceFace={...questionFaceSchema.shape,type:z.enum(practiceTypes)};
const currentQuiz={...quizContent,id:labelId,point:text,material:text.optional()};
const quizSubmission={questionId:labelId,version:id,expectedRevision:revision};
const response={format:z.literal(2),answer:text.min(1).max(6000)};
export const askSchema=z.strictObject({questionId:z.uuid(),question:text.trim().min(1).max(300),publishedOnly:z.literal(true).optional()}).openapi('AskInput');
export const replySchema=z.strictObject({questionId:z.uuid(),expectedRevision:id,answer:text.trim().min(1).max(2000)}).openapi('ReplyInput');
export const quizSchema=z.union([
 z.strictObject({...quizSubmission,selected:count.max(19)}),z.strictObject({...quizSubmission,...response}),
]).openapi('QuizInput');
export const progressSchema=z.strictObject({
 resourceId:labelId,version:id,expectedRevision:revision,percent:id.max(100),
}).openapi('ProgressInput');
export const learningSchema=z.strictObject({
 ...page,
 questions:z.array(z.strictObject({
  id:z.uuid(),studentId:text,studentName:text,question:text,askedAt:timestamp,revision:id,
  answer:text.optional(),answeredAt:timestamp.optional(),homeworkId:id.optional(),homeworkItem:z.uuid().optional(),source:z.enum(['教师','标准问答','AI']).optional(),
 })),
 quizzes:z.array(z.union([
  z.strictObject({...currentQuiz,...oldChoices,latest:z.strictObject(quizFeedback).optional(),
   lastWrong:z.strictObject({...quizFeedback,revision:id}).optional()}),
  z.strictObject({...currentQuiz,...practiceFace,latest:z.strictObject(structuredFeedback).optional(),
   lastWrong:z.strictObject({...structuredFeedback,revision:id}).optional()}),
 ])),
 resources:z.array(z.strictObject({
  id:labelId,version:id,title:text,content:text,revision,percent:count.max(100),updatedAt:timestamp.optional(),
 })),
}).openapi('Learning');
export const quizHistorySchema=z.strictObject({
 ...page,items:z.array(z.union([
  z.strictObject({...quizContent,...oldChoices,...quizFeedback,questionId:labelId,retest:z.literal(true).optional()}),
  z.strictObject({...quizContent,...practiceFace,...structuredFeedback,questionId:labelId,retest:z.literal(true).optional()}),
 ])),
}).openapi('QuizHistory');
const interventionKind=z.enum(['复习资料','定向答疑']);
const reference=z.strictObject({id:labelId,version:id});
const note=text.trim().min(1).max(1000);
export const interveneSchema=z.strictObject({
 interventionId:z.uuid(),rosterVersion:id,adviceOnly:z.literal(true).optional(),studentId:labelId.optional(),wholeClass:z.literal(true).optional(),kind:interventionKind,
 message:note,resource:reference.optional(),quiz:reference.optional(),parentId:z.uuid().optional(),alertVersion:alertVersion.optional(),
}).refine(body=>!body.adviceOnly||!body.quiz&&!body.alertVersion).refine(body=>body.wholeClass?!body.studentId&&!body.parentId&&!body.alertVersion:!!body.studentId).openapi('InterveneInput');
const step={itemId:z.uuid(),expectedRevision:id};
export const receiveSchema=z.strictObject(step).openapi('ReceiveInput');
export const learnSchema=z.strictObject(step).openapi('LearnInput');
const retest={...step,expectedAttemptRevision:revision};
export const retestSchema=z.union([
 z.strictObject({...retest,selected:count.max(19)}),z.strictObject({...retest,...response}),
]).openapi('RetestInput');
export const feedbackSchema=z.strictObject({...step,feedback:note}).openapi('FeedbackInput');
const interventionSummary=z.strictObject({
 id:z.uuid(),interventionId:z.uuid(),courseId:id,revision:id,studentId:labelId,studentName:text,
 teacherId:labelId,teacherName:text,adviceOnly:z.literal(true).optional(),kind:interventionKind,message:text,createdAt:timestamp,wholeClass:z.boolean(),
 parentId:z.uuid().optional(),followUpId:z.uuid().optional(),receivedAt:timestamp.optional(),
 learnedAt:timestamp.optional(),retestedAt:timestamp.optional(),completedAt:timestamp.optional(),
 feedback:text.optional(),resourceTitle:text.optional(),point:text.optional(),
 baselineCorrect:z.boolean().optional(),retestCorrect:z.boolean().optional(),
});
const materialRef=reference.extend({title:text});
const quizRef=reference.extend({question:text,point:text});
export const interventionsSchema=z.strictObject({
 ...page,items:z.array(interventionSummary),effect:interventionEffectSchema,
 students:z.array(z.strictObject({id:labelId,name:text})),resources:z.array(materialRef),
 quizzes:z.array(quizRef.extend({type:z.enum(practiceTypes).optional()})),
}).openapi('Interventions');
export const interventionSchema=interventionSummary.extend({
 resource:materialRef.extend({content:text}).optional(),
 quiz:z.union([
  quizRef.extend({...oldChoices,attemptRevision:revision,result:z.strictObject(quizResult).optional()}),
  quizRef.extend({...practiceFace,attemptRevision:revision,result:z.strictObject(structuredResult).optional()}),
 ]).optional(),
}).openapi('Intervention');
const metrics={
 assigned:count,submitted:count,published:count,average:z.number().nullable(),questions:count,
 quizAttempts:count,quizAnswered:count,quizCorrect:count,resourcesCompleted:count,lastActivityAt:timestamp.nullable(),
};
const studentMetrics=z.strictObject({...metrics,studentId:z.string(),studentName:z.string(),lastSubmittedAt:timestamp.nullable()});
const studyFields={
 courseId:id,asOf:timestamp,timeZone:z.string(),days:id,active:count,...metrics,interventionEffect:interventionEffectSchema,
 knowledge:z.array(z.strictObject({
  point:text,material:text.optional(),recognized:z.boolean(),answered:count,correct:count,studentCoverage:count,
 })),
};
// Both wire formats are closed, including each student and calendar day.
// Missing metrics on an old server must never be interpreted as zero.
export const studySummarySchema=z.strictObject({
 ...studyFields,students:z.array(studentMetrics),trend:z.array(summaryDay),
}).openapi('StudySummary');
const activityMetrics={learningActions:count,experiments:experimentMetrics};
export const studySchema=z.strictObject({
 ...studyFields,...activityMetrics,
 gradeBands:z.array(count).length(scoreBands.length).optional(),
 students:z.array(studentMetrics.extend({...activityMetrics,interventions:interventionMetrics})),
 trend:z.array(dailyActivity),timeline:timelineSchema,
}).openapi('Study');
export const studyResponseSchema=z.union([studySchema,studySummarySchema]);
const receiptTarget=z.strictObject({
 courseId:id,assignmentId:z.uuid().optional(),workId:id.optional(),revision,
 learningId:labelId.optional(),version:id.optional(),withdrawAnswers:withdrawals,
});
export const receiptSchema=z.strictObject({
 requestId:z.uuid(),kind:z.enum(['graph','restoreGraph','batch','submit','grade','publish','deadline','ask','reply','quiz','progress',
  'intervene','receive','learn','retest','feedback','alertDecision','expTemplate','expAssign','expExtend','expStart',
  'expSubmit','expAsk','expAnswer','expReview','expFinalize']),committedAt:timestamp,
 targets:z.array(receiptTarget).min(1),
}).refine(({targets,kind})=>targets.every(t=>{
 // Review submissions and returns before the first publication keep version 0.
 if(!t.revision&&kind!=='graph')return false;
 if(t.withdrawAnswers&&(kind!=='publish'||!t.workId||targets.length!==1))return false;
 if(kind==='graph'||kind==='restoreGraph'){
  return targets.length===1&&!t.assignmentId&&!t.learningId&&!t.version&&!t.workId;
 }
 if(kind.startsWith('exp')||kind==='intervene'||kind==='receive'||kind==='learn'||kind==='retest'||kind==='feedback'||kind==='alertDecision'){
  const cardinality=kind==='expAssign'?targets.length<=50&&new Set(targets.map(row=>row.courseId)).size===targets.length&&
   new Set(targets.map(row=>row.learningId)).size===targets.length:targets.length===1;
  return cardinality&&z.uuid().safeParse(t.learningId).success&&!t.assignmentId&&!t.workId&&!t.version;
 }
 if(kind==='ask'||kind==='reply'||kind==='quiz'||kind==='progress'){
  return !!t.learningId&&!t.assignmentId&&!t.workId&&(!!t.version===(kind==='quiz'||kind==='progress'));
 }
 return !!t.assignmentId&&!t.learningId&&!t.version;
})).openapi('Receipt');

export type AskInput=z.infer<typeof askSchema>;
export type ReplyInput=z.infer<typeof replySchema>;
export type QuizInput=z.infer<typeof quizSchema>;
export type ProgressInput=z.infer<typeof progressSchema>;
export type Learning=z.infer<typeof learningSchema>;
export type QuizHistory=z.infer<typeof quizHistorySchema>;
export type InterveneInput=z.infer<typeof interveneSchema>;
export type ReceiveInput=z.infer<typeof receiveSchema>;
export type LearnInput=z.infer<typeof learnSchema>;
export type RetestInput=z.infer<typeof retestSchema>;
export type FeedbackInput=z.infer<typeof feedbackSchema>;
export type InterventionEffect=z.infer<typeof interventionEffectSchema>;
export const directoryClassesSchema=z.strictObject({
 revision:id,next:z.string().optional(),
 classes:z.array(z.strictObject({id:text,name:text,people:z.array(z.strictObject({id:text,name:text,role:z.enum(['学生端','教师端'])})),
  courses:z.array(z.strictObject({id,name:text,groupId:text,term:text,academicYear:text.optional(),teacherIds:z.array(text),phase:z.enum(['未开始','进行中','已结束'])}))})),
});
export type InterventionSummary=z.infer<typeof interventionSummary>;
export type Intervention=z.infer<typeof interventionSchema>;
export type Interventions=z.infer<typeof interventionsSchema>;
export type AssignmentQuestionInput=z.infer<typeof question>;
export type AssignmentItem=z.infer<typeof item>;
export type ItemGrade=z.infer<typeof grade>;
export type Me=z.infer<typeof meSchema>;
export type TeachingCourse=z.infer<typeof course>;
export type WorkSummary=z.infer<typeof work>;
export type WorkDetail=z.infer<typeof workSchema>;
export type WorksPage=z.infer<typeof listSchema>;
export type Study=z.infer<typeof studySchema>;
export type StudyReport=z.infer<typeof studyResponseSchema>;
export type Receipt=z.infer<typeof receiptSchema>;
export type BatchInput=z.infer<typeof batchSchema>;
export type SubmitInput=z.infer<typeof submitSchema>;
export type GradeInput=z.infer<typeof gradeSchema>;
export type PublishInput=z.infer<typeof publishSchema>;
export type DeadlineInput=z.infer<typeof deadlineSchema>;
export type LearningCommand=
 | {kind:'ask';courseId:number;body:AskInput}
 | {kind:'reply';courseId:number;body:ReplyInput}
 | {kind:'quiz';courseId:number;body:QuizInput}
 | {kind:'progress';courseId:number;body:ProgressInput};
export type InterventionCommand=
 | {kind:'intervene';courseId:number;body:InterveneInput}
 | {kind:'receive';courseId:number;body:ReceiveInput}
 | {kind:'learn';courseId:number;body:LearnInput}
 | {kind:'retest';courseId:number;body:RetestInput}
 | {kind:'feedback';courseId:number;body:FeedbackInput};
// Optional teaching modules register their commands when their shared
// contract is included by a server or a client.
export interface TeachingCommandModules {}
export type Command=LearningCommand|InterventionCommand|TeachingCommandModules[keyof TeachingCommandModules]
 | {kind:'alertDecision';courseId:number;body:AlertDecisionInput}
 | {kind:'batch';body:BatchInput}
 | {kind:'submit';workId:number;body:SubmitInput}
 | {kind:'grade';workId:number;body:GradeInput}
 | {kind:'publish';workId:number;body:PublishInput}
 | {kind:'deadline';assignmentId:string;body:DeadlineInput};
