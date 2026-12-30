import type {CourseGraph} from '../shared/knowledge-api.ts';
import {alignChapters} from '../shared/chapter-alignment.ts';
import type {KnowledgeModel} from '../shared/knowledge-model.ts';
import {books,catalogueDigest,catalogueSources,chapterKey,publicationAsset,validatePublication,
 type StudioPublication,type Catalogue,type ReviewSource,type MaterialOrigin} from '../shared/graph-review.ts';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {textId} from '../shared/text-id.ts';
import type {Course} from './identity.ts';
import type {ChapterSection} from './course-file-chapters.ts';
import {fileKind} from './course-file-meta.ts';
import {outlineChapters} from './studio-chapters.ts';
import {createOutlineSampler,chapterLabel,chunks} from './studio-outline-sources.ts';
import {anchor,authoredEdge,edgeId} from './studio-review-draft.ts';
import {applyReviewedCourse} from './studio-reviewed-course.ts';
type Material={material:string;sections:ChapterSection[];origin?:Omit<MaterialOrigin,'material'|'catalogueDigest'>};
export type PublicationChanges={added:string[];changed:string[];removed:string[];kept:string[];affected:string[];renamed:string[];moved:string[]};
const title=(c:Pick<ReviewSource,'material'|'section'>)=>c.material+' · '+c.section;

export function publicationChanges(before:StudioPublication|undefined,after:StudioPublication,model?:KnowledgeModel,
 alignment=alignChapters(before?.catalogue??[],after.catalogue)):PublicationChanges{
 const prior=before?.catalogue??[],next=after.catalogue;
 const {kept,added,removed,changed,renamed,moved}=alignment;
 const current=(id:number)=>title(next[id-1]);
 const preserved=new Set([...kept.keys()].map(id=>chapterKey(prior[id-1])));
 const changes:PublicationChanges={
  added:added.map(current),removed:removed.map(id=>title(prior[id-1])),affected:[],
  changed:[...changed.values()].sort((a,b)=>a-b).map(current),kept:[...kept.values()].sort((a,b)=>a-b).map(current),
  renamed:[...renamed].map(id=>title(prior[id-1])+' → '+next[kept.get(id)!-1].section),
  moved:[...moved].map(id=>current(kept.get(id)!)+' · '+id+' → '+kept.get(id))
 };
 const names=new Map(model?.entities.map(e=>[e.id,e.name]));
 for(const point of before?.review.points??[]){
  const affected=point.sources.filter(s=>!preserved.has(chapterKey(s)));
  if(affected.length)changes.affected.push(names.get(point.id)??affected.map(title).join('、'));
 }
 return changes;
}

// A changed digest invalidates the chapter even when its retained quotation
// stayed the same. Unchanged siblings are rebound to the new material ID.
function rebind(source:CourseGraph,catalogue:Catalogue){
 const {model,courseId,studio:before}=source;
 const data:StudioPublication={catalogue,review:{courseId,revision:model.revision,points:[],declined:[]}};
 if(!before)return {data,model};
 validatePublication(before,courseId,source.materials,model);
 const bindings=catalogueSources(catalogue),mapped=new Map<string,ReviewSource>();
 for(const [from,to] of alignChapters(before.catalogue,catalogue).kept){
  mapped.set(chapterKey(before.catalogue[from-1]),bindings.get(chapterKey(catalogue[to-1]))!);
 }
 const surviving=(s:ReviewSource)=>mapped.get(chapterKey(s));
 const anchors=new Map<string,string>();
 for(const p of before.review.points){
  const sources:ReviewSource[]=[];
  for(const s of p.sources){
   const current=surviving(s);
   if(!current)continue;
   sources.push(current);
   anchors.set(anchor(courseId,p.id,s),anchor(courseId,p.id,current));
  }
  if(sources.length)data.review.points.push({...p,sources});
 }
 for(const row of before.review.declined){
  const from=surviving(row.from),to=surviving(row.to);
  if(from&&to)data.review.declined.push({from,to,kind:row.kind});
 }
 // A review-created dependency names its exact two passages. An unrelated
 // manual edge belongs to the course graph and has its own editing rules.
 const relations=model.relations.flatMap(edge=>{
  if(!authoredEdge(edge.id)||edge.relation!=='先修')return [edge];
  const [,a,b]=edge.id.split(':'),from=anchors.get(a),to=anchors.get(b);
  return from&&to?[{...edge,id:edgeId(from,to)}]:[];
 });
 return {data,model:{...model,relations}};
}

function courseFor(source:CourseGraph,data:StudioPublication,model:KnowledgeModel):Course{
 validatePublication(data,source.courseId,source.materials,model);
 const files=books(data.catalogue);
 const materialAssets=Object.fromEntries([...files].map(([material,rows])=>[material,{
  id:publicationAsset(rows,material),kind:fileKind(material)??'docx',originalName:material,size:0,publishedAt:''
 }]));
 return {id:source.courseId,name:'',teacher:'',classId:'',welcome:'',assistantName:'',thinking:false,search:false,
  materials:[...files.keys()],materialAssets,knowledgeModel:model,studioReview:data.review};
}

