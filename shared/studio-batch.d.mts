export type StudioSource={id:string;material:string;section:string;text:string};
export type StudioPlan={
 id:string;courseId:number;modelId:number;revision:number;kind:'自测题'|'记忆闪卡';
 count:number;goal:string;avoidQuestion:string;sources:StudioSource[];
};
export type StudioQuestion={question:string;options:string[];answer:string;explanation:string;evidence:string;source:string;label:string};
export type StudioCard={heading:string;text:string;evidence:string;source:string;label:string};
export type StudioInput={question:string;kind?:'记忆闪卡';previous:string[];sources:StudioSource[];avoidQuestion?:string;count?:number;cardCount?:number};
export type StudioStepRequest={action:'course-ai-quiz'|'course-ai-studio';id:string;courseId:number;modelId:number;revision:number;input:string};
export const quizSystem:string;
export function studioStep(plan:StudioPlan,titles:string[]):StudioInput;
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
 kind:StudioPlan['kind'];focus?:string;
 cards:{heading:string;text:string;source:string;label:string;evidence?:string;review?:StudioReview}[];
 quiz?:(Omit<StudioQuestion,'evidence'|'explanation'>&{evidence?:string;explanation?:string;review?:StudioReview})[];
};
export type StudioSummary={
 id:string;courseId:number;kind:StudioPlan['kind'];count:number;goal:string;
 createdAt:string;updatedAt:string;saved:number;state:StudioBatchView['state'];
};
export type StudioRecord=StudioBatchView&{
 plan:StudioPlan;createdAt:string;updatedAt:string;
 context?:{batchId:string;mode:string;difficulty:'基础'|'进阶'|'综合'};
 artifact?:{id:string;createdAt:string;output:StudioBatchOutput};
};
export function studioBatchOutput(plan:Pick<StudioPlan,'kind'|'goal'|'sources'>,
 items:(NonNullable<StudioBatchOutput['quiz']>[number]|StudioBatchOutput['cards'][number])[]):StudioBatchOutput;
