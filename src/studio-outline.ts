import equal from 'fast-deep-equal';
import type {StudioTask,StudioOutput} from './studio-tasks.ts';
import {overviewIssue,type OutlineKind} from '../shared/studio-outline.mjs';
import type {User} from './identity.ts';
import {textId} from './learning-summary.ts';
import {outlinePartSize} from './studio-outline-sources.ts';
import {chapterQuestion,courseBridge} from '../shared/studio-course.mjs';
import {comparisonLines,comparisonTopics} from '../shared/studio-lesson.mjs';

export function isOutlineKind(kind:string):kind is OutlineKind{
 return kind==='思维导图'||kind==='课件PPT';
}

// The same D numbers only refer to the same fragments if source order and
// sampling protocol are unchanged. Include scene and the effective principal.
export function outlineScope(user:User,task:StudioTask){
 // Absence identifies the previous sample algorithm. Keep its scope byte
 // for byte, including when an in-flight task is retried after an upgrade.
 return textId(JSON.stringify([task.templateVersion,user.id,user.role,user.orgId,task.courseId,task.mode,
  task.goal,task.difficulty,task.materials.map(m=>[m,task.versions[m]]),
  ...(task.outlinePart===undefined?[]:[task.outlinePart]),...(task.courseVersion?[task.courseVersion]:[])]));
}
export function reusableOutline(user:User,task:StudioTask,tasks:StudioTask[]){
 if(task.templateVersion!==2||!isOutlineKind(task.kind)||task.freshOutline||task.run?.restored)return;
 const scope=outlineScope(user,task);
 return tasks.find(t=>t.status==='已完成'&&t.artifactId&&t.templateVersion===2&&isOutlineKind(t.kind)&&
  !t.run?.restored&&t.outlineScope===scope&&outlineScope(user,t)===scope)?.artifactId;
}

// The format validator checks the model response. At commit, also verify that
// the stored projection still describes this task's authorized, pinned plan.
export function matchesOutlinePlan(user:User,task:StudioTask,output:StudioOutput){
 const plan=task.pendingOutline,{outline,coverage}=output;
 if(!plan||plan.scope!==task.outlineScope||plan.scope!==outlineScope(user,task)||
    !plan.sourceDigest||plan.sourceDigest!==output.sourceDigest||!outline?.length||!coverage||
    (coverage.courseIndex&&(!coverage.course||textId(JSON.stringify(coverage.courseIndex))!==coverage.course.digest))||
    (coverage.selection?.part??0)!==(task.outlinePart??0)||
    coverage.files.length!==task.materials.length||coverage.files.some((f,i)=>f.material!==task.materials[i])||
    plan.outline&&(!equal(plan.outline,outline)||!equal(plan.semantic,output.semantic)))return false;
 return matchesOutlineProjection(output,coverage);
}

function matchesOutlineProjection(output:StudioOutput,coverage:NonNullable<StudioOutput['coverage']>){
 const {outline,cards,nodes,slides}=output,map=output.kind==='思维导图';
 if(!outline?.length||!Array.isArray(cards)||cards.some(c=>!c))return false;
 if(map?slides||nodes?.length!==cards.length||outline.length!==cards.length||!treeParents(cards):
    nodes||slides?.length!==cards.length)return false;
 const topics=new Map(outline.map((t,i)=>[t.id,i]));
 const sent=coverage.files.filter(f=>f.sentChunks>0);
 const seen=new Set<string>();
 for(const [i,c] of cards.entries()){
  const row=map?nodes?.[i]:slides?.[i];
  if(!row||row.heading!==c.heading||('text' in row?row.text:row.bullets?.join('\n'))!==c.text)return false;
  const n=topics.get(row.topic);
  if(n===undefined||map&&n!==i)return false;
  const topic=outline[n];
  if(map&&c.parent!==(topic.parent===null?null:topics.get(topic.parent)))return false;
  if(!c.evidence||c.evidence!==topic.evidence||!sent.some(f=>f.material===c.source&&f.sections.includes(c.label)))return false;
  seen.add(row.topic);
 }
 return seen.size===outline.length&&(!slides||!overviewIssue(slides,outline));
}