function sampleOf(course:Course,data:StudioPublication,part:number){
 const sampler=createOutlineSampler({part,course:true,semantic:true});
 for(const [name,rows] of books(data.catalogue)){
  sampler.add({name,assetId:course.materialAssets![name].id,
   sections:rows.map((c,i)=>({label:c.section,text:c.focus,chapter:c.section,chapterId:i+1}))});
 }
 const sample=sampler.result(),index=sample.courseIndex,window=sample.coverage.course;
 if(!index||!window||index.chapters.length!==data.catalogue.length)throw Error('教材目录与生成范围不一致。');
 // Keep the exact approved excerpt as the cross-device review anchor.
 for(const [i,c] of index.chapters.entries()){
  const row=data.catalogue[i];
  if(chapterKey(c)!==chapterKey(row))throw Error('教材目录与生成范围不一致。');
  c.focus=row.focus;
 }
 window.digest=textId(JSON.stringify(index));
 return {...sample,courseIndex:index};
}

export function publishedSample(source:CourseGraph,part=0){
 const data=source.studio;
 if(!data)throw Error('当前教学班尚未发布教材复核结果。');
 let publication=data;
 if(source.exclusions?.length){
  const rows=[...catalogueSources(data.catalogue).values()];
  const declined=source.exclusions.map(([from,to,kind])=>{
   if(!rows[from-1]||!rows[to-1])throw Error('教材目录与生成范围不一致。');
   return {from:rows[from-1],to:rows[to-1],kind};
  });
  publication={...data,review:{...data.review,declined}};
 }
 const course=courseFor(source,publication,source.model);
 return applyReviewedCourse(course,sampleOf(course,data,part));
}

function entries({material,sections}:Material):Catalogue{
 const rows:Catalogue=[],labels=new Map<string,number>();
 for(const {label,texts} of outlineChapters(sections,false)){
  const normalized=texts.map(t=>t.replace(/\r\n?/gu,'\n').trim()).filter(Boolean);
  if(!normalized.length)continue;
  const focus=chunks(normalized[0],false).next().value;
  if(!focus)continue;
  const section=chapterLabel(label.trim(),labels);
  rows.push({material,section,focus,digest:textId(JSON.stringify(normalized))});
  if(rows.length>1000)throw Error('教材复核最多支持 1000 个章节。');
 }
 if(!rows.length)throw Error('所选资料没有可提取文本，请更换资料。');
 return rows;
}

export function prepareCatalogue(source:CourseGraph,files:Material[]){
 const catalogue=books(source.studio?.catalogue??[]),seen=new Set<string>();
 for(const file of files){
  if(!source.materials.includes(file.material)||seen.has(file.material))throw Error('资料已变更，请重新核对章节。');
  seen.add(file.material);
  catalogue.set(file.material,entries(file));
 }
 const rows=[...catalogue.values()].flat();
 if(!rows.length)throw Error('请先选择教材。');
 if(rows.length>1000)throw Error('教材复核最多支持 1000 个章节。');
 const {data,model}=rebind(source,rows);
 const origins=new Map(source.studio?.origins?.map(o=>[o.material,o]));
 for(const {material,origin} of files){
  const digest=catalogueDigest(catalogue.get(material)!,material);
  if(origin)origins.set(material,{material,...origin,catalogueDigest:digest});
  else if(origins.has(material)&&origins.get(material)!.catalogueDigest!==digest)
   throw Error('请重新选择教材原件以更新文件指纹。');
 }
 if(origins.size)data.origins=[...origins.values()];
 const course=courseFor(source,data,model);
 const index=sampleOf(course,data,0).courseIndex;
 return {course,index,data,changes:publicationChanges(source.studio,data,source.model)};
}

export async function preparePublication(source:CourseGraph,files:{material:string;file:File}[],signal:AbortSignal){
 const parsed:Material[]=[];
 for(const {material,file} of files){
  signal.throwIfAborted();
  const kind=fileKind(file.name);
  if(!kind||kind==='xlsx')throw Error('请选择 PDF、DOCX 或 PPTX 教材。');
  const {parse,chapterSections,LOCAL_FILE_LIMIT}=await import('./course-file-reader.ts');
  if(!file.size||file.size>LOCAL_FILE_LIMIT)throw Error('本地预览版仅支持 25MB 以内的非空文件');
  // Hash the local file bytes, independently of the text extracted by the parser.
  const fileDigest=bytesToHex(sha256(new Uint8Array(await file.arrayBuffer())));
  signal.throwIfAborted();
  const doc=await parse(file,kind);
  signal.throwIfAborted();
  if(doc.indexLimited)throw Error('教材超出完整读取范围，请分册后再复核。');
  parsed.push({material,sections:await chapterSections(doc,kind,signal),
   origin:{fileDigest,bytes:file.size,format:kind,parser:'course-files-v1'}});
 }
 signal.throwIfAborted();
 return prepareCatalogue(source,parsed);
}
