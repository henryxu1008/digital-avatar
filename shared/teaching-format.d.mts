export const teachingQuizInstructions:string;
export function teachingQuizDraft(raw:unknown,sourceCount:number):{
 source:number;type:import('./question-types.ts').BankQuestion['type'];point:string;question:string;explanation:string;
 options:string[];matchingLeft:string[];matchingRight:string[];blankAnswers:string[][];correct:number;
 correctAnswers:number[];answer:string;tolerance:number;
}|undefined;
export const teachingSystem:string;
export const classroomPromptPrefix:string;
export const classroomPromptInstructions:string;
export function sanitizeCoverageReview(value?:string):string;
export function isStudentPromptRequest(mode:string,question?:string):boolean;
export function isExplicitPrepReview(question:string):boolean;
export function teachingIntent(mode:string,question?:string):'classroom-prompts'|'prompts'|'repair'|'lesson'|'coverage'|'material-revision'|'teacher-plan'|'direct'|'other';
export function normalizeTeachingOutput(raw:unknown,sourceCount:number,mode:string,requestQuestion?:string,prepStage?:'review'|'supplement'|'guide'):string|null;
export function validTeachingOutput(raw:string,sourceCount:number,mode?:string,requestQuestion?:string,prepStage?:'review'|'supplement'|'guide'):boolean;
export function teachingQuizBatchSpec(question:string):{type:string;count:number}|null|undefined;
export function teachingOutputIssue(raw:string,sourceCount:number,mode:string,requestQuestion?:string,prepStage?:'review'|'supplement'|'guide'):string;
export function lessonRepair(normalized:string,sources:{id:string;material:string;section:string;text:string}[],mode:string,question:string):{
 repairSystem:string;repairInput:string;repairTokens:number;applyRepair(raw:string):string;
};
