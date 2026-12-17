import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {materialLocation} from './course-materials.ts';
export type LearningNote={id:string;title:string;content:string;courseId?:number;courseName?:string;material?:string;book?:string;chapter?:string;createdAt:string;updatedAt:string;origin:'手工记录'|'课程对话'|'旧笔记'|'Studio';sourceArtifactId?:string;sourceVersions?:Record<string,string>;sourceMaterials?:string[]};
export function notesFor(s:Store,u:User):LearningNote[]{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端')return [];
 return s.personal[actor.id]?.learningNotes||[];
}
export function saveLearningNote(s:Store,u:User,input:{id?:string;title:string;content:string;courseId?:number;material?:string;origin?:LearningNote['origin'];sourceArtifactId?:string;sourceVersions?:Record<string,string>;sourceMaterials?:string[]}):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端')return s;
 const p=s.personal[actor.id];if(!p)return s;
 const all=p.learningNotes||[],old=all.find(n=>n.id===input.id),title=input.title.trim(),content=input.content.trim();
 if(input.sourceArtifactId&&all.some(n=>n.sourceArtifactId===input.sourceArtifactId))return s;
 if(input.id&&!old||!title||title.length>120||!content||content.length>20000)return s;
 const unchanged=old&&old.courseId===input.courseId&&old.material===input.material;
 if(old?.sourceMaterials?.length&&!unchanged)return s;
 const course=input.courseId&&courseIds(s,actor).includes(input.courseId)?s.courses.find(c=>c.id===input.courseId):undefined;
 if(!unchanged&&(input.courseId&&!course||input.material&&!course?.materials.includes(input.material)))return s;
 if(input.sourceMaterials?.some(m=>!course?.materials.includes(m)||input.sourceVersions?.[m]&&course.materialAssets?.[m]?.id!==input.sourceVersions[m]))return s;
 const loc=course&&input.material?materialLocation(course,input.material):undefined,now=new Date().toISOString();
 const row:LearningNote={id:old?.id||crypto.randomUUID(),title,content,courseId:unchanged?old.courseId:course?.id,courseName:unchanged?old.courseName:course?.name,material:unchanged?old.material:input.material||undefined,book:unchanged?old.book:loc?.book,chapter:unchanged?old.chapter:loc?.chapter,createdAt:old?.createdAt||now,updatedAt:now,origin:old?.origin||input.origin||'手工记录',sourceArtifactId:old?.sourceArtifactId||input.sourceArtifactId,sourceMaterials:old?.sourceMaterials||input.sourceMaterials,sourceVersions:old?.sourceVersions||input.sourceVersions};
 return {...s,personal:{...s.personal,[actor.id]:{...p,learningNotes:old?all.map(n=>n.id===row.id?row:n):[row,...all]}}};
}
export function migrateLegacyNotes(s:Store,u:User):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端')return s;
 const p=s.personal[actor.id];if(!p?.notes.length)return s;
 const now=new Date().toISOString(),legacy:LearningNote[]=p.notes.map(content=>({id:crypto.randomUUID(),title:content.trim().split('\n')[0].slice(0,40)||'学习笔记',content,createdAt:now,updatedAt:now,origin:'旧笔记'}));
 return {...s,personal:{...s.personal,[actor.id]:{...p,notes:[],learningNotes:[...(p.learningNotes||[]),...legacy]}}};
}
export function removeLearningNote(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端'||!notesFor(s,actor).some(n=>n.id===id))return s;
 const p=s.personal[actor.id];return {...s,personal:{...s.personal,[actor.id]:{...p,learningNotes:notesFor(s,actor).filter(n=>n.id!==id)}}};
}
