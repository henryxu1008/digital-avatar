import type {AssignmentItem,WorkDetail} from './teaching-api.ts';

export type AssignmentReviewItem=Pick<AssignmentItem,'type'|'question'|'max'|'options'|'matchingLeft'|'matchingRight'|
 'blankCount'|'materialText'|'tolerance'|'referenceAnswer'>&{itemId:string;answer:string};
export type AssignmentAdvice={
 items:Array<{itemId:string;score:number|null;reason:string;evidence:string;feedback:string}>;
};
export const assignmentReviewSystem:string;
export function hasObjectiveReference(item:AssignmentItem):boolean;
export function assignmentReviewItems(work:Pick<WorkDetail,'studentId'|'studentName'|'items'>):AssignmentReviewItem[];
export function parseAssignmentQuestion(question:string):{items:AssignmentReviewItem[]}|null;
export function matchesAssignmentQuestion(work:WorkDetail,question:string):boolean;
export function parseLocalAssignmentAdvice(raw:string,question:string):AssignmentAdvice|null;
export function localAssignmentReviewSelection(items:AssignmentReviewItem[]):{input:string;skipped:number};
export function parseAssignmentAdvice(raw:string,question:string):AssignmentAdvice|null;
