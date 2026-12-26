import type {Store,User} from './identity.ts';
import type {ExperimentRun} from './experiments.ts';
import {pendingExperimentReview} from './experiments.ts';
import {parseExperimentAdvice,parseExperimentQuestion} from '../shared/experiment-review.mjs';
import type {ExperimentAdvice} from '../shared/experiment-review.mjs';

// Kept locally, separate from the question sent to the teaching gateway.
export function experimentReviewRef(run:ExperimentRun){
 return {runId:run.id,assignmentId:run.assignmentId,studentId:run.studentId,
  submittedAt:run.submittedAt,submissionCount:run.submissions?.length??0};
}
export type ExperimentReviewRef=ReturnType<typeof experimentReviewRef>;
export type SavedExperimentAdvice={requestId:string;experiment:ExperimentReviewRef;question:string;advice:ExperimentAdvice};

export function sameExperimentSubmission(a:ExperimentReviewRef|undefined,b:ExperimentReviewRef|undefined){
 return !!a&&!!b&&a.runId===b.runId&&a.assignmentId===b.assignmentId&&a.studentId===b.studentId&&
  a.submittedAt===b.submittedAt&&a.submissionCount===b.submissionCount;
}

// The teacher can redact or shorten the submitted text. Criteria and attachment
// count always come from the assigned version, never the current template.
export function currentExperimentQuestion(store:Store,user:User,courseId:number,ref:ExperimentReviewRef|undefined,question:string){
 if(!ref?.submittedAt)return false;
 const review=pendingExperimentReview(store,user,ref.runId);
 if(!review)return false;
 const {run,assignment}=review;
 if(run.courseId!==courseId||!(assignment.courseIds?.length?assignment.courseIds.includes(courseId):assignment.courseId===courseId)||
  !sameExperimentSubmission(ref,experimentReviewRef(run))||!run.result?.trim()&&!run.evidence?.some(e=>e.content.trim()))return false;
 const input=parseExperimentQuestion(question);
 return !!input&&input.acceptance===assignment.acceptance&&input.attachmentCount===(run.attachments?.length??0);
}

export function experimentAdviceFor(store:Store,user:User,runId:string){
 const draft=store.personal[user.id]?.experimentAdvice?.find(d=>d.experiment.runId===runId);
 if(!draft)return;
 const usage=store.teachingUsage?.find(t=>t.id===draft.requestId&&t.userId===user.id&&t.mode==='实验验收');
 if(usage&&currentExperimentQuestion(store,user,usage.courseId,draft.experiment,draft.question)&&
  parseExperimentAdvice(JSON.stringify(draft.advice),draft.question))return draft;
}

export {maskStudentDetails} from './experiment-preview.ts';
