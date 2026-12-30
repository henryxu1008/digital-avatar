import {z} from 'zod';
import {graphLimits} from './graph-schemas.ts';
import type {KnowledgeModel} from './knowledge-model.ts';
import {textId} from './text-id.ts';

const text=(max:number)=>z.string().max(max).regex(/^[^\u0000\ud800-\udfff]*$/u);
const label=(max:number)=>text(max).refine(s=>!!s.trim()&&s.trim()===s);
export const sourceSchema=z.strictObject({
 material:label(250),section:label(150),assetId:label(256),focus:text(700)
});
export const kind=z.enum(['same','infer','related']);
const pointSchema=z.strictObject({
 id:label(128),aliases:z.array(label(100)).max(20),conditions:text(500),counterexample:text(500),
 sources:z.array(sourceSchema).min(1).max(1000)
});
export const reviewSchema=z.strictObject({
 courseId:z.int().positive(),revision:z.int().nonnegative(),
 points:z.array(pointSchema).max(graphLimits.entities),
 declined:z.array(z.strictObject({from:sourceSchema,to:sourceSchema,kind})).max(graphLimits.relations)
});
export type ReviewSource=z.infer<typeof sourceSchema>;
export type StudioReview=z.infer<typeof reviewSchema>;
type BoundPoint={id:string;chapters:number[]};
// The first occurrence introduces the concept. Keep server admission and
// the published reader's interpretation of teacher links identical.
export function reviewedPrerequisites(points:BoundPoint[],relations:KnowledgeModel['relations']){
 const byId=new Map(points.map(p=>[p.id,p.chapters]));
 const links:[number,number][]=[];
 for(const {source,target} of relations){
  const from=byId.get(source)?.[0];
  if(from)for(const to of byId.get(target)??[])if(from!==to)links.push([from,to]);
 }
 return links;
}
export function reviewedRecaps(points:BoundPoint[]){
 return points.flatMap(p=>p.chapters.slice(1).map(to=>[p.chapters[0],to] as const));
}
export const canonical=(s:string)=>s.normalize('NFKC').toLowerCase();
export const key=({material,assetId,section,focus}:ReviewSource)=>JSON.stringify([material,assetId,section,focus]);

// A reviewed prerequisite belongs to two exact chapter bindings. A manual
// graph edge, even between the same points, has no such dependency.
export const anchor=(courseId:number,id:string,s:ReviewSource)=>textId(JSON.stringify([courseId,id,key(s)])).slice(0,32);
export const edgeId=(a:string,b:string)=>'studio-review:'+a+':'+b;
export const authoredEdge=(id:string)=>/^studio-review:[\da-f]{32}:[\da-f]{32}$/u.test(id);
export function projectReviewModel(model:KnowledgeModel,review?:StudioReview,
 rebind?:(source:ReviewSource)=>ReviewSource|undefined):KnowledgeModel{
 if(!model.relations.some(e=>e.relation==='先修'&&authoredEdge(e.id)))return model;
 const anchors=new Map<string,{point:string;token:string}>();
 if(review)for(const point of review.points)for(const source of point.sources){
  const next=rebind?rebind(source):source;
  if(!next)continue;
  const token=anchor(review.courseId,point.id,source);
  anchors.set(token,{point:point.id,token:next===source?token:anchor(review.courseId,point.id,next)});
 }
 const relations=model.relations.flatMap(edge=>{
  if(edge.relation!=='先修'||!authoredEdge(edge.id))return [edge];
  const [,a,b]=edge.id.split(':'),from=anchors.get(a),to=anchors.get(b);
  if(from?.point!==edge.source||to?.point!==edge.target)return [];
  return rebind?[{...edge,id:edgeId(from.token,to.token)}]:[edge];
 });
 return {...model,relations};
}

export function rejectionKey({from,to,kind}:StudioReview['declined'][number]){
 const ends=[key(from),key(to)];
 return JSON.stringify([kind,...(kind==='infer'?ends:ends.sort())]);
}
export function checkBindings(review:StudioReview,model:KnowledgeModel,current:(s:ReviewSource)=>boolean,preferGraph=false){
 const entities=new Set(model.entities.map(e=>e.id)),sources=new Map<string,string>(),declined=new Set<string>();
 for(const p of review.points){
  if(!entities.delete(p.id))throw Error('知识点已失效或存在重复标注。');
  if(new Set(p.aliases.map(canonical)).size!==p.aliases.length)throw Error('同一知识点的别名不能重复。');
  for(const s of p.sources){
   if(!current(s))throw Error('资料已变更，请重新核对章节。');
   if(sources.has(key(s)))throw Error('同一章节不能重复绑定知识点。');
   sources.set(key(s),p.id);
  }
 }
 // A prerequisite is between entities. Its projection can reach several
 // chapters, even when the teacher confirmed it using a different pair.
 // A later graph edit or an explicit approval supersedes earlier rejections
 // for those entities in that direction only.
 const approved=new Set(model.relations.map(e=>JSON.stringify([e.source,e.target])));
 review.declined=review.declined.filter(d=>{
  if(!current(d.from)||!current(d.to))throw Error('资料已变更，请重新核对章节。');
  const id=rejectionKey(d);
  if(key(d.from)===key(d.to)||declined.has(id))throw Error('拒绝记录重复或章节无效。');
  if(d.kind==='same'&&sources.has(key(d.from))&&sources.get(key(d.from))===sources.get(key(d.to)))
   throw Error('不能同时合并并拒绝同一知识点。');
  declined.add(id);
  if(d.kind==='infer'&&approved.has(JSON.stringify([sources.get(key(d.from)),sources.get(key(d.to))]))){
   if(!preferGraph)throw Error('已有人工依赖关系，请在课程知识图谱中核对。');
   return false;
  }
  return true;
 });
}

