import {quizAttemptAnswer,quizAttemptExpectedAnswer} from './quiz-attempt.ts';
import {activityPartial} from './activity-records.ts';
import {randomId} from './random-id.ts';
import {isPersonalUser} from './personal-access.ts';
import type {StudioKind,StudioOutput} from './studio-tasks.ts';
import {studioScope} from './studio-tasks.ts';
import {matchesArtifactText,reference} from './learning-summary.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {notesFor,noteSourceAllowed} from './learning-notes.ts';
import {visibleQuizAttempts,quizSummary} from './course-quiz.ts';
import {experimentRunsFor,experimentAssignmentsFor,studentExperimentAction} from './experiments.ts';
import type {ExperimentAttachment} from './experiments.ts';
export type LearningArtifact={id:string;kind:'自测报告'|'学习笔记快照'|'实验成果'|StudioKind;sourceId:string;title:string;content:string;courseId?:number;courseName?:string;materials:string[];createdAt:string;studio?:StudioOutput;sourceVersions?:Record<string,string>;taskId?:string;studyProgress?:{answers:Record<number,string>;mastered:number[];updatedAt?:string;quizHistory?:{id:string;answers:Record<number,string>;createdAt:string}[]}};
export type ArtifactSource=Omit<LearningArtifact,'id'|'createdAt'>;
/** Content snapshot shown and published for an artifact; quizzes use the generated questions, not their source excerpts. */
export function publicationContentForArtifact(a:LearningArtifact){
 if(a.kind!=='自测题'||a.studio?.kind!=='自测题'||!a.studio.quiz?.length)return a.content;
 return a.studio.quiz.map((q,i)=>[
  `第 ${i+1} 题`,q.question.trim(),
  ...q.options.map((option,index)=>`${String.fromCharCode(65+index)}. ${option}${option===q.answer?'（正确答案）':''}`),
  `答案：${q.answer}`,
  ...(q.explanation?.trim()?[`解析：${q.explanation.trim()}`]:[]),
  `来源：${q.source} · ${q.label}`
 ].join('\n')).join('\n\n');
}
export const experimentContent=(r:ReturnType<typeof experimentRunsFor>[number])=>['状态：'+r.status,'提交时间：'+r.submittedAt,'成果说明：'+(r.result||'无文字说明'),...(r.attachments||[]).map(a=>'附件：'+a.name),...(r.evidence||[]).map(e=>'关联成果：'+e.title+'（'+e.kind+'）'),...(r.feedback?[(r.reviews?.at(-1)?.stage==='platform'?'平台终验意见：':r.status==='待验收'?'上次教师反馈：':'教师初验意见：')+r.feedback]:[])].join('\n');
function authorizedArtifacts(s:Store,actor:User){
 const {courses,allowsArtifact}=studioScope(s,actor);
 return (s.personal[actor.id]?.learningArtifacts||[]).filter(a=>{
  const course=a.courseId===undefined?undefined:courses.get(a.courseId);
  return (!a.courseId||!!course)&&allowsArtifact(a)&&
   (!a.sourceVersions||Object.entries(a.sourceVersions).every(([name,id])=>course?.materialAssets?.[name]?.id===id));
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
