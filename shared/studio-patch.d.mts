import type {Catalogue} from './graph-review.ts';
import type {StudioRecord,StudioPlan} from './studio-batch.mjs';

export type LessonPatch={
 candidates?:import('./studio-course.mjs').SemanticPair[];
 revision:number;previous:string;digest:string;root:string;themes:string[];
 slots:{from:number;theme:number;keep?:{heading:string;evidence:string;page?:{
  type:'concept'|'example'|'practice';bullets:string[];focus:string
 }}}[]
};
export function buildPatch(record:StudioRecord,before:Catalogue,after:Catalogue,plan:StudioPlan,revision:number):LessonPatch|undefined;
