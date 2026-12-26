export type ExperimentAdvice={
 checks:Array<{criterion:string;status:'supported'|'missing'|'verify';evidence:string;note:string}>;
 feedback:string;
};
export const experimentReviewSystem:string;
export function parseExperimentQuestion(question:string):{acceptance:string;submission:string;attachmentCount:number}|null;
export function parseExperimentAdvice(raw:string,question:string):ExperimentAdvice|null;
