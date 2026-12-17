import type {Store,User,CourseChat,AgentChat} from './identity.ts';
import {activeUser,courseIds,visibleCourseChats} from './identity.ts';
import {materialLocation} from './course-materials.ts';
export type NoteSection={book:string;chapter:string};
export function noteSections(n:Pick<LearningNote,'book'|'chapter'|'sections'>):NoteSection[]{return n.sections?.length?n.sections:n.book||n.chapter?[{book:n.book||'',chapter:n.chapter||''}]:[]}
export type AgentNoteSnapshot=AgentChat&{agentId:string;index:number};
export type LearningNote={id:string;title:string;content:string;courseId?:number;courseName?:string;material?:string;book?:string;chapter?:string;sections?:NoteSection[];createdAt:string;updatedAt:string;origin:'手工记录'|'课程对话'|'旧笔记'|'Studio'|'分身对话';sourceArtifactId?:string;sourceVersions?:Record<string,string>;sourceMaterials?:string[];chatSnapshot?:CourseChat;agentSnapshot?:AgentNoteSnapshot;citationLabels?:Record<string,string[]>};
export function notesFor(s:Store,u:User):LearningNote[]{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端')return [];
 return s.personal[actor.id]?.learningNotes||[];
}
export function saveLearningNote(s:Store,u:User,input:{id?:string;title:string;content:string;courseId?:number;material?:string;origin?:LearningNote['origin'];sourceArtifactId?:string;sourceVersions?:Record<string,string>;sourceMaterials?:string[];chatSnapshot?:CourseChat;agentSnapshot?:AgentNoteSnapshot;citationLabels?:Record<string,string[]>}):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端')return s;
 const p=s.personal[actor.id];if(!p)return s;
 const all=p.learningNotes||[],old=all.find(n=>n.id===input.id),title=input.title.trim(),content=input.content.trim();
 if(input.agentSnapshot&&all.some(n=>n.agentSnapshot?.agentId===input.agentSnapshot?.agentId&&n.agentSnapshot?.index===input.agentSnapshot?.index))return s;
 if(input.chatSnapshot&&all.some(n=>n.courseId===input.courseId&&n.chatSnapshot?.time===input.chatSnapshot?.time))return s;
 if(input.sourceArtifactId&&all.some(n=>n.sourceArtifactId===input.sourceArtifactId))return s;
 if(input.id&&!old||!title||title.length>120||!content||content.length>20000)return s;
 const unchanged=old&&old.courseId===input.courseId&&old.material===input.material;
 if((old?.chatSnapshot||old?.agentSnapshot||old?.sourceArtifactId||old?.sourceMaterials?.length)&&!unchanged)return s;
 const course=input.courseId&&courseIds(s,actor).includes(input.courseId)?s.courses.find(c=>c.id===input.courseId):undefined;
 if(!unchanged&&(input.courseId&&!course||input.material&&!course?.materials.includes(input.material)))return s;
 if(input.sourceMaterials?.some(m=>!course?.materials.includes(m)||input.sourceVersions?.[m]&&course.materialAssets?.[m]?.id!==input.sourceVersions[m]))return s;
 const loc=course&&input.material?materialLocation(course,input.material):undefined,now=new Date().toISOString();
 const sections=unchanged?old.sections:course?[...new Map((input.sourceMaterials||(input.material?[input.material]:[])).flatMap(m=>{const loc=materialLocation(course,m);return loc?[[JSON.stringify([loc.book,loc.chapter]),loc] as const]:[]})).values()]:undefined;
 const row:LearningNote={id:old?.id||crypto.randomUUID(),title,content,courseId:unchanged?old.courseId:course?.id,courseName:unchanged?old.courseName:course?.name,material:unchanged?old.material:input.material||undefined,book:unchanged?old.book:loc?.book,chapter:unchanged?old.chapter:loc?.chapter,sections,createdAt:old?.createdAt||now,updatedAt:now,origin:old?.origin||input.origin||'手工记录',sourceArtifactId:old?.sourceArtifactId||input.sourceArtifactId,sourceMaterials:old?.sourceMaterials||input.sourceMaterials,sourceVersions:unchanged?old?.sourceVersions:input.sourceVersions||((course&&input.material&&course.materialAssets?.[input.material])?{[input.material]:course.materialAssets[input.material].id}:undefined),chatSnapshot:old?.chatSnapshot||input.chatSnapshot,agentSnapshot:old?.agentSnapshot||input.agentSnapshot,citationLabels:old?.citationLabels||input.citationLabels};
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

/** Save an actual authorized answer; selected files are not presented as citations. */
export function saveCourseChatNote(s:Store,u:User,courseId:number,time:number):Store{
 const m=visibleCourseChats(s,u,courseId).find(x=>x.time===time);
 if(!m)return s;
 const course=s.courses.find(c=>c.id===courseId);
 if(!course)return s;
 const versions=Object.fromEntries(m.sources.flatMap(name=>course.materialAssets?.[name]?[[name,course.materialAssets[name].id]]:[]));
 if(m.documentRef)versions[m.documentRef.material]=m.documentRef.assetId;
 return saveLearningNote(s,u,{title:m.q.slice(0,120),content:m.a,courseId,material:m.documentRef?.material,origin:'课程对话',sourceMaterials:[...m.sources],sourceVersions:versions,chatSnapshot:{...m,sources:[...m.sources]},citationLabels:m.documentRef?{[m.documentRef.material]:[m.documentRef.label]}:undefined});
}
export function noteSourceAllowed(s:Store,u:User,n:LearningNote):boolean{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='学生端')return false;
 if(n.agentSnapshot&&(!n.agentSnapshot.reusable||!noteAgentOriginalAllowed(s,u,n)))return false;
 if(n.chatSnapshot?.a.includes('【本人课程学习记忆】'))return false;
 if(n.courseId===undefined)return !n.courseName&&!(n.sourceMaterials?.length)&&!n.chatSnapshot;
 const course=courseIds(s,actor).includes(n.courseId)?s.courses.find(c=>c.id===n.courseId):undefined;
 if(!course)return false;
 return (n.sourceMaterials||(n.material?[n.material]:[])).every(m=>course.materials.includes(m)&&(!n.sourceVersions?.[m]||course.materialAssets?.[m]?.id===n.sourceVersions[m]))&&(!n.chatSnapshot||visibleCourseChats(s,actor,n.courseId).some(m=>m.time===n.chatSnapshot?.time));
}

/** Historical messages without verified provenance can be kept privately, not re-indexed. */
export function saveAgentChatNote(s:Store,u:User,agentId:string,index:number):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端'||!Number.isInteger(index)||index<0)return s;
 const m=s.personal[actor.id]?.agentChats?.[agentId]?.[index];if(!m)return s;
 const match=/^course-assistant-(\d+)$/.exec(agentId),courseId=m.courseId??(match?Number(match[1]):undefined);
 if(courseId!==undefined&&!courseIds(s,actor).includes(courseId))return s;
 return saveLearningNote(s,actor,{title:m.q.slice(0,120),content:m.a,courseId,origin:'分身对话',agentSnapshot:{...m,agentId,index,courseId}});
}
export function noteAgentOriginalAllowed(s:Store,u:User,n:LearningNote):boolean{
 const actor=activeUser(s,u.id),ref=n.agentSnapshot;
 if(actor?.role!=='学生端'||!ref)return false;
 if(ref.courseId!==undefined&&!courseIds(s,actor).includes(ref.courseId))return false;
 const m=s.personal[actor.id]?.agentChats?.[ref.agentId]?.[ref.index];
 return !!m&&m.q===ref.q&&m.a===ref.a;
}
