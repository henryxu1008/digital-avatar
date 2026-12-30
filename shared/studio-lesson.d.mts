import type {StudioBatchOutput} from './studio-batch.mjs';
export type Derivation={condition:string;symbols:string;start:string;step:string;result:string};
export type LessonNotes={
 lessons:{topic:string;explain:string;application:string;derivation?:Derivation}[];
 comparisons:{topic:string;left:string;right:string;axis:string;common:string;difference:string}[];
};
export function lessonMap(output:StudioBatchOutput):StudioBatchOutput;
export function lessonLines(lesson:LessonNotes['lessons'][number]):string[];
type Comparison=LessonNotes['comparisons'][number];
export function comparisonLines(comparison:Comparison):string[];
export function comparisonTopics<T extends {id:string;parent:string|null;source:string;evidence:string;text:string}>(outline:T[],comparison:Comparison):T[]|undefined;
