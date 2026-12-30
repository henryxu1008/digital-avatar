import type {LearningArtifact} from './learning-artifacts.ts';
import type {StudioTask} from './studio-tasks.ts';
import {browserStudioSchema} from '../shared/studio-archive.ts';

// Call only on the committed, currently visible artifact and its task.
// Existing queue jobs have their own server record, including exact grants;
// exporting them again as browser-owned imports would discard those grants.
export function studioTransfer(item:LearningArtifact,task:StudioTask){
 if(task.run?.backend==='queue'||task.status!=='已完成'||task.artifactId!==item.id||
  item.taskId!==task.id||task.courseId!==item.courseId||!item.studio)throw Error('Studio source unavailable');
 const {studio}=item;
 const citations=(studio.quiz??studio.cards).filter(card=>card.evidence).map(card=>({
  title:card.source,location:card.label,quote:card.evidence!,
 }));
 return browserStudioSchema.parse({
  kind:'browser',sourceId:item.id,title:item.title,template:[task.template,'v'+task.templateVersion,task.mode,task.difficulty].join(' · '),
  materials:item.materials,body:JSON.stringify(studio,null,2),citations,
 });
}
