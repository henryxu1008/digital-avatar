import {Graph,alg} from '@dagrejs/graphlib';
import type {CourseIndex,CourseWindow,SemanticPair,SemanticTerm} from '../shared/studio-course.mjs';
import type {Course} from './identity.ts';
import {reviewDraft,type ReviewSource} from './studio-knowledge-review.ts';
import {textId} from './learning-summary.ts';

type Reviewed=NonNullable<CourseIndex['reviewed']>;
type Sample={courseIndex?:CourseIndex;coverage:{course?:CourseWindow}};
const key=(material:string,assetId:string,section:string,focus:string)=>JSON.stringify([material,assetId,section,focus]);

// Bind to the selected files only. Never use an ordinal from a different
// edition, or guess which of two equally labelled passages a teacher saw.
function resolveReview(course:Course,index:CourseIndex,base:string):Reviewed|undefined{
 if(!course.studioReview||course.studioReview.courseId!==course.id)return;
 const {review,model}=reviewDraft(course);
 const chapters=new Map<string,number>();
 for(const c of index.chapters){
  const asset=course.materialAssets?.[c.material];
  if(!asset||!course.materials.includes(c.material))continue;
  const id=key(c.material,asset.id,c.section,c.focus??'');
  chapters.set(id,chapters.has(id)?0:c.id);
 }
 const locate=(s:ReviewSource)=>chapters.get(key(s.material,s.assetId,s.section,s.focus))??0;
 const entities=new Map(model.entities.map(e=>[e.id,e]));
 const points:Reviewed['points']=[];
 for(const p of review.points){
  const entity=entities.get(p.id),ids=p.sources.map(locate).filter(Boolean).sort((a,b)=>a-b);
  if(!entity||!ids.length)continue;
  points.push({id:p.id,name:entity.name,description:entity.description,conditions:p.conditions,
   counterexample:p.counterexample,aliases:p.aliases,chapters:ids});
 }
 const byId=new Map(points.map(p=>[p.id,p.chapters]));
 const prerequisites:Reviewed['prerequisites']=[],declined:Reviewed['declined']=[];
 for(const {source,target} of model.relations){
  const from=byId.get(source)?.[0];
  if(from)for(const to of byId.get(target)??[])if(from!==to)prerequisites.push([from,to]);
 }
 for(const row of review.declined){
  const from=locate(row.from),to=locate(row.to);
  if(from&&to&&from!==to)declined.push([from,to,row.kind]);
 }
 if(points.length||declined.length)return {base,points,prerequisites,declined};
}

export function resolvedPair(index:CourseIndex,pair:Pick<SemanticPair,'from'|'to'|'kind'>){
 const r=index.reviewed;
 if(!r)return false;
 const {from,to,kind}=pair;
 return r.declined.some(([a,b,k])=>kind===k&&(a===from&&b===to||k!=='infer'&&a===to&&b===from))||
  r.points.some(p=>p.chapters.includes(from)&&p.chapters.includes(to))||
  r.prerequisites.some(([a,b])=>a===from&&b===to||a===to&&b===from);
}

export function reviewedTerm(index:CourseIndex,term:SemanticTerm){
 return index.reviewed?.points.find(p=>p.name===term.name&&p.chapters.length===term.mentions.length&&
  p.chapters.every((id,i)=>id===term.mentions[i].chapter));
}