// The root and section headings can repeat a child's quote for navigation.
// Count only leaf topics. Incomplete historical projections have unknown
// coverage, not zero coverage. A D number must always name the same place.
export function outlineLeafCitations(output:StudioOutput,coverage:NonNullable<StudioOutput['coverage']>){
 const {outline,cards,nodes,slides}=output,items=nodes??slides;
 if(!isOutlineKind(output.kind)||!outline?.length||!items?.length||coverage.sentChunks>outlinePartSize)return;
 const topics=new Map<string,string>(),parents=new Set<string>();
 for(const [i,t] of outline.entries()){
  if(!t||t.id!=='K'+(i+1)||(i===0?t.parent!==null:!t.parent||!topics.has(t.parent)))return;
  topics.set(t.id,t.source);
  if(t.parent)parents.add(t.parent);
 }
 if(!matchesOutlineProjection(output,coverage))return;
 const locations=new Map<string,SlideCitation>(),cited=new Map<string,Set<string>>();
 let offset=0;
 for(const f of coverage.files){
  if(cited.has(f.material)||!Number.isSafeInteger(f.sentChunks)||f.sentChunks<0||
     f.sentChunks>coverage.sentChunks||!!f.sentChunks!==!!f.sections.length||f.sections.length>f.sentChunks)return;
  cited.set(f.material,new Set());
  for(let i=0;i<f.sentChunks;i++)locations.set('D'+(++offset),{
   source:f.material,label:f.sections.length===f.sentChunks?f.sections[i]:''
  });
 }
 if(offset!==coverage.sentChunks)return;
 for(const [i,row] of items.entries()){
  const location=locations.get(topics.get(row.topic)!),{source,label}=cards[i];
  if(!location||location.source!==source||!label||location.label&&location.label!==label)return;
  location.label=label;
  if(parents.has(row.topic)||'type' in row&&(row.type==='objective'||row.type==='summary'))continue;
  cited.get(source)!.add(label);
 }
 return cited;
}

export function treeParents(cards:StudioOutput['cards']){
 return cards.length>0&&cards[0].parent===null&&cards.slice(1).every((c,i)=>Number.isInteger(c.parent)&&c.parent!>=0&&c.parent!<=i);
}

export type SlideCitation=Pick<StudioOutput['cards'][number],'source'|'label'>;

// A V2 navigation topic has one anchor quote for validation. Its displayed
// sources are the lessons used in the transition, which can be different.
// Rebuild the same transition from stable chapter IDs, never by fuzzy title.
function bridgeCitations(output:StudioOutput,index:number){
 const course=output.coverage?.course,outline=output.outline,rows=output.nodes??output.slides;
 const row=rows?.[index],root=outline?.[0];
 if(!course?.part||!outline||!root||!rows||!row||row.topic!==root.id||
    'bulletTopics' in row&&row.bulletTopics||!Array.isArray(course.ids)||!Array.isArray(course.links)||
    root.text!==output.cards[index].text||root.heading!==output.cards[index].heading)return;
 const lessons=outline.filter(t=>t.parent&&t.parent!==root.id);
 // A structured plan assigns exactly one leaf to each chapter. D numbers
 // follow source order even when several fragments come from one chapter.
 const sources=lessons.map(t=>t.source).sort((a,b)=>Number(a.slice(1))-Number(b.slice(1)));
 if(!lessons.length||lessons.length!==course.ids.length||new Set(sources).size!==sources.length)return;
 const members=lessons.map(t=>({...t,ordinal:course.ids[sources.indexOf(t.source)]}));
 const bridge=courseBridge(course,members,root.evidence);
 if(!bridge?.ordinals.length||bridge.text!==root.text)return;
 const refs:number[]=[];
 for(const id of bridge.ordinals){
  const lesson=members.find(t=>t.ordinal===id);
  const i=rows.findIndex(item=>item.topic===lesson?.id&&
   (!('type' in item)||item.type!=='objective'&&item.type!=='summary'));
  const card=output.cards[i];
  if(!lesson||!card||card.heading!==lesson.heading||card.evidence!==lesson.evidence)return;
  refs.push(i);
 }
 return refs;
}

