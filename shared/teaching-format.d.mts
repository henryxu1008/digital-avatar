export const teachingSystem:string;
export function sanitizeCoverageReview(value?:string):string;
export function isStudentPromptRequest(mode:string,question?:string):boolean;
export function teachingIntent(mode:string,question?:string):'prompts'|'repair'|'lesson'|'coverage'|'material-revision'|'teacher-plan'|'direct'|'other';
export function normalizeTeachingOutput(raw:unknown,sourceCount:number,mode:string,requestQuestion?:string):string|null;
export function validTeachingOutput(raw:string,sourceCount:number,mode?:string,requestQuestion?:string):boolean;
export function teachingOutputIssue(raw:string,sourceCount:number,mode:string,requestQuestion?:string):string;
