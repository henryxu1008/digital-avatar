import type {Personal,Store} from './identity.ts';

// Use the same traversal for resident profiles and their sparse IDB links.
// It includes nested policies, course lists and legacy optional fields.
export function someCourseReference(value:unknown,match:(id:number)=>boolean,key=''):boolean{
 if(typeof value==='number')return Number.isFinite(value)&&/courseids?$/i.test(key)&&match(value);
 if(Array.isArray(value))return value.some(v=>someCourseReference(v,match,key));
 if(value&&typeof value==='object')return Object.entries(value).some(([k,v])=>someCourseReference(v,match,k));
 return false;
}

// A hidden catalog must still protect course history. Count every task and
// artifact, including a new artifact that uses a course already referenced by
// a task. Otherwise another tab can remove that task and clear the last key.
export type CatalogReferences={courses:number[];counts:Record<number,number>};
function ordered(counts:Record<number,number>):CatalogReferences{
 return {courses:Object.keys(counts).map(Number).sort((a,b)=>a-b),counts};
}
export function buildCatalogReferences(personal:Pick<Personal,'studioTasks'|'learningArtifacts'>):CatalogReferences{
 const counts:Record<number,number>={};
 for(const list of [personal.studioTasks,personal.learningArtifacts]){
  for(const {courseId} of list??[]){
   if(courseId!==undefined&&Number.isFinite(courseId))counts[courseId]=(counts[courseId]??0)+1;
  }
 }
 return ordered(counts);
}

function valid(value:unknown):value is CatalogReferences{
 if(!value||typeof value!=='object')return false;
 const {courses,counts}=value as CatalogReferences;
 if(!Array.isArray(courses)||!counts||typeof counts!=='object'||Array.isArray(counts)||
    Object.keys(counts).length!==courses.length)return false;
 let last=-Infinity;
 for(const id of courses){
  if(!Number.isFinite(id)||id<=last||!Object.hasOwn(counts,id)||!Number.isSafeInteger(counts[id])||counts[id]<1)return false;
  last=id;
 }
 return true;
}
function additionsOnly(before:CatalogReferences,next:CatalogReferences){
 let added=next.courses.length>before.courses.length;
 for(const id of before.courses){
  const count=next.counts[id]??0;
  if(count<before.counts[id])return false;
  if(count>before.counts[id])added=true;
 }
 return added;
}

// Concurrent inserts in separate tabs can add the same course or different
// courses. A removed reference needs a fresh projection, never a blind union.
export function mergeCatalogReferences(before:unknown,after:unknown,current:unknown):CatalogReferences|undefined{
 if(!valid(before)||!valid(after)||!valid(current)||
    !additionsOnly(before,after)||!additionsOnly(before,current))return;
 const counts={...current.counts};
 for(const id of after.courses){
  const delta=after.counts[id]-(before.counts[id]??0);
  counts[id]=(counts[id]??0)+delta;
  if(!Number.isSafeInteger(counts[id]))return;
 }
 return ordered(counts);
}

const hidden=Symbol('hidden catalog references');
type View=Store&{[hidden]?:Set<number>};
const assembled=new WeakSet<View>();
export function attachCatalogReferences(view:View,part:CatalogReferences):void{
 // A fresh projection may inherit an old Set via object spread. Never mutate
 // it when combining the accounts outside this reader's selected scope.
 if(!assembled.has(view)){
  view[hidden]=new Set();
  assembled.add(view);
 }
 for(const id of part.courses)view[hidden]!.add(id);
}
export function hiddenCatalogReferences(view:View,id:number){
 return view[hidden]?.has(id)??false;
}
export function withoutCatalogReferences(view:View):Store{
 const {[hidden]:_,...plain}=view;
 return plain;
}
