import type {StudioBatchOutput} from '../../shared/studio-batch.mjs';
import type {Derivation} from '../../shared/studio-lesson.mjs';
import type {PublicationAudit} from '../studio-evidence-audit.ts';
import {markdownInline as inline} from '../studio-course-markdown.ts';

export const derivationSteps=(d:Derivation)=>[
 ['适用条件',d.condition],['符号说明',d.symbols],['起始关系',d.start],['推导步骤',d.step],['推导结果',d.result]
];
export const lessonReference=(q:PublicationAudit)=>q.material+' · '+q.section;
export function lessonReview(output:StudioBatchOutput,topic:string){
 const first=output.slides![0],last=output.slides!.at(-1)!;
 const i=first.bulletTopics?.indexOf(topic)??-1;
 if(i>=0&&last.bulletTopics?.[i]===topic)return {question:first.bullets[i],answer:last.bullets[i]};
}

export function lessonsMarkdown(output:StudioBatchOutput,quotes:PublicationAudit[],revision:number,part:number,model:string,goal:string){
 const notes=output.teaching!,root=output.outline![0];
 const lines=['# 教学讲解','','模型草稿 · 待教师审核 · '+inline(model),'',
  '教材版本 '+revision+' · '+(part?'分册 '+part:output.coverage?.selection?'全书概览（抽样）':'全书'),'',
  '## '+inline(root.heading),'',inline(root.text)];
 if(goal)lines.push('','学习目标 · '+inline(goal));
 const topic=(id:string)=>quotes.find(q=>q.topic===id)!;
 for(const [i,l] of notes.lessons.entries()){
  const q=topic(l.topic);
  lines.push('','## 第'+(i+1)+'讲','', '### '+inline(q.heading),'',inline(l.explain));
  if(l.derivation){
   lines.push('','#### 分步推导','');
   for(const [label,value] of derivationSteps(l.derivation))lines.push('- '+label+' · '+inline(value));
  }
  lines.push('','**如何应用** · '+inline(l.application),'',
   '**原文依据** · '+q.topic+' · '+q.source+' · 章节 '+q.chapter+' · '+inline(lessonReference(q)),'','> '+inline(q.evidence));
  if(q.points.length)lines.push('','知识点 · '+q.points.map(inline).join('、'));
  if(q.flags.length)lines.push('','建议核对 · '+q.flags.map(inline).join(' '));
  const check=lessonReview(output,q.topic);
  if(check)lines.push('','**学习检查** · '+inline(check.question),'','参考答案 · '+inline(check.answer));
 }
 const link=(id:string)=>{
  const n=notes.lessons.findIndex(l=>l.topic===id)+1,q=topic(id);
  return '- [第'+n+'讲](#第'+n+'讲) · '+q.topic+' · '+q.source+' · '+inline(q.heading)+' · '+inline(lessonReference(q));
 };
 for(const c of notes.comparisons)lines.push('','## 对照阅读 · '+inline(c.axis),'',link(c.left),link(c.right),
  '','**共同点** · '+inline(c.common),'','**差异** · '+inline(c.difference));
 return lines.join('\n')+'\n';
}
