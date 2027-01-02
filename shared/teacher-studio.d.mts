import type {StudioPlan,StudioBatchOutput,TeacherStudioDraftFields,TeacherStudioContinuation} from './studio-batch.mjs';
export const teacherStudioKinds:readonly string[];
type Actor={iss:string;sub:string;role:string};
export function teacherCardCountParts(plan:StudioPlan):[string,number][];
export function teacherStudioIntent(actor:Actor,plan:StudioPlan):string;
export function teacherStudioId(actor:Actor,plan:StudioPlan):Promise<string>;

export function teacherDraftFields(title:string,output:StudioBatchOutput):TeacherStudioDraftFields;
export function teacherDraftPayload(draft:TeacherStudioDraftFields):string;
export function validTeacherDraft(draft:TeacherStudioDraftFields,output:StudioBatchOutput):boolean;
export function teacherDraftOutput(draft:TeacherStudioDraftFields,output:StudioBatchOutput):StudioBatchOutput;
export function teacherStudioContinuation(plan:StudioPlan,digest:string,output:StudioBatchOutput):TeacherStudioContinuation;
export function teacherContinuationPayload(continuation:TeacherStudioContinuation):string;