// Only the local index contains entity metadata. The provider sees the same
// ordinal links as before plus the current lesson's optional recap positions.
export function applyReviewedCourse<T extends Sample>(course:Course,sample:T,pinned?:CourseIndex):T{
 const {courseIndex:index,coverage:{course:window}}=sample;
 if(!index||window?.version!==2||index.chapters.length>1000)return sample;
 const reviewed=pinned?pinned.reviewed:resolveReview(course,index,window.digest);
 if(!reviewed||reviewed.base!==window.digest)return sample;
 const {points,prerequisites,declined}=reviewed;
 const fixed:CourseIndex['links']=prerequisites.map(([from,to])=>({from,to,kind:'requires',evidence:'教师已确认先修关系'}));
 const fixedPairs=new Set(fixed.map(e=>e.from+'/'+e.to));
 const rejected=new Set(declined.filter(([, ,k])=>k==='infer').map(([a,b])=>a+'/'+b));
 const links:CourseIndex['links']=[];
 // A recap may be placed by the model in a different theme. Enforce the
 // introduction before it, without adding a self-dependency to the graph.
 const recaps=points.flatMap(p=>p.chapters.slice(1).map(to=>[p.chapters[0],to] as const));
 const recapPairs=new Set(recaps.map(([from,to])=>from+'/'+to));
 const graph=new Graph();
 for(const [from,to] of recaps)graph.setEdge(String(from),String(to));
 for(const {from,to} of fixed)graph.setEdge(String(from),String(to));
 for(const edge of index.links){
  const {from,to,kind}=edge,k=from+'/'+to;
  if(fixedPairs.has(k))continue;
  if(kind==='requires'&&rejected.has(k))continue;
  if(kind==='requires')graph.setEdge(String(from),String(to));
  links.push({...edge});
 }
 // Teacher edges form a DAG in the authoritative model. A textual hint
 // completing a cycle stays a citation and cannot reverse that order.
 const component=new Map<string,number>();
 alg.findCycles(graph).forEach((cycle,i)=>cycle.forEach(id=>component.set(id,i)));
 for(const link of links){
  const a=component.get(String(link.from)),b=component.get(String(link.to));
  if(a!==undefined&&a===b&&link.kind==='requires')link.kind='reference';
 }
 const next:CourseIndex={...index,reviewed,links:[...fixed,...links]};
 const termRows=points.map(p=>({name:p.name,aliases:p.aliases,mentions:p.chapters.map(id=>{
  const c=index.chapters[id-1];
  return {chapter:id,term:c.section,evidence:c.focus||c.section};
 })}));
 // A shared spelling outside the reviewed chapters is independent evidence.
 const norm=(n:string)=>n.normalize('NFKC').toLowerCase();
 const bound=new Map<number,Set<string>>();
 for(const p of points){
  const names=new Set([p.name,...p.aliases].map(norm));
  for(const id of p.chapters)bound.set(id,names);
 }
 next.terms=[...termRows];
 for(const term of index.terms??[]){
  const name=norm(term.name);
  const mentions=term.mentions.filter(m=>!bound.get(m.chapter)?.has(name));
  if(mentions.length)next.terms.push({...term,mentions});
 }
 const selected=new Set(window.ids),connections:CourseWindow['links']=[];
 for(const [from,to] of recaps)if(selected.has(from)&&selected.has(to))connections.push([from,to,'requires']);
 for(const {from,to,kind} of next.links){
  if(!selected.has(from)&&!selected.has(to))continue;
  if(kind==='requires'&&selected.has(from)&&selected.has(to)&&recapPairs.has(from+'/'+to))continue;
  connections.push([from,to,kind]);
 }
 for(const link of window.links)if(link[2]==='concept'||link[2]==='repeat')connections.push(link);
 // Within 12 selected lessons all local DAG edges fit. Thousands of later
 // references must not displace them or an incoming prerequisite.
 const rank=([from,to,kind]:CourseWindow['links'][number])=>!selected.has(to)?3:
  kind!=='requires'?2:selected.has(from)?0:1;
 if(connections.length>144)connections.sort((a,b)=>rank(a)-rank(b));
 const revisit=recaps.map(([,to])=>to).filter(id=>selected.has(id)).sort((a,b)=>a-b);
 const updated:CourseWindow={...window,links:connections.slice(0,144),digest:textId(JSON.stringify(next)),
  ...(revisit.length?{revisit}:{})};
 return {...sample,courseIndex:next,coverage:{...sample.coverage,course:updated}};
}