// The remote course has no device-local asset IDs. Signatures are scoped to
// one material, independent of the device and of other books in this course.
const digest=z.string().regex(/^[a-f0-9]{64}$/);
// The uploader declares the file identity. The server has the excerpts,
// not the private file bytes, and can independently check the catalogue only.
const originSchema=z.strictObject({
 material:label(250),fileDigest:digest,bytes:z.int().positive().max(25*1024*1024),
 format:z.enum(['pdf','docx','pptx']),parser:z.string().refine(s=>s==='course-files-v1'),catalogueDigest:digest
});
export type MaterialOrigin=z.infer<typeof originSchema>;
export const publicationSchema=z.strictObject({
 catalogue:z.array(z.strictObject({
  material:label(250),section:label(150),focus:label(700),digest
 })).min(1).max(1000),
 origins:z.array(originSchema).min(1).max(1000).optional(),
 review:reviewSchema
});
export type StudioPublication=z.infer<typeof publicationSchema>;
export type Catalogue=StudioPublication['catalogue'];
export function publishedExclusions({review,catalogue}:StudioPublication){
 const ordinals=new Map(catalogue.map((row,i)=>[chapterKey(row),i+1]));
 return review.declined.map(d=>[ordinals.get(chapterKey(d.from))!,ordinals.get(chapterKey(d.to))!,d.kind] as [number,number,typeof d.kind]);
}
export function catalogueDigest(catalogue:Catalogue,material:string){
 return textId(JSON.stringify(catalogue.filter(c=>c.material===material)
  .map(c=>[material,c.section,c.digest,c.focus])));
}
export const publicationAsset=catalogueDigest;
export const chapterKey=({material,section}:Pick<ReviewSource,'material'|'section'>)=>JSON.stringify([material,section]);
export function books(catalogue:Catalogue){
 const groups=new Map<string,Catalogue>();
 for(const entry of catalogue){
  const rows=groups.get(entry.material)??[];
  rows.push(entry);groups.set(entry.material,rows);
 }
 return groups;
}
export function catalogueSources(catalogue:Catalogue){
 const result=new Map<string,ReviewSource>();
 for(const [material,rows] of books(catalogue)){
  const assetId=publicationAsset(rows,material);
  for(const {section,focus} of rows){
   const id=chapterKey({material,section});
   if(result.has(id))throw Error('存在无法区分的同名章节，请先核对原文。');
   result.set(id,{material,section,focus,assetId});
  }
 }
 return result;
}
export function validatePublication(data:StudioPublication,courseId:number,materials:string[],model:KnowledgeModel){
 const {catalogue,review,origins}=publicationSchema.parse(data);
 if(review.courseId!==courseId)throw Error('审核内容不属于当前教学班。');
 if(review.revision!==model.revision)throw Error('知识图谱已更新，请重新打开后编辑。');
 const allowed=new Set(materials),seen=new Set<string>();
 let previous:string|undefined;
 for(const {material} of catalogue){
  if(!allowed.has(material)||previous!==material&&seen.has(material))throw Error('资料已变更，请重新核对章节。');
  previous=material;seen.add(material);
 }
 if(origins){
  const remaining=books(catalogue);
  for(const origin of origins){
   const rows=remaining.get(origin.material);
   if(!rows||origin.catalogueDigest!==catalogueDigest(rows,origin.material))
    throw Error('资料已变更，请重新核对章节。');
   remaining.delete(origin.material);
  }
 }
 const bound=new Set([...catalogueSources(catalogue).values()].map(key));
 checkBindings(review,model,s=>bound.has(key(s)));
 if(projectReviewModel(model,review).relations.length!==model.relations.length)
  throw Error('资料已变更，请重新核对章节。');
}

// History and restores can only expose sources visible in today's roster.
export function projectPublication(data:StudioPublication,materials:string[],model:KnowledgeModel):StudioPublication|undefined{
 const allowed=new Set(materials),entities=new Set(model.entities.map(e=>e.id));
 const catalogue=data.catalogue.filter(c=>allowed.has(c.material));
 if(!catalogue.length)return;
 const bound=new Set([...catalogueSources(catalogue).values()].map(key));
 const live=(s:ReviewSource)=>bound.has(key(s));
 const review={...data.review,revision:model.revision,
  points:data.review.points.filter(p=>entities.has(p.id)).map(p=>({...p,sources:p.sources.filter(live)})).filter(p=>p.sources.length),
  declined:data.review.declined.filter(d=>live(d.from)&&live(d.to))};
 checkBindings(review,projectReviewModel(model,review),live,true);
 const origins=data.origins?.filter(o=>allowed.has(o.material));
 return {catalogue,review,...(origins?.length?{origins}:{})};
}
