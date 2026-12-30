import type {StudioSource} from './studio-batch.mjs';
export type OutlineKind='思维导图'|'课件PPT';
export function documentPlanIssue(plan:import('./studio-batch.mjs').StudioPlan):string|null;
export function publishOutline(value:{kind:OutlineKind;cards:unknown[]}):string;
export function publicOutlineContent(content:string,kind?:string):string;
export type OutlineTopic={id:string;parent:string|null;heading:string;text:string;source:string;evidence:string};
export type OutlineNode={topic:string;heading:string;text:string};
export type OutlineSlide={topic:string;type:'objective'|'concept'|'example'|'practice'|'summary';heading:string;bullets:string[];bulletTopics?:string[]};
export type OutlineInput={
 teaching?:1;
 layer?:{index:number;prior:string[]};
 patch?:import('./studio-patch.mjs').LessonPatch;
 semantic?:import('./studio-course.mjs').SemanticPair[];
 outlineVersion:2;kind:OutlineKind;question:string;mode:string;goal:string;difficulty:'基础'|'进阶'|'综合';
 sources:StudioSource[];outline?:OutlineTopic[];course?:import('./studio-course.mjs').CourseWindow
};
type Rendered={teaching?:import('./studio-lesson.mjs').LessonNotes;semantic?:OutlineInput['semantic'];outline:OutlineTopic[];cards:{heading:string;text:string;source:string;label:string;evidence:string;parent?:number|null}[]}&
 ({kind:'思维导图';nodes:OutlineNode[]}|{kind:'课件PPT';slides:OutlineSlide[]});
export function outlineInputIssue(input:OutlineInput):string|null;
export function overviewIssue(slides:OutlineSlide[],outline:OutlineTopic[]):string|null;
export function hasOutlineEvidence(sources:StudioSource[]):boolean;
export function chapterSources(sources:StudioSource[]):{id:string;material:string;section:string;sources:StudioSource[]}[];
export function outlinePrompt(input:OutlineInput):string;
export function readOutlineResult(input:OutlineInput,raw:string):{issue:null;output:Rendered}|{issue:string;output?:never};
