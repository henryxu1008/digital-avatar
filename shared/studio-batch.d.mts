import type {OutlineInput,OutlineKind,OutlineNode,OutlineSlide,OutlineTopic} from './studio-outline.mjs';
export type StudioSource={id:string;material:string;section:string;text:string};
export type OutlineCoverage={
 course?:import('./studio-course.mjs').CourseWindow;
 /** Private local artifact extension. Never part of a submitted plan. */
 courseIndex?:import('./studio-course.mjs').CourseIndex;
 totalChunks:number;sentChunks:number;sectionCount:number;
 selection?:{available:number;part:number};
 files:{material:string;totalChunks:number;sentChunks:number;sections:string[]}[];
};
export type StudioDocument={version:2;teaching?:1;layered?:1;patch?:OutlineInput['patch'];semantic?:OutlineInput['semantic'];mode:string;difficulty:OutlineInput['difficulty'];outline?:OutlineTopic[];coverage:OutlineCoverage};
export type StudentQuizType='单选题'|'多选题'|'判断题';
export type StudioCardDeckKind='知识信息图'|'知识卡片与学习笔记';
export type StudioSourceRef={material:string;edition:string;revision:number;fileId:string};
export type StudioDeckMode='课前预习'|'课堂答疑'|'课后复习'|'作业辅导'|'考前冲刺';
export type TeacherStudioDraftFields={title:string;cards:{heading:string;text:string}[]};
export type TeacherStudioDraft=TeacherStudioDraftFields&{revision:number;savedAt:string};
export type TeacherStudioContinuation={id:string;digest:string;instructions:string;cards:{heading:string;text:string;source:string;label:string;evidence?:string;parent?:number|null}[]};
export type StudioPlan={
 quizType?:StudentQuizType;
 id:string;courseId:number;modelId:number;revision:number;kind:'自测题'|'记忆闪卡'|OutlineKind|StudioCardDeckKind;
 count:number;goal:string;avoidQuestion:string;sources:StudioSource[];document?:StudioDocument;
 teacherConversation?:{instructions:string;cardCount?:number;continuation?:TeacherStudioContinuation};sourceRefs?:StudioSourceRef[];deckMode?:StudioDeckMode;
 /** Server-created only. The queue revalidates exact agent resources before every invocation. */
 grounding?:string;
};
export function isDocumentPlan(plan:StudioPlan):plan is StudioPlan&{kind:OutlineKind;document:StudioDocument};
export function isCardDeckPlan<K extends {kind:string}>(plan:K):plan is K&({kind:StudioCardDeckKind}|{teacherConversation:{instructions:string};kind:Exclude<StudioPlan['kind'],'自测题'>})&{sourceRefs:StudioSourceRef[];deckMode:StudioDeckMode};
export function hasStudioSourceRefs<K extends {kind:string}>(plan:K):plan is K&{sourceRefs:StudioSourceRef[]};
export function cardDeckOutput(plan:StudioPlan,raw:string):StudioBatchOutput|undefined;
export function studioMaterials(plan:StudioPlan):string[];
export function documentPlanIssue(plan:StudioPlan):string|null;
export function documentOutput(plan:StudioPlan,raw:string):StudioBatchOutput|undefined;
export function readDocumentStep(input:OutlineInput,raw:string):{issue:string;output?:never}|{issue:null;text?:string;output?:Omit<StudioBatchOutput,'coverage'>};
export function verifyDocumentStep(plan:StudioPlan,prior:string[],raw:string):{issue:string;output?:never}|{issue:null;output?:StudioBatchOutput};
export type StudioQuestion={type?:StudentQuizType;correctAnswers?:string[];question:string;options:string[];answer:string;explanation:string;evidence:string;source:string;label:string};
export type StudioCard={heading:string;text:string;evidence:string;source:string;label:string};
export type StudioInput={type?:StudentQuizType;question:string;kind?:'记忆闪卡'|StudioCardDeckKind;previous?:string[];sources:StudioSource[];avoidQuestion?:string;count?:number;cardCount?:number};
export type StudioStepRequest={action:'course-ai-quiz'|'course-ai-studio';id:string;courseId:number;modelId:number;revision:number;input:string};
export const quizSystem:string;
export function quizPrompt(type?:StudentQuizType):string;
export function studioStep(plan:StudioPlan,titles:string[]):StudioInput|OutlineInput;
export function studioItem(input:StudioInput,raw:string):StudioQuestion|StudioCard|undefined;
export function studioRequest(plan:StudioPlan,titles:string[]):StudioStepRequest;
export function studioDigestInput(b:StudioStepRequest):string;
export function studioPlanInput(plan:StudioPlan):string;
export function courseUsageUnits(rates:{inputRate:string;outputRate:string},inputTokens:number,outputTokens:number):number;
export type StudioUsage={model:string;inputTokens:number;outputTokens:number;points:number;inputRate:string;outputRate:string};
export type StudioReview='pass'|'ambiguous'|'unsupported'|'missing'|'misaligned'|'disagreement'|'unavailable';
export type StudioReceipt=StudioUsage&{text:string;digest:string;review?:StudioReview};
export type StudioEvent={type:'queued'|'started'|'dispatched'|'deferred'|'recovered'|'saved'|'failed'|'completed';step:number;at:number};
export type StudioProgress=StudioBatchView&{from:number};
export type StudioBatchView={
 id:string;digest:string;state:'waiting'|'running'|'failed'|'completed';attempt:number;
 steps:StudioReceipt[];events:StudioEvent[];error?:string;
};
export type StudioBatchOutput={
 teaching?:import('./studio-lesson.mjs').LessonNotes;
 kind:StudioPlan['kind'];focus?:string;
 cards:{heading:string;text:string;source:string;label:string;evidence?:string;review?:StudioReview;parent?:number|null}[];
 outline?:OutlineTopic[];nodes?:OutlineNode[];slides?:OutlineSlide[];coverage?:OutlineCoverage;semantic?:OutlineInput['semantic'];
 quiz?:(Omit<StudioQuestion,'evidence'|'explanation'>&{evidence?:string;explanation?:string;review?:StudioReview})[];
};
export type StudioSummary={
 id:string;courseId:number;kind:StudioPlan['kind'];count:number;goal:string;teacherSaved?:boolean;teacherDraftTitle?:string;
 selection?:OutlineCoverage['selection'];
 createdAt:string;updatedAt:string;saved:number;state:StudioBatchView['state'];
};
export type StudioStudy={
 revision:number;answers:Record<number,string>;mastered:number[];updatedAt?:string;
 quizHistory?:{id:string;answers:Record<number,string>;createdAt:string}[];
};
export type StudioStudyReceipt={id:string;digest:string;studyProgress:StudioStudy;requestId?:string};
export type StudioRecord=StudioBatchView&{
 teacherSaved?:boolean;teacherDraft?:TeacherStudioDraft;
 studyProgress?:StudioStudy;
 plan:StudioPlan;createdAt:string;updatedAt:string;
 context?:{batchId:string;mode:string;difficulty:'基础'|'进阶'|'综合'};
 artifact?:{id:string;createdAt:string;output:StudioBatchOutput};
};
export function studioBatchOutput(plan:Pick<StudioPlan,'kind'|'goal'|'sources'>,
 items:(NonNullable<StudioBatchOutput['quiz']>[number]|StudioBatchOutput['cards'][number])[]):StudioBatchOutput;
