import {hiddenNoteCount} from './resource-records.ts';
import {hiddenChatCount} from './chat-references.ts';
import type {Course,Store} from './identity';
import {quizReferenceCount} from './quiz-index.ts';
import type {MaterialAsset} from './course-file-meta';
export type ArchivedCourseMaterial={courseId:number;name:string;asset:MaterialAsset;location?:MaterialLocation;archivedAt:string};
export function courseAssetInUse(s:Store,id:string){
 return [...s.courses,...(s.archivedCourses||[]),...(s.archivedDemoCourses||[])].some(c=>Object.values(c.materialAssets||{}).some(a=>a.id===id))||(s.courseMaterialArchive||[]).some(a=>a.asset.id===id)
  ||(s.officialKnowledge||[]).some(k=>k.entries.some(e=>e.asset?.id===id))
  ||Object.values(s.personal).some(p=>p.knowledgeBases?.some(k=>k.entries.some(e=>e.asset?.id===id)));
}
export function archiveReferencedMaterial(s:Store,c:Course,name:string):ArchivedCourseMaterial[]{
 const existing=s.courseMaterialArchive||[],asset=c.materialAssets?.[name];
 if(!asset||!materialReferenceCount(s,c.id,name)||existing.some(a=>a.courseId===c.id&&a.asset.id===asset.id))return existing;
 return [{courseId:c.id,name,asset,location:materialLocation(c,name),archivedAt:new Date().toISOString()},...existing];
}
export type MaterialLocation={book:string;chapter:string};
export type MaterialOutline=Record<string,MaterialLocation>;
export function cleanMaterialOutline(materials:string[],outline?:MaterialOutline):MaterialOutline{
 return Object.fromEntries(materials.flatMap(name=>{const loc=outline&&Object.hasOwn(outline,name)?outline[name]:undefined;if(!loc||typeof loc.book!=='string'||typeof loc.chapter!=='string')return [];const book=loc.book.trim().slice(0,100),chapter=loc.chapter.trim().slice(0,100);return book&&chapter?[[name,{book,chapter}]]:[]}));
}
export function listedMaterials(names:string[],allowed:string[]){
 const members=new Set(allowed);
 return names.filter(name=>members.has(name));
}
// A caller traversing c.materials has already verified membership. Scanning
// the entire list again for each row would make a large catalog quadratic.
export function listedMaterialLocation(c:Course,name:string):MaterialLocation|undefined{
 if(c.materialOutline&&Object.hasOwn(c.materialOutline,name))return c.materialOutline[name];
}
export function materialLocation(c:Course,name:string):MaterialLocation|undefined{
 return c.materials.includes(name)?listedMaterialLocation(c,name):undefined;
}
export function materialSections(c:Course){
 const books=new Map<string,Map<string,string[]>>();
 const unassigned:string[]=[];
 for(const name of c.materials){const loc=listedMaterialLocation(c,name);if(!loc){unassigned.push(name);continue}let chapters=books.get(loc.book);if(!chapters){chapters=new Map();books.set(loc.book,chapters)}const files=chapters.get(loc.chapter)||[];files.push(name);chapters.set(loc.chapter,files)}
 return {books:[...books].map(([book,chapters])=>({book,chapters:[...chapters].map(([chapter,files])=>({chapter,files}))})),unassigned};
}
export function relocateMaterial(c:Course,oldName:string,newName:string,book:string,chapter:string):Course{
 if(!c.materials.includes(oldName)||!newName.trim()||newName!==oldName&&c.materials.includes(newName)||!!book.trim()!==!!chapter.trim())return c;
 const outline=cleanMaterialOutline(c.materials,c.materialOutline);
 delete outline[oldName];
 const materials=c.materials.map(n=>n===oldName?newName:n);
 if(book.trim()&&chapter.trim())Object.defineProperty(outline,newName,{value:{book:book.trim(),chapter:chapter.trim()},enumerable:true,configurable:true,writable:true});
 return {...c,materials,materialOutline:cleanMaterialOutline(materials,outline)};
}
/** Counts references without exposing private student content. */
export function materialReferenceCount(s:Store,courseId:number,name:string){
 const asset=s.courses.find(c=>c.id===courseId)?.materialAssets?.[name];
 const personal=Object.values(s.personal);
 return (s.quizQuestions||[]).filter(q=>q.courseId===courseId&&q.material===name).length
  +quizReferenceCount(s,courseId,name)
  +hiddenChatCount(s,courseId,name)
  +hiddenNoteCount(s,courseId,name)
  +(s.studyInterventions||[]).filter(x=>x.courseId===courseId&&x.material===name).length
  +s.works.filter(w=>w.courseId===courseId&&(w.sourceQuestion?.material===name||w.items?.some(i=>i.material===name))).length
  +personal.reduce((n,p)=>n+(p.courseChats||[]).filter(c=>c.courseId===courseId&&(c.sources.includes(name)||c.documentRef?.material===name)).length
   +[...(p.learningNotes||[]),...(p.publishedStudentMaterials||[])].filter(note=>note.courseId===courseId&&(note.material===name||note.sourceMaterials?.includes(name)||!!asset&&note.sourceVersions?.[name]===asset.id)).length,0);
}
