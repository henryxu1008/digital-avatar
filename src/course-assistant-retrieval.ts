import type {Store,User} from './identity.ts';
import {activeUser,courseIds,resolvePublishedCourseQA,courseQAForCourse} from './identity.ts';
import {listedMaterials} from './course-materials.ts';
import {documentMatcher} from './course-file-meta.ts';
import {teachingMatcher,teachingCoverageMatcher,type ContextLimits} from './teaching-intelligence.ts';
import {visitCourseText} from './course-file-store.ts';
import {historyContext,currentProject} from './local-persistence.ts';
import {source} from './account-records.ts';
import {StoreConflict} from './history-storage.ts';

export function courseRetrievalKey(s:Store,courseId:number|undefined,question:string,selected?:string[]){
 if(courseId===undefined||!question.trim())return '';
 const c=s.courses.find(x=>x.id===courseId);
 return c?JSON.stringify([courseId,question.trim(),(selected?listedMaterials(c.materials,selected):c.materials).map(m=>[m,c.materialAssets?.[m]?.id]),courseQAForCourse(s,courseId).map(q=>[q.id,q.version,q.enabled,q.question])]):'';
}

export async function retrieveCourseDocument(s:Store,user:User,courseId:number,question:string,selected?:string[]){
 const actor=activeUser(s,user.id),course=s.courses.find(c=>c.id===courseId);
 if(!actor||!course||!courseIds(s,actor).includes(courseId)||resolvePublishedCourseQA(s,actor,courseId,question))return {hit:undefined,unavailable:false};
 const materials=selected?listedMaterials(course.materials,selected):course.materials;
 const result=await searchCourseFiles(s,user,courseId,materials,question);
 return {hit:result.hit,unavailable:result.unavailable.length>0};
}

export async function searchCourseFiles(store:Store,user:User,courseId:number,materials:string[],question:string,
 options:{context?:ContextLimits;coverage?:boolean;check?:()=>void;progress?:(done:number)=>void}={}){
 const ref=source(store),course=store.courses.find(c=>c.id===courseId);
 if(!course)throw new StoreConflict();
 const allowed=new Set(course.materials);
 if(materials.some(name=>!allowed.has(name)))throw new StoreConflict();
 const files:string[]=[],unavailable:string[]=[];
 const coverage=options.coverage?teachingCoverageMatcher(options.context):undefined;
 const local=options.context||coverage?undefined:documentMatcher(question);
 const ai=options.context&&!coverage?teachingMatcher(question,options.context):undefined;
 const matcher=coverage||ai||local!;
 let checked:Store|undefined;
 function check(){
  options.check?.();
  const current=ref?currentProject():store;
  if(ref){
   const ctx=historyContext(current);
   if(!ctx||source(current)!==ref||ctx.actor!==user.id)throw new StoreConflict();
   ctx.check();
  }
  if(current===checked)return;
  const actor=activeUser(current,user.id),active=current.courses.find(c=>c.id===courseId);
  if(!actor||!active||!courseIds(current,actor).includes(courseId)||materials.some(m=>active.materialAssets?.[m]?.id!==course?.materialAssets?.[m]?.id))throw new StoreConflict();
  checked=current;
 }
 check();
 for(const material of materials){
  const asset=course.materialAssets?.[material];
  if(asset){
   let visited=false;
   const visit=(label:string,text:string)=>{visited=true;matcher.add(material,asset.id,label,text)};
   try{
    // School originals must pass the current edition/permission check.
    // Their opaque file IDs are never keys in the local demo search index.
    if(asset.demo||asset.school){
     const {loadCourseSections}=await import('./course-files');
     const sections=await loadCourseSections(asset);
     check();
     for(const {label,text} of sections)visit(label,text);
    }else await visitCourseText(asset.id,matcher.terms,coverage?.fallback??ai?.fallback??(()=>false),visit,check);
    files.push(material);
   }catch(error){
    check();
    if(visited)throw error;
    unavailable.push(material);
   }
  }else unavailable.push(material);
  options.progress?.(files.length+unavailable.length);
 }
 check();
 const sample=coverage?.result();
 return {files,unavailable,hit:local?.hit(),hits:sample?.hits??ai?.hits()??[],coverageScope:sample?.scope};
}