// Older chapter decks use the first lesson as the section's receipt anchor.
// Reconstruct only the exact navigation questions emitted by chapterSlides.
// A mention in arbitrary prose is not evidence for another citation.
function questionCitations(output:StudioOutput,index:number){
 const {slides,cards,outline,coverage}=output,slide=slides?.[index],card=cards[index];
 if(output.kind!=='课件PPT'||!Array.isArray(slides)||slides.length!==cards.length||
    slide?.type!=='concept'||slide.bulletTopics||!Array.isArray(slide.bullets)||slide.bullets.length!==1||
    slide.bullets[0]!==card.text||slide.heading!==card.heading||
    !Array.isArray(outline)||outline.length<3||outline.length>16)return;
 const root=outline[0],row=outline.find(t=>t?.id===slide.topic);
 if(!root||!row||row.heading!==card.heading||row.text!==card.text||!row.evidence||row.evidence!==card.evidence||
    !outline.some(t=>t?.parent===row.id))return;
 const known=new Set<string>(),names=new Set<string>();
 for(const [i,t] of outline.entries()){
  if(!t||t.id!=='K'+(i+1)||(i===0?t.parent!==null:!t.parent||!known.has(t.parent))||
     typeof t.heading!=='string'||!t.heading.trim())return;
  const name=t.heading.normalize('NFKC').replace(/\s+/gu,'');
  if(names.has(name))return;
  names.add(name);
  known.add(t.id);
 }
 const parents=new Set(outline.map(t=>t.parent));
 const lessons=outline.filter(t=>!parents.has(t.id)&&(row===root||t.parent===row.id));
 if(lessons.length<2)return;
 const first=lessons[0],last=lessons[lessons.length-1];
 const question=chapterQuestion(row===root?'course':'theme',lessons,row.evidence);
 if(!question.compares||question.text!==row.text||first.source!==row.source||first.evidence!==row.evidence||
    coverage&&(!Array.isArray(coverage.files)||!outlineLeafCitations(output,coverage)))return;
 const refs:number[]=[];
 for(const lesson of [first,last]){
  const pages=slides.flatMap((s,i)=>s?.topic===lesson.id&&s.type!=='objective'&&s.type!=='summary'?[i]:[]);
  if(pages.length!==1)return;
  const i=pages[0],body=cards[i],page=slides[i];
  if(!body?.source||!body.label||!body.evidence||body.evidence!==lesson.evidence||
     page.heading!==lesson.heading||body.heading!==page.heading||!Array.isArray(page.bullets)||
     page.bullets.join('\n')!==body.text)return;
  refs.push(i);
 }
 if(cards[refs[0]].source!==card.source||cards[refs[0]].label!==card.label)return;
 return refs;
}

function comparisonCitations(output:StudioOutput,index:number){
 const {teaching,outline,coverage,cards}=output,rows=output.nodes??output.slides,row=rows?.[index];
 if(!outline||!coverage||!rows||!row||!Array.isArray(teaching?.comparisons))return;
 const matches=teaching.comparisons.filter(c=>c?.topic===row.topic);
 if(matches.length!==1)return;
 const c=matches[0],pair=comparisonTopics(outline,c),group=outline.find(t=>t.id===c.topic);
 if(!pair||!group||group.heading!==row.heading||
    ('text' in row?row.text!==group.text:row.type!=='concept'||!equal(row.bullets,comparisonLines(c)))||
    !outlineLeafCitations(output,coverage))return;
 const refs:number[]=[];
 for(const t of pair){
  const indices=rows.flatMap((r,i)=>r.topic===t.id&&(!('type' in r)||r.type==='concept')?[i]:[]);
  if(indices.length!==1||rows[indices[0]].heading!==t.heading)return;
  refs.push(indices[0]);
 }
 if(cards[refs[0]].source===cards[refs[1]].source)return;
 return refs;
}

