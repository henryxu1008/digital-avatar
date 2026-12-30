import type {StudioSource} from './studio-batch.mjs';
export const coursePartSize:12;
export function chapterQuestion(kind:'course'|'theme',members:{heading:string}[],evidence:string,group?:number):{text:string;compares:boolean};
export type SemanticTerm={name:string;aliases:string[];mentions:{chapter:number;term:string;evidence:string}[]};
export type SemanticPair={from:number;to:number;kind:'same'|'infer'|'related';left:string;right:string;term:string;other:string;reason:string;uses?:string};
export type CourseIndex={
 reviewed?:{
  base:string;
  points:{id:string;name:string;description:string;conditions:string;counterexample:string;aliases:string[];chapters:number[]}[];
  prerequisites:[number,number][];
  declined:[number,number,SemanticPair['kind']][];
 };
 terms?:SemanticTerm[];
 inferred?:SemanticPair[];
 chapters:{id:number;part:number;material:string;section:string;focus?:string}[];
 links:{from:number;to:number;kind:'requires'|'reference';evidence:string}[];
 repeats:{from:number;to:number}[];
 concepts?:{from:number;to:number;term:string}[];
};
export type CourseWindow={
 revisit?:number[];
 version:1|2;digest:string;total:number;part:number;ids:number[];
 links:[number,number,'requires'|'reference'|'repeat'|'concept'][];
 repeats:[number,number,number,number][];
 focus:[number,number,number][];
};
export function courseWindowIssue(window:CourseWindow,sources:StudioSource[]):string|null;
export function orderedCourse(window:CourseWindow):CourseWindow;
export function courseOrder(window:CourseWindow):number[];
export function arrangeCourse<T extends {theme:string}>(window:CourseWindow|undefined,chapters:unknown[],keys:string[],members:T[]):{keys:string[];members:T[];interleave?:boolean};
export function courseGuidance(window:CourseWindow):string;
export function courseBridge(window:CourseWindow,members:{ordinal:number;heading:string}[],evidence:string):{text:string;ordinals:number[]}|undefined;
