import type {Store,User} from './identity.ts';
import {activeUser,courseIds,resolvePublishedCourseQA,courseQAForCourse} from './identity.ts';
import {matchDocumentSections} from './course-file-meta.ts';

export function courseRetrievalKey(s:Store,courseId:number|undefined,question:string,selected?:string[]){
 if(courseId===undefined||!question.trim())return '';
 const c=s.courses.find(x=>x.id===courseId);
 return c?JSON.stringify([courseId,question.trim(),c.materials.filter(m=>!selected||selected.includes(m)).map(m=>[m,c.materialAssets?.[m]?.id]),courseQAForCourse(s,courseId).map(q=>[q.id,q.version,q.enabled,q.question])]):'';
}

export async function retrieveCourseDocument(s:Store,user:User,courseId:number,question:string,selected?:string[]){
 const actor=activeUser(s,user.id),course=s.courses.find(c=>c.id===courseId);
 if(!actor||!course||!courseIds(s,actor).includes(courseId)||resolvePublishedCourseQA(s,actor,courseId,question))return {hit:undefined,unavailable:false};
 const {loadCourseFile}=await import('./course-files');
 const materials=course.materials.filter(m=>!selected||selected.includes(m));
 const results=await Promise.all(materials.map(material=>{
  const asset=course.materialAssets?.[material];
  return asset?loadCourseFile(asset).then(doc=>({material,assetId:asset.id,sections:doc.sections})).catch(()=>null):Promise.resolve(null);
 }));
 return {hit:matchDocumentSections(results.filter((x):x is NonNullable<typeof x>=>x!==null),question),unavailable:results.some(x=>x===null)};
}
