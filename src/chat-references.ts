import type {CourseChat,Personal,Store} from './identity.ts';
import type {LearningNote} from './learning-notes.ts';
import {reference,textId} from './learning-summary.ts';

export function matchesAgentNote(note:LearningNote,turn:{q:string;a:string}){
 const ref=reference(note),snap=note.agentSnapshot;
 return !!snap&&(ref?ref.agentText===textId(JSON.stringify([turn.q,turn.a])):snap.q===turn.q&&snap.a===turn.a);
}

// Keep only links needed by other accounts. No question, answer, document
// excerpt or teaching result crosses an account boundary in this index.
export function courseEvidence(turn:CourseChat):CourseChat{
 const {courseId,mode,time,sources,sourceVersions,studyInsightKind,documentRef}=turn;
 return {courseId,mode,time,sources,sourceVersions,studyInsightKind,q:'',a:'',
  documentRef:documentRef&&{material:documentRef.material,assetId:documentRef.assetId,label:'',excerpt:''}};
}

export type ChatReferences={
 count:number;courses:number[];materials:Record<string,number>;questions:string[];
 sources:CourseChat[];agentNotes:string[];
};
const materialKey=(courseId:number,name:string)=>JSON.stringify([courseId,name]);
export function buildChatReferences(p:Personal):ChatReferences{
 const courses=new Set<number>(),questions=new Set<string>(),materials:Record<string,number>={};
 const times=new Set<number>(),sources:CourseChat[]=[],agentNotes:string[]=[];
 for(const note of p.learningNotes??[]){
  if(note.chatSnapshot)times.add(note.chatSnapshot.time);
  const ref=note.agentSnapshot;
  if(ref){
   const turn=p.agentChats?.[ref.agentId]?.[ref.index];
   if(turn&&matchesAgentNote(note,turn))agentNotes.push(note.id);
  }
 }
 for(const base of p.knowledgeBases??[])for(const e of base.entries){
  if(e.sourceChatTime!==undefined)times.add(e.sourceChatTime);
 }
 for(const c of p.courseChats??[]){
  courses.add(c.courseId);
  if(c.qaRef)questions.add(c.qaRef.id);
  for(const r of c.aiSources??[])if(r.kind==='qa')questions.add(r.id);
  const names=new Set(c.sources);
  if(c.documentRef)names.add(c.documentRef.material);
  for(const name of names){
   const key=materialKey(c.courseId,name);
   materials[key]=(materials[key]??0)+1;
  }
  if(times.has(c.time))sources.push(courseEvidence(c));
 }
 for(const items of Object.values(p.agentChats??{}))for(const c of items){
  if(c.courseId!==undefined)courses.add(c.courseId);
  if(c.qaRef)questions.add(c.qaRef.id);
 }
 for(const t of p.courseSummaryTasks??[])courses.add(t.courseId);
 return {count:p.courseChats?.length??0,courses:[...courses],materials,questions:[...questions],sources,agentNotes};
}

const hidden=Symbol('hidden chat references');
type Projected=Store&{[hidden]?:{
 indexes:Map<string,ChatReferences>;evidence:Map<string,CourseChat[]>;verified:Set<LearningNote>;
}};
export function attachChatReferences(s:Store,indexes:Map<string,ChatReferences>,evidence:Map<string,CourseChat[]>):Store{
 const verified=new Set<LearningNote>();
 for(const [owner,index] of indexes){
  if(!index.agentNotes.length)continue;
  const ids=new Set(index.agentNotes);
  for(const n of s.personal[owner]?.learningNotes??[])if(ids.has(n.id))verified.add(n);
 }
 return {...s,[hidden]:{indexes,evidence,verified}} as Projected;
}
export function withoutChatReferences(s:Store):Store{
 const {[hidden]:_,...root}=s as Projected;
 return root;
}
export function projectedChats(s:Store){return !!(s as Projected)[hidden]}
export function withChatEvidence(s:Store,owner:string,study=false):Store{
 const index=(s as Projected)[hidden];
 const rows=study?index?.evidence.get(owner):index?.indexes.get(owner)?.sources;
 if(!rows?.length||!s.personal[owner])return s;
 // visibleCourseChats still checks current enrollments and asset versions.
 return {...s,personal:{...s.personal,[owner]:{...s.personal[owner],courseChats:rows}}};
}
export function verifiedAgentNote(s:Store,owner:string,n:LearningNote){
 return (s as Projected)[hidden]?.verified.has(n)&&s.personal[owner]?.learningNotes?.includes(n);
}
const indexes=(s:Store)=>(s as Projected)[hidden]?.indexes.values()??[];
export function chatQAReferenced(s:Store,id:string){
 for(const refs of indexes(s))if(refs.questions.includes(id))return true;
 return false;
}
export function chatCourseReferenced(s:Store,id?:number){
 for(const refs of indexes(s))if(id===undefined?refs.courses.length:refs.courses.includes(id))return true;
 return false;
}
export function hiddenChatCount(s:Store,courseId?:number,name?:string){
 const key=courseId===undefined?undefined:materialKey(courseId,name!);
 let count=0;
 for(const refs of indexes(s))count+=key===undefined?refs.count:(refs.materials[key]??0);
 return count;
}
