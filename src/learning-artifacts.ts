import {quizAttemptAnswer,quizAttemptExpectedAnswer} from './quiz-attempt.ts';
import {publishOutline} from '../shared/studio-outline.mjs';
import {citationText,slideCitations} from './studio-outline.ts';
import {activityPartial} from './activity-records.ts';
import {randomId} from './random-id.ts';
import {isPersonalUser} from './personal-access.ts';
import {studioKinds} from './studio-tasks.ts';
import type {StudioKind,StudioOutput} from './studio-tasks.ts';
import {studioScope} from './studio-tasks.ts';
import {matchesArtifactText,reference} from './learning-summary.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {notesFor,noteSourceAllowed} from './learning-notes.ts';
import {visibleQuizAttempts,quizSummary} from './course-quiz.ts';
import {experimentRunsFor,experimentAssignmentsFor,studentExperimentAction} from './experiments.ts';
import type {ExperimentAttachment} from './experiments.ts';
export type LearningArtifact={id:string;kind:'自测报告'|'学习笔记快照'|'实验成果'|'教学产物'|StudioKind;artifactType?:'教案'|'课堂方案'|'学情分析报告'|'教学内容';sourceId:string;title:string;content:string;courseId?:number;courseName?:string;materials:string[];createdAt:string;studio?:StudioOutput;sourceVersions?:Record<string,string>;taskId?:string;studyProgress?:{revision?:number;answers:Record<number,string>;mastered:number[];updatedAt?:string;quizHistory?:{id:string;answers:Record<number,string>;createdAt:string}[]}};
export type ArtifactSource=Omit<LearningArtifact,'id'|'createdAt'>;
/** Structured Studio snapshot lets previews and published details use the same viewer. */
export function publicationContentForArtifact(a:LearningArtifact){
 if(a.studio?.cards.length){
  // Public V1 previews consume only rendered cards. Do not publish the
  // private planning data or the list of selected but unused materials.
  const output=a.studio,{kind,cards}=output;
  if(kind==='课件PPT'||kind==='思维导图')return publishOutline({kind,cards:cards.map((card,i)=>{
   const [first,...others]=slideCitations(output,i);
   // V1 draws exactly "source · label" and has no private topic array.
   return {...card,source:first.source,label:others.length?first.label+'；'+citationText(others):first.label};
  })});
  return 'STUDIO_ARTIFACT_V1\n'+JSON.stringify(output);
 }
 // Legacy quizzes have no cards. The interactive Studio viewer cannot render
 // them, so publish the complete questions and explanations as text.
 if(a.kind!=='自测题'||a.studio?.kind!=='自测题'||!a.studio.quiz?.length)return a.content;
 return a.studio.quiz.map((q,i)=>[
  `第 ${i+1} 题`,q.question.trim(),
  ...q.options.map((option,index)=>`${String.fromCharCode(65+index)}. ${option}${(q.type==='多选题'?q.correctAnswers?.includes(option):option===q.answer)?'（正确答案）':''}`),
  `答案：${q.answer}`,
  ...(q.explanation?.trim()?[`解析：${q.explanation.trim()}`]:[]),
  `来源：${q.source} · ${q.label}`
 ].join('\n')).join('\n\n');
}
export function studioOutputFromPublication(content:string):StudioOutput|undefined{
 const prefix='STUDIO_ARTIFACT_V1\n';if(!content.startsWith(prefix))return;
 try{
  const value=JSON.parse(content.slice(prefix.length)) as Partial<StudioOutput>;
  if(!value||typeof value!=='object'||!studioKinds.includes(value.kind as StudioKind)||!Array.isArray(value.cards)||!value.cards.length||value.cards.length>100)return;
  if(value.cards.some(card=>!card||typeof card.heading!=='string'||typeof card.text!=='string'||typeof card.source!=='string'||typeof card.label!=='string'))return;
  if(value.quiz!==undefined&&(!Array.isArray(value.quiz)||value.quiz.length>100||value.quiz.some(q=>!q||typeof q.question!=='string'||typeof q.answer!=='string'||!Array.isArray(q.options)||q.type==='多选题'&&(!Array.isArray(q.correctAnswers)||q.correctAnswers.length<2||new Set(q.correctAnswers).size!==q.correctAnswers.length||q.correctAnswers.some(option=>!q.options.includes(option)))||q.options.some(option=>typeof option!=='string')||typeof q.source!=='string'||typeof q.label!=='string')))return;
  return value as StudioOutput;
 }catch{return}
}
export const experimentContent=(r:ReturnType<typeof experimentRunsFor>[number])=>['状态：'+r.status,'提交时间：'+r.submittedAt,'成果说明：'+(r.result||'无文字说明'),...(r.attachments||[]).map(a=>'附件：'+a.name),...(r.evidence||[]).map(e=>'关联成果：'+e.title+'（'+e.kind+'）'),...(r.feedback?[(r.reviews?.at(-1)?.stage==='platform'?'平台终验意见：':r.status==='待验收'?'上次教师反馈：':'教师初验意见：')+r.feedback]:[])].join('\n');
function authorizedArtifacts(s:Store,actor:User){
 const {courses,allowsArtifact}=studioScope(s,actor);
 return (s.personal[actor.id]?.learningArtifacts||[]).filter(a=>{
  const course=a.courseId===undefined?undefined:courses.get(a.courseId);
  return (!a.courseId||!!course)&&allowsArtifact(a)&&
   (a.kind==='教学产物'||!a.sourceVersions||Object.entries(a.sourceVersions).every(([name,id])=>course?.materialAssets?.[name]?.id===id));
 });
}
export function artifactsFor(s:Store,u:User):LearningArtifact[]{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return [];
 const rows=authorizedArtifacts(s,actor);
 // For a paged project the owner catalog contains the submitted artifact
 // summary. Resolve its current status and body only when it is selected.
 const paged=activityPartial(s,'experimentRuns');
 const runs=new Map(experimentRunsFor(s,actor).map(r=>[r.id,r]));const seen=new Set<string>();
 return rows.flatMap(a=>{
  if(a.kind!=='实验成果')return [a];
  if(seen.has(a.sourceId)||actor.role!=='学生端')return [];
  seen.add(a.sourceId);
  const r=runs.get(a.sourceId);
  if(paged&&!r?.submittedAt)return [a];
  if(!r?.submittedAt||!r.result&&!r.attachments?.length)return [];
  return [{...a,content:experimentContent(r)}];
 });
}
export function artifactSources(s:Store,u:User):ArtifactSource[]{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return [];
 const allowed=new Set(courseIds(s,actor)),courses=s.courses.filter(c=>allowed.has(c.id));
 const notes:ArtifactSource[]=notesFor(s,actor).filter(n=>noteSourceAllowed(s,actor,n)).map(n=>({kind:'学习笔记快照',sourceId:n.id,title:n.title,content:n.content,courseId:n.courseId,courseName:n.courseName,materials:n.sourceMaterials||(n.material?[n.material]:[]),sourceVersions:n.sourceVersions}));
 const quizzes:ArtifactSource[]=actor.role==='学生端'?courses.flatMap(c=>{const rows=visibleQuizAttempts(s,actor,c.id);if(!rows.length)return [];const summary=quizSummary(rows);return [{kind:'自测报告',sourceId:String(c.id),courseId:c.id,courseName:c.name,title:c.name+' · 自测报告',materials:[...new Set(rows.flatMap(a=>a.material?[a.material]:[]))],content:['按各题最近一次作答统计','已答题目：'+summary.answered,'正确题目：'+summary.correct,'当前错题：'+summary.wrong.length,...summary.points.map(p=>p.point+'：'+p.correct+'/'+p.total),...summary.wrong.map(a=>'错题：'+a.question+'\n我的答案：'+quizAttemptAnswer(a)+'\n正确答案：'+quizAttemptExpectedAnswer(a)+'\n解析：'+a.explanation)].join('\n')}]}) : [];
 const assignments=actor.role==='学生端'?experimentAssignmentsFor(s,actor):[];
 const experiments:ArtifactSource[]=(actor.role==='学生端'?experimentRunsFor(s,actor):[]).flatMap(r=>{const a=assignments.find(x=>x.id===r.assignmentId);if(!a||(!r.result&&!r.attachments?.length)||!r.submittedAt)return [];return [{kind:'实验成果',sourceId:r.id,title:(a.demo?'【演示】':'')+a.title,courseId:r.courseId,courseName:courses.find(c=>c.id===r.courseId)?.name,materials:[],content:experimentContent(r)}]});
 return [...notes,...quizzes,...experiments];
}
export function saveArtifact(s:Store,u:User,kind:LearningArtifact['kind'],sourceId:string):Store{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor))return s;
 const p=s.personal[actor.id],source=artifactSources(s,actor).find(x=>x.kind===kind&&x.sourceId===sourceId);
 if(!p||!source||!source.content.trim()||source.content.length>100000)return s;
 const all=authorizedArtifacts(s,actor);
 if(all.some(a=>a.kind===kind&&a.sourceId===sourceId&&a.title===source.title&&matchesArtifactText(a,source.content)&&a.courseId===source.courseId&&JSON.stringify(a.materials)===JSON.stringify(source.materials)&&JSON.stringify(a.sourceVersions||{})===JSON.stringify(source.sourceVersions||{})))return s;
 const existing=kind==='实验成果'||kind==='自测报告'?all.find(a=>a.kind===kind&&a.sourceId===sourceId):undefined;
 const sourceTime=kind==='实验成果'?experimentRunsFor(s,actor).find(r=>r.id===sourceId)?.submittedAt:kind==='自测报告'?visibleQuizAttempts(s,actor,Number(sourceId)).map(a=>a.createdAt).sort().at(-1):undefined;
 const item:LearningArtifact={...source,id:existing?.id||randomId(),createdAt:existing?.createdAt||sourceTime||new Date().toISOString()};
 return {...s,personal:{...s.personal,[actor.id]:{...p,learningArtifacts:existing?(p.learningArtifacts||[]).map(a=>a.id===existing.id?item:a):[item,...(p.learningArtifacts||[])]}}};
}
export function saveTeachingArtifact(s:Store,u:User,input:{sourceId:string;artifactType:NonNullable<LearningArtifact['artifactType']>;title:string;content:string;courseId:number;materials:string[];sourceVersions?:Record<string,string>;studio?:StudioOutput}):Store{
 const actor=activeUser(s,u.id);if(!actor||actor.role!=='教师端'||!isPersonalUser(actor)||!courseIds(s,actor).includes(input.courseId))return s;
 const course=s.courses.find(c=>c.id===input.courseId);if(!course)return s;
 const title=input.title.trim(),content=input.content.trim(),materials=[...new Set(input.materials)].filter(name=>course.materials.includes(name));
 if(!title||title.length>120||!content||content.length>100000||materials.length!==new Set(input.materials).size)return s;
 const sourceVersions=Object.fromEntries(materials.flatMap(name=>{const version=input.sourceVersions?.[name],current=course.materialAssets?.[name]?.id;return version&&current===version?[[name,version]]:[]}));
 if(Object.keys(sourceVersions).length!==materials.length)return s;
 const p=s.personal[actor.id];if(!p)return s;
 const existing=(p.learningArtifacts||[]).find(a=>a.kind==='教学产物'&&a.sourceId===input.sourceId&&a.courseId===course.id&&a.artifactType===input.artifactType);
 const item:LearningArtifact={id:existing?.id||randomId(),kind:'教学产物',artifactType:input.artifactType,sourceId:input.sourceId,title,content,courseId:course.id,courseName:course.name,materials,sourceVersions,...(input.studio?{studio:input.studio}:{}),createdAt:existing?.createdAt||new Date().toISOString()};
 if(existing&&existing.title===title&&existing.content===content&&JSON.stringify(existing.studio||null)===JSON.stringify(input.studio||null)&&JSON.stringify(existing.materials)===JSON.stringify(materials)&&JSON.stringify(existing.sourceVersions||{})===JSON.stringify(sourceVersions))return s;
 return {...s,personal:{...s.personal,[actor.id]:{...p,learningArtifacts:existing?(p.learningArtifacts||[]).map(a=>a.id===existing.id?item:a):[item,...(p.learningArtifacts||[])]}}};
}
export function teachingArtifactSourceChanged(s:Store,a:LearningArtifact){
 if(a.kind!=='教学产物'||!a.courseId)return false;
 const course=s.courses.find(c=>c.id===a.courseId);if(!course)return true;
 return a.materials.some(name=>!course.materials.includes(name)||!a.sourceVersions?.[name]||course.materialAssets?.[name]?.id!==a.sourceVersions[name]);
}
export function updateTeachingArtifact(s:Store,u:User,id:string,input:{title:string;content:string}):Store{
 const actor=activeUser(s,u.id);if(!actor||actor.role!=='教师端'||!isPersonalUser(actor)||!artifactsFor(s,actor).some(a=>a.id===id&&a.kind==='教学产物'))return s;
 const title=input.title.trim(),content=input.content.trim();if(!title||title.length>120||!content||content.length>100000)return s;
 const p=s.personal[actor.id],old=p?.learningArtifacts?.find(a=>a.id===id);if(!p||!old||old.kind!=='教学产物')return s;
 if(old.title===title&&old.content===content)return s;
 return {...s,personal:{...s.personal,[actor.id]:{...p,learningArtifacts:(p.learningArtifacts||[]).map(a=>a.id===id?{...a,title,content}:a)}}};
}
export function updateStudioArtifact(s:Store,u:User,id:string,studio:StudioOutput,content:string):Store{
 const actor=activeUser(s,u.id);if(!actor||actor.role!=='教师端'||!isPersonalUser(actor))return s;
 const old=artifactsFor(s,actor).find(a=>a.id===id&&!!a.studio);if(!old||old.studio?.kind!==studio.kind)return s;
 const normalized=content.trim();if(!normalized||normalized.length>100000||!studio.cards.length)return s;
 const p=s.personal[actor.id];if(!p)return s;
 return {...s,personal:{...s.personal,[actor.id]:{...p,learningArtifacts:(p.learningArtifacts||[]).map(a=>a.id===id?{...a,studio,content:normalized}:a)}}};
}
// Recover only authentic, previously submitted learning records; never duplicate personal notes or invent examples.
export function syncMissingArtifactRecords(s:Store,u:User):Store{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor)||!s.personal[actor.id])return s;
 const existing=s.personal[actor.id].learningArtifacts||[];
 const registered=new Set(existing.map(a=>a.kind+':'+a.sourceId));
 let next=s;
 for(const source of artifactSources(s,actor)){
  if(source.kind==='学习笔记快照'||registered.has(source.kind+':'+source.sourceId))continue;
  next=saveArtifact(next,actor,source.kind,source.sourceId);
 }
 return next;
}
export function removeArtifact(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor)||!artifactsFor(s,actor).some(a=>a.id===id))return s;
 const p=s.personal[actor.id];return {...s,personal:{...s.personal,[actor.id]:{...p,learningArtifacts:(p.learningArtifacts||[]).filter(a=>a.id!==id),studioTasks:p.studioTasks?.filter(t=>t.artifactId!==id)}}};
}

