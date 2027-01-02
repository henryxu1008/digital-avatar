import {isPersonalUser} from './personal-access.ts';
import type {Store,User,CourseChat,AgentChat,LearningMode} from './identity.ts';
import {activeUser,courseIds,visibleCourseChats,recordCourseChat} from './identity.ts';
import {materialLocation} from './course-materials.ts';
import type {ChatAttachment} from './chat-attachments.tsx';
import type {StudioOutput} from './studio-tasks.ts';
export type NoteSection={book:string;chapter:string};
export type StudentPrepPrompt={label:string;prompt:string};
export function noteSections(n:Pick<LearningNote,'book'|'chapter'|'sections'>):NoteSection[]{return n.sections?.length?n.sections:n.book||n.chapter?[{book:n.book||'',chapter:n.chapter||''}]:[]}
export type AgentNoteSnapshot=AgentChat&{agentId:string;index:number};
export type LearningNote={id:string;title:string;content:string;courseId?:number;courseName?:string;classIds?:string[];studentIds?:string[];material?:string;book?:string;chapter?:string;sections?:NoteSection[];attachments?:ChatAttachment[];createdAt:string;updatedAt:string;origin:'手工记录'|'课程对话'|'旧笔记'|'Studio'|'分身对话'|'自由对话';sourceArtifactId?:string;sourceVersions?:Record<string,string>;sourceMaterials?:string[];studioOutput?:import('./studio-tasks.ts').StudioOutput;chatSnapshot?:CourseChat;agentSnapshot?:AgentNoteSnapshot;citationLabels?:Record<string,string[]>;publishedForStudents?:boolean;studentScene?:LearningMode;studentDisplayMode?:'replace'|'supplement';studentPrompts?:StudentPrepPrompt[]};
export function isClassroomPromptShortcut(note:Pick<LearningNote,'title'|'origin'|'studentScene'|'studentPrompts'>):boolean{return note.origin==='课程对话'&&note.studentScene==='课堂答疑'&&note.studentPrompts?.length===3&&note.title.endsWith('· 课堂答疑快捷问题')}
export function learningNoteScene(note:Pick<LearningNote,'studentScene'|'studentPrompts'>):LearningMode{return note.studentPrompts?.length===3?'课堂答疑':note.studentScene||'课前预习'}
export function notesFor(s:Store,u:User):LearningNote[]{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return [];
 return (s.personal[actor.id]?.learningNotes||[]).filter(note=>note.publishedForStudents!==true);
}
/** Materials shared with students have their own collection, with legacy note records included for compatibility. */
export function publishedMaterialsForTeacher(s:Store,u:User,courseId?:number):LearningNote[]{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return [];
 const personal=s.personal[actor.id];if(!personal)return [];
 const rows=[...(personal.publishedStudentMaterials||[]),...(personal.learningNotes||[]).filter(note=>note.publishedForStudents===true)];
 return [...new Map(rows.filter(note=>courseId===undefined||note.courseId===courseId).map(note=>[note.id,note])).values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
/** Published teacher materials are visible in every learning scene for the matching course and class. */
export function teacherPublishedNotesForStudent(s:Store,u:User,courseId:number,materials:string[]=[]):LearningNote[]{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===courseId);
 if(actor?.role!=='学生端'||!course||!courseIds(s,actor).includes(courseId))return [];
 return Object.entries(s.personal).flatMap(([ownerId,personal])=>{
  const teacher=s.users.find(x=>x.id===ownerId);if(teacher?.role!=='教师端'||teacher.status!=='启用')return [];
  return publishedMaterialsForTeacher(s,teacher,courseId).filter(note=>{
   if(!note.courseId||!note.classIds?.includes(course.classId))return false;
   if(note.studentIds?.length&&!note.studentIds.includes(actor.id))return false;
   if(note.publishedForStudents!==true)return false;
   const source=s.courses.find(c=>c.id===note.courseId);
   if(!source||!(source.id===course.id||!!source.courseGroupId&&source.courseGroupId===course.courseGroupId))return false;
   if(note.sourceVersions&&Object.entries(note.sourceVersions).some(([name,id])=>source.materialAssets?.[name]?.id!==id))return false;
   const noteMaterials=note.sourceMaterials||(note.material?[note.material]:[]);
   if(noteMaterials.length&&materials.length&&!noteMaterials.some(m=>materials.includes(m)))return false;
   const sections=note.sections?.length?note.sections:note.book||note.chapter?[{book:note.book||'',chapter:note.chapter||''}]:[];
   if(!sections.length||!materials.length)return true;
   return materials.some(m=>{const location=materialLocation(course,m);return !!location&&sections.some(section=>section.chapter===location.chapter&&(!section.book||section.book===location.book))});
  }).map(note=>({...note,content:note.content.slice(0,6000),chatSnapshot:note.chatSnapshot?.teachingResult?{...note.chatSnapshot,teachingResult:{...note.chatSnapshot.teachingResult,review:undefined}}:note.chatSnapshot}));
 }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
export type TeacherStandaloneStudioShare=Pick<LearningNote,'id'|'title'|'content'|'createdAt'|'updatedAt'>&{studioOutput:StudioOutput;teacherName:string};
/** Standalone Studio flashcards explicitly published to one of the student's classes. */
export function teacherStandaloneStudioSharesForStudent(s:Store,u:User):TeacherStandaloneStudioShare[]{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端'||actor.status!=='启用')return [];
 const classIds=new Set(s.classes.filter(classroom=>classroom.studentIds.includes(actor.id)).map(classroom=>classroom.id));if(!classIds.size)return [];
 return Object.entries(s.personal).flatMap(([ownerId])=>{
  const teacher=s.users.find(item=>item.id===ownerId);if(teacher?.role!=='教师端'||teacher.status!=='启用')return [];
  const authorizedClassIds=new Set(s.courses.filter(course=>courseIds(s,teacher).includes(course.id)).map(course=>course.classId));
  return publishedMaterialsForTeacher(s,teacher).filter(note=>note.publishedForStudents===true&&!note.courseId&&note.origin==='Studio'&&note.studioOutput?.kind==='记忆闪卡'&&note.classIds?.some(id=>classIds.has(id)&&authorizedClassIds.has(id))&&(!note.studentIds?.length||note.studentIds.includes(actor.id))).map(note=>({id:note.id,title:note.title,content:note.content,createdAt:note.createdAt,updatedAt:note.updatedAt,studioOutput:note.studioOutput as StudioOutput,teacherName:teacher.name}));
 }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
export function saveLearningNote(s:Store,u:User,input:{id?:string;title:string;content:string;courseId?:number;classIds?:string[];studentIds?:string[];material?:string;book?:string;chapter?:string;attachments?:ChatAttachment[];origin?:LearningNote['origin'];sourceArtifactId?:string;sourceVersions?:Record<string,string>;sourceMaterials?:string[];studioOutput?:LearningNote['studioOutput'];chatSnapshot?:CourseChat;agentSnapshot?:AgentNoteSnapshot;citationLabels?:Record<string,string[]>;publishedForStudents?:boolean;studentScene?:LearningMode;studentDisplayMode?:LearningNote['studentDisplayMode'];studentPrompts?:StudentPrepPrompt[]}):Store{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return s;
 const p=s.personal[actor.id];if(!p)return s;
 const published=input.publishedForStudents===true,legacyNotes=p.learningNotes||[],all=published?publishedMaterialsForTeacher(s,actor):legacyNotes.filter(note=>note.publishedForStudents!==true),old=all.find(n=>n.id===input.id),title=input.title.trim(),content=input.content.trim();
 if(input.agentSnapshot&&all.some(n=>n.id!==old?.id&&n.agentSnapshot?.agentId===input.agentSnapshot?.agentId&&n.agentSnapshot?.index===input.agentSnapshot?.index))return s;
 if(input.chatSnapshot&&all.some(n=>n.id!==old?.id&&n.courseId===input.courseId&&n.chatSnapshot?.time===input.chatSnapshot?.time))return s;
 if(input.sourceArtifactId&&all.some(n=>n.id!==old?.id&&n.sourceArtifactId===input.sourceArtifactId))return s;
 if(input.id&&!old||!title||title.length>120||!content||content.length>20000)return s;
 const attachments=input.attachments===undefined?old?.attachments:input.attachments;
 if((attachments?.length||0)>5||new Set((attachments||[]).map(a=>a.id)).size!==(attachments||[]).length||(attachments||[]).some(a=>!a.id||!a.name||!Number.isFinite(a.size)||a.size<=0)||((attachments||[]).reduce((n,a)=>n+a.size,0)>20*1024*1024))return s;
 const unchanged=old&&old.courseId===input.courseId&&old.material===input.material&&(input.book===undefined||input.book===old.book)&&(input.chapter===undefined||input.chapter===old.chapter);
 if((old?.chatSnapshot||old?.agentSnapshot||old?.sourceArtifactId||old?.sourceMaterials?.length)&&!unchanged)return s;
 const course=input.courseId&&courseIds(s,actor).includes(input.courseId)?s.courses.find(c=>c.id===input.courseId):undefined;
 if(!unchanged&&(input.courseId&&!course||input.material&&!course?.materials.includes(input.material)))return s;
 const authorizedClassIds=new Set(s.courses.filter(c=>courseIds(s,actor).includes(c.id)).map(c=>c.classId));
 const classIds=input.classIds===undefined?old?.classIds:[...new Set(input.classIds)];
 if(classIds?.some(id=>!authorizedClassIds.has(id)))return s;
 const studentIds=input.studentIds?.length?[...new Set(input.studentIds)]:undefined;
 if(input.publishedForStudents&&actor.role!=='教师端'||studentIds?.some(id=>!classIds?.some(classId=>s.classes.find(c=>c.id===classId)?.studentIds.includes(id))))return s;
 if(input.sourceMaterials?.some(m=>!course?.materials.includes(m)||input.sourceVersions?.[m]&&course.materialAssets?.[m]?.id!==input.sourceVersions[m]))return s;
 const loc=course&&input.material?materialLocation(course,input.material):undefined,now=new Date().toISOString(),book=loc?.book||input.book?.trim()||'',chapter=loc?.chapter||input.chapter?.trim()||'';
 const sectionMaterials=input.sourceMaterials?.length?input.sourceMaterials:input.material?[input.material]:[];
 const sections=unchanged?old.sections:course&&sectionMaterials.length?[...new Map(sectionMaterials.flatMap(m=>{const section=materialLocation(course,m);return section?[[JSON.stringify([section.book,section.chapter]),section] as const]:[]})).values()]:chapter?[{book,chapter}]:undefined;
 const row:LearningNote={id:old?.id||crypto.randomUUID(),title,content,courseId:unchanged?old.courseId:course?.id,courseName:unchanged?old.courseName:course?.name,classIds,studentIds,material:unchanged?old.material:input.material||undefined,book:unchanged?old.book:book||undefined,chapter:unchanged?old.chapter:chapter||undefined,sections,attachments,createdAt:old?.createdAt||now,updatedAt:now,origin:old?.origin||input.origin||'手工记录',sourceArtifactId:old?.sourceArtifactId||input.sourceArtifactId,sourceMaterials:old?.sourceMaterials||input.sourceMaterials,sourceVersions:unchanged?old?.sourceVersions:input.sourceVersions||((course&&input.material&&course.materialAssets?.[input.material])?{[input.material]:course.materialAssets[input.material].id}:undefined),studioOutput:input.studioOutput??old?.studioOutput,chatSnapshot:old?.chatSnapshot||input.chatSnapshot,agentSnapshot:old?.agentSnapshot||input.agentSnapshot,citationLabels:old?.citationLabels||input.citationLabels,publishedForStudents:input.publishedForStudents??old?.publishedForStudents,studentScene:input.studentScene??old?.studentScene,studentDisplayMode:input.studentDisplayMode??old?.studentDisplayMode,studentPrompts:input.studentPrompts??old?.studentPrompts};
 const cleanedNotes=legacyNotes.filter(note=>note.publishedForStudents!==true),currentPublished=publishedMaterialsForTeacher(s,actor);
 return {...s,personal:{...s.personal,[actor.id]:{...p,learningNotes:published?cleanedNotes:old?cleanedNotes.map(n=>n.id===row.id?row:n):[row,...cleanedNotes],publishedStudentMaterials:published?[...currentPublished.filter(note=>note.id!==row.id),row]:currentPublished}}};
}
export function migrateLegacyNotes(s:Store,u:User):Store{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return s;
 const p=s.personal[actor.id];if(!p)return s;
 const oldPublished=(p.learningNotes||[]).filter(note=>note.publishedForStudents===true);if(!p.notes.length&&!oldPublished.length)return s;
 const now=new Date().toISOString(),legacy:LearningNote[]=(p.notes||[]).map(content=>({id:crypto.randomUUID(),title:content.trim().split('\n')[0].slice(0,40)||'学习笔记',content,createdAt:now,updatedAt:now,origin:'旧笔记'}));
 return {...s,personal:{...s.personal,[actor.id]:{...p,notes:[],learningNotes:[...(p.learningNotes||[]).filter(note=>note.publishedForStudents!==true),...legacy],publishedStudentMaterials:publishedMaterialsForTeacher(s,actor)}}};
}
export function removeLearningNote(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor)||![...notesFor(s,actor),...publishedMaterialsForTeacher(s,actor)].some(n=>n.id===id))return s;
 const p=s.personal[actor.id];return {...s,personal:{...s.personal,[actor.id]:{...p,learningNotes:(p.learningNotes||[]).filter(n=>n.id!==id&&n.publishedForStudents!==true),publishedStudentMaterials:publishedMaterialsForTeacher(s,actor).filter(n=>n.id!==id)}}};
}

/** Save an actual authorized answer; selected files are not presented as citations. */
export function saveCourseChatNote(s:Store,u:User,courseId:number,time:number,editedContent?:string):Store{
 const m=visibleCourseChats(s,u,courseId).find(x=>x.time===time);
 if(!m)return s;
 const course=s.courses.find(c=>c.id===courseId);
 if(!course)return s;
 const existing=notesFor(s,u).find(n=>n.courseId===courseId&&n.chatSnapshot?.time===time);
 const versions=Object.fromEntries(m.sources.flatMap(name=>course.materialAssets?.[name]?[[name,course.materialAssets[name].id]]:[]));
 if(m.documentRef)versions[m.documentRef.material]=m.documentRef.assetId;
 const sourceMaterials=[...m.sources],snapshot={...m,sources:sourceMaterials},citationLabels=m.documentRef?{[m.documentRef.material]:[m.documentRef.label]}:undefined,content=editedContent??existing?.content??m.a;
 if(existing&&existing.content===content&&existing.material===m.documentRef?.material&&JSON.stringify(existing.sourceMaterials||[])===JSON.stringify(sourceMaterials)&&JSON.stringify(existing.sourceVersions||{})===JSON.stringify(versions)&&JSON.stringify(existing.chatSnapshot)===JSON.stringify(snapshot)&&JSON.stringify(existing.citationLabels||{})===JSON.stringify(citationLabels||{}))return s;
 return saveLearningNote(s,u,{id:existing?.id,title:existing?.title??m.q.slice(0,120),content,courseId,material:m.documentRef?.material,origin:'课程对话',sourceMaterials,sourceVersions:versions,chatSnapshot:snapshot,citationLabels});
}
export function noteSourceAllowed(s:Store,u:User,n:LearningNote):boolean{
 const actor=activeUser(s,u.id);
 if(!isPersonalUser(actor))return false;
 if(n.agentSnapshot&&(!n.agentSnapshot.reusable||!noteAgentOriginalAllowed(s,u,n)))return false;
 if(n.chatSnapshot?.a.includes('【本人课程学习记忆】'))return false;
 if(n.courseId===undefined)return !n.courseName&&!(n.sourceMaterials?.length)&&!n.chatSnapshot;
 const course=courseIds(s,actor).includes(n.courseId)?s.courses.find(c=>c.id===n.courseId):undefined;
 if(!course)return false;
 return (n.sourceMaterials||(n.material?[n.material]:[])).every(m=>course.materials.includes(m)&&(!n.sourceVersions?.[m]||course.materialAssets?.[m]?.id===n.sourceVersions[m]))&&(!n.chatSnapshot||visibleCourseChats(s,actor,n.courseId).some(m=>m.time===n.chatSnapshot?.time));
}

/** Historical messages without verified provenance can be kept privately, not re-indexed. */
export function saveAgentChatNote(s:Store,u:User,agentId:string,index:number):Store{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor)||!Number.isInteger(index)||index<0)return s;
 const m=s.personal[actor.id]?.agentChats?.[agentId]?.[index];if(!m)return s;
 const match=/^course-assistant-(\d+)$/.exec(agentId),courseId=m.courseId??(match?Number(match[1]):undefined);
 if(courseId!==undefined&&!courseIds(s,actor).includes(courseId))return s;
 return saveLearningNote(s,actor,{title:m.q.slice(0,120),content:m.a,courseId,origin:'分身对话',agentSnapshot:{...m,agentId,index,courseId}});
}
export function noteAgentOriginalAllowed(s:Store,u:User,n:LearningNote):boolean{
 const actor=activeUser(s,u.id),ref=n.agentSnapshot;
 if(!isPersonalUser(actor)||!ref)return false;
 if(ref.courseId!==undefined&&!courseIds(s,actor).includes(ref.courseId))return false;
 const m=s.personal[actor.id]?.agentChats?.[ref.agentId]?.[ref.index];
 return !!m&&m.q===ref.q&&m.a===ref.a;
}

/** One-time, explicitly labeled fixtures for the two built-in demonstration students only.
 * Existing personal notes are never replaced; deleted sample notes are not recreated.
 */
export function migrateDemoLearningNotes(s:Store):Store{
 let next=s;
 for(const [id,phone,courseId,name] of [['S001','19900000001',1,'学生甲']] as const){
  const actor=activeUser(next,id),p=next.personal[id];
  if(actor?.role!=='学生端'||actor.phone!==phone||actor.name!==name||!p||p.demoLearningNotesSeeded)continue;
  const mark=()=>{next={...next,personal:{...next.personal,[id]:{...next.personal[id],demoLearningNotesSeeded:true}}}};
  if(p.learningNotes?.some(n=>n.origin!=='旧笔记')){mark();continue}
  const course=next.courses.find(c=>c.id===courseId&&courseIds(next,actor).includes(c.id));
  const add=(input:Parameters<typeof saveLearningNote>[2])=>{next=saveLearningNote(next,actor,input)};
  add({title:'【演示】个人学习方法与复习计划',content:'采用主动回忆与间隔复习：先独立梳理知识点，再用习题检验理解。每周回顾易错概念，并记录下一次学习目标。'});
  if(course){
   const first=course.materials[0],second=course.materials[1];
   add({title:'【演示】'+course.name+'课程重点',content:'明确课程的基本概念、典型应用和实践目标。学习时先理解术语，再用实际案例验证。',courseId:course.id});
   if(first)add({title:'【演示】'+(materialLocation(course,first)?.chapter||first)+'学习笔记',content:'梳理本章节主要概念、典型例子和需要继续复习的问题。此为演示整理，不是教师发布的原文摘录。',courseId:course.id,material:first});
   if(second)add({title:'【演示】跨章节知识梳理',content:'比较前两个章节的核心知识：先掌握基础概念，再结合模型应用分析输入、输出及适用边界。',courseId:course.id,sourceMaterials:[first,second],sourceVersions:Object.fromEntries([first,second].flatMap(m=>course.materialAssets?.[m]?[[m,course.materialAssets[m].id]]:[]))});
   if(first){
    const before=next.personal[id],recorded=recordCourseChat(next,actor,{courseId:course.id,q:'【演示】如何复习'+course.name+'的基础知识？',mode:'课后复习',sources:[first]});
    if(recorded!==next){
     const chat=recorded.personal[id].courseChats?.at(-1);
     // Restore the original wallet: initial sample creation is not a paid student action.
     next={...recorded,personal:{...recorded.personal,[id]:{...recorded.personal[id],points:before.points,ledger:before.ledger}}};
     if(chat)next=saveCourseChatNote(next,actor,course.id,chat.time);
    }
   }
  }
  // One additional course-only note makes the course selector useful on the primary demo account.
  if(id==='S001'){
   const other=next.courses.find(c=>c.id===3&&courseIds(next,actor).includes(c.id));
   if(other)add({title:'【演示】'+other.name+'预习提纲',content:'预习提示词设计、模型调用流程与输出校验，记录待学习的问题。',courseId:other.id});
  }
  mark();
 }
 return next;
}
