import type {AssignmentItem,WorkDetail} from './teaching-api.ts';

export type AssignmentReviewItem={
 itemId:string;type:AssignmentItem['type'];question:string;max:number;
 options?:string[];referenceAnswer?:string;answer:string;
};
export type AssignmentAdvice={
 items:Array<{itemId:string;score:number|null;reason:string;evidence:string;feedback:string}>;
};
export const assignmentReviewSystem:string;
export function assignmentReviewItems(work:WorkDetail):AssignmentReviewItem[];
export function parseAssignmentQuestion(question:string):{items:AssignmentReviewItem[]}|null;
export function matchesAssignmentQuestion(work:WorkDetail,question:string):boolean;
export function parseAssignmentAdvice(raw:string,question:string):AssignmentAdvice|null;