// Keep all referenced topics here. Two distinct questions can refer to the
// same location, so deduplicate locations only when formatting the footer.
function lessonIndices(output:StudioOutput,index:number):number[]{
 const {cards,slides}=output,card=cards[index];
 if(!card)return [];
 const related=comparisonCitations(output,index)??bridgeCitations(output,index)??questionCitations(output,index);
 if(related)return related;
 const single=[index];
 const slide=slides?.[index],topics=slide?.bulletTopics;
 if(output.kind!=='课件PPT'||!Array.isArray(slides)||slides.length!==cards.length||
    !slide||!(index===0&&slide.type==='objective'||index===slides.length-1&&slide.type==='summary')||
    !Array.isArray(topics)||!topics.length||topics.length>5||
    !Array.isArray(slide.bullets)||topics.length!==slide.bullets.length||topics[0]!==slide.topic||
    slide.heading!==card.heading||slide.bullets.join('\n')!==card.text)return single;
 const refs:number[]=[];
 for(const topic of topics){
  if(typeof topic!=='string'||!topic)return single;
  const i=slides.findIndex(s=>s?.topic===topic&&s.type!=='objective'&&s.type!=='summary');
  const row=slides[i],body=cards[i];
  if(!body||row.heading!==body.heading||!Array.isArray(row.bullets)||row.bullets.join('\n')!==body.text)return single;
  if(!refs.includes(i))refs.push(i);
 }
 return refs;
}

export function slideLessonTopics(output:StudioOutput,index:number):string[]{
 const rows=output.kind==='课件PPT'?output.slides:output.nodes;
 return lessonIndices(output,index).flatMap(i=>rows?.[i]?.topic?[rows[i].topic]:[]);
}

export function slideCitationIndices(output:StudioOutput,index:number):number[]{
 return lessonIndices(output,index).filter((i,n,refs)=>refs.findIndex(j=>
  output.cards[j].source===output.cards[i].source&&output.cards[j].label===output.cards[i].label)===n);
}

export function slideCitations(output:StudioOutput,index:number):SlideCitation[]{
 return slideCitationIndices(output,index).map(i=>{
  const {source,label}=output.cards[i];
  return {source,label};
 });
}

export function citationText(refs:SlideCitation[]){
 return refs.map(c=>c.source+' · '+c.label).join('；');
}

// Use the original cards as well as the v2 projections so previously saved
// maps recover their structure without rewriting any historical artifact.
export function outlineText(output:StudioOutput,compact=false,cards=output.cards){
 const source=(i:number)=>'来源：'+citationText(slideCitationIndices(output,i).map(j=>cards[j]));
 if(output.kind==='思维导图'){
  const children=cards.map(()=>[] as number[]),tree=treeParents(cards);
  if(tree)cards.forEach((c,i)=>{if(i)children[c.parent!].push(i)});
  const lines:string[]=[];
  function visit(i:number,indent:string){
   const c=cards[i];
   lines.push(indent+'- '+c.heading);
   if(!compact)lines.push(...c.text.split(/\r?\n/).map(t=>indent+'  '+t),indent+'  '+source(i));
   children[i].forEach(j=>visit(j,indent+'  '));
  }
  if(tree)visit(0,'');
  else cards.forEach((_,i)=>visit(i,''));
  return lines.join('\n');
 }
 return cards.map((c,i)=>'第 '+(i+1)+' 页 · '+c.heading+(compact?'':'\n'+c.text+'\n'+source(i))).join('\n\n');
}

export function studioReviewText(item:{studio?:StudioOutput;content:string}){
 const output=item.studio;
 if(!output?.cards.length||!isOutlineKind(output.kind))return item.content;
 const text=outlineText(output);
 return text.length>1700?outlineText(output,true)+'\n\n以下为部分正文和出处：\n'+text:text;
}