/** Explicitly selected, currently accessible personal artifacts are shared as bounded submission snapshots. */
export function experimentEvidenceOptions(s:Store,u:User,runId:string){
 const run=experimentRunsFor(s,u).find(r=>r.id===runId);
 if(!run||u.role!=='学生端')return [];
 return artifactsFor(s,u).filter(a=>a.kind!=='实验成果'&&(!a.courseId||a.courseId===run.courseId));
}
export function submitExperimentWithArtifacts(s:Store,u:User,runId:string,result:string,artifactIds:string[],attachments:ExperimentAttachment[]=[]):Store{
 const ids=[...new Set(artifactIds)];
 if(ids.length>5)return s;
 const run=experimentRunsFor(s,u).find(r=>r.id===runId);
 if(!run||new Set(attachments.map(a=>a.id)).size!==attachments.length)return s;
 const available=experimentEvidenceOptions(s,u,runId);
 // An index row proves visibility only. A submission needs the actual snapshot.
 if(ids.some(id=>!available.some(a=>a.id===id&&(!reference(a)||a.content))))return s;
 const next=studentExperimentAction(s,u,runId,'submit',result,attachments);
 if(next===s)return s;
 const evidence=ids.map(id=>{const a=available.find(x=>x.id===id)!;return {id:a.id,title:a.title,kind:a.kind,createdAt:a.createdAt,taskId:a.taskId,content:a.content.length>12000?a.content.slice(0,12000)+'\n（内容过长，仅保留前12000字符）':a.content}});
 const updated={...next,experimentRuns:(next.experimentRuns||[]).map(r=>r.id===runId?{...r,evidence,submissions:r.submissions?.map((sub,i,all)=>i===all.length-1?{...sub,evidence}:sub)}:r)};
 return saveArtifact(updated,u,'实验成果',runId);
}
