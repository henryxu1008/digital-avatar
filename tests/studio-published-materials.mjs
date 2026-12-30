import assert from 'node:assert/strict';
import {applyReview,reviewDraft} from '../src/studio-review-draft.ts';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';
import {courseOrder,courseWindowIssue} from '../shared/studio-course.mjs';
import {catalogueSources,chapterKey,publishedExclusions} from '../shared/graph-review.ts';
import {hash} from './studio-document-replay.mjs';

// Fixed classroom decisions for the experiment, not human endorsements.
// Bind to existing graph entities so ephemeral IDs cannot affect a replay.
export const baseline=[
 {id:'ols',name:'普通最小二乘法',description:''},
 {id:'ridge',name:'岭回归',description:''}
];

export function filesFor(book){
 return [...Map.groupBy(book.sources,s=>s.material)].map(([material,rows])=>({
  material,sections:rows.map(({section:label,text})=>({label,text}))
 }));
}

// Shorten one actual excerpt. No new or synthetic statement enters the book.
export function replacement(files){
 const next=structuredClone(files[1]),ridge=next.sections[1];
 const [first,second]=ridge.text.split('\n');
 assert.ok(first&&second&&/Ridge regression/i.test(first));
 ridge.text=first;
 return [next];
}

export function proposal(graph,files,note){
 const {course,index,data,changes}=prepareCatalogue(graph,files);
 assert.equal(index.chapters.length,12);
 let draft=reviewDraft(course);
 for(const action of [
  {action:'merge',from:3,to:7,kind:'same',name:'岭回归',aliases:['Ridge regression','Tikhonov 正则化'],
   description:'在最小二乘目标中加入 L2 惩罚。',conditions:'线性回归与平方损失',counterexample:'Lasso 采用 L1 惩罚。'},
  {action:'require',from:6,to:7,kind:'infer',name:'普通最小二乘法'},
  {action:'reject',from:4,to:9,kind:'same'}
 ])draft=applyReview(course,draft,index,action);
 const {entities,relations}=draft.model;
 assert.deepEqual(entities.map(e=>e.id).sort(),['ols','ridge']);
 assert.deepEqual(relations.map(r=>[r.source,r.target,r.relation]),[['ols','ridge','先修']]);
 return {changes,body:{
  expectedRevision:graph.model.revision,entities,relations,questionVersions:[],
  studio:{action:'propose',materialsDigest:graph.materialsDigest,data:{catalogue:data.catalogue,review:draft.review},note}
 }};
}

export function verifyProjection(sample){
 const {courseIndex:index,sources,coverage:{course}}=sample;
 assert.equal(courseWindowIssue(course,sources),null);
 assert.equal(sources.length,12);
 assert.equal(index.chapters.length,12);
 assert.equal(new Set(sources.map(r=>r.material)).size,2);
 const {points,prerequisites,declined}=index.reviewed;
 const ridge=points.find(t=>t.id==='ridge');
 assert.deepEqual(ridge.chapters,[3,7]);
 assert.deepEqual(ridge.aliases,['Ridge regression','Tikhonov 正则化']);
 assert.equal(ridge.counterexample,'Lasso 采用 L1 惩罚。');
 assert.deepEqual(prerequisites,[[6,3],[6,7]]);
 assert.deepEqual(declined,[[4,9,'same']]);
 assert.deepEqual(course.revisit,[7]);
 const order=courseOrder(course);
 assert.ok(order.indexOf(6)<order.indexOf(3)&&order.indexOf(3)<order.indexOf(7));
 return order;
}

export function studentMaterials(book,source){
 const sample=publishedSample(source,0);
 verifyProjection(sample);
 const originals=new Map(book.sources.map(s=>[chapterKey(s),s.text]));
 for(const s of sample.sources)assert.ok(originals.get(chapterKey(s))?.includes(s.text),s.section);
 // Never silently reuse reviewedMaterials' device-local projection.
 return {book:{...book,projectCourse:()=>publishedSample(source,0)},sample};
}

// Retain only stable, student-visible bindings and fingerprints. Passage
// text is rehydrated from the hash-checked public material during replay.
export function publicationRecord(source){
 const {model,studio:{catalogue,review}}=source;
 const chapters=catalogue.map(c=>[c.material,c.section,c.digest,hash(c.focus)]);
 const ids=new Map(catalogue.map((c,i)=>[chapterKey(c),i+1]));
 const number=c=>{
  const id=ids.get(chapterKey(c));
  assert.ok(id&&catalogue[id-1].focus===c.focus);
  return id;
 };
 const points=review.points.map(({id,aliases,conditions,counterexample,sources})=>({
  id,aliases,conditions,counterexample,chapters:sources.map(number)
 }));
 const sample=publishedSample(source,0);
 return {revision:model.revision,chapters,
  entities:model.entities.map(({id,name,description})=>({id,name,description})),
  relations:model.relations.map(({source,target,relation})=>[source,target,relation]),
  points,exclusions:source.exclusions,
  order:verifyProjection(sample),digest:sample.coverage.course.digest};
}

export function replayPublication(book,record){
 const files=filesFor(book),materials=files.map(f=>f.material);
 const model={revision:record.revision,entities:record.entities,
  relations:record.relations.map(([source,target,relation],i)=>({id:'edge-'+(i+1),source,target,relation}))};
 const graph={courseId:1,canEdit:false,model,materials,questions:[]};
 const {data:{catalogue}}=prepareCatalogue({...graph,canEdit:true},files);
 const sources=[...catalogueSources(catalogue).values()];
 const at=id=>{assert.ok(Number.isSafeInteger(id)&&sources[id-1]);return sources[id-1]};
 const review={courseId:graph.courseId,revision:model.revision,
  points:record.points.map(({chapters,...p})=>({...p,sources:chapters.map(at)})),
  declined:[]};
 const source={...graph,studio:{catalogue,review},exclusions:record.exclusions};
 assert.deepEqual(publicationRecord(source),record,'Published evidence no longer matches the captured student version');
 return {...studentMaterials(book,source),source};
}

// Rebuild the teacher's exact chapter anchors, independently of the public
// snapshot. A publication may keep the names but must retire the old C7 edge.
export function replayChange(book,record,change){
 const files=filesFor(book);
 const initial={courseId:1,materials:files.map(f=>f.material),canEdit:true,questions:[],
  model:{revision:record.revision-1,entities:baseline,relations:[]}};
 const {body:{entities,relations,studio:{data:first}}}=proposal(initial,files,'');
 const model={revision:record.revision,entities,relations};
 const current={...initial,model,studio:{catalogue:first.catalogue,review:{...first.review,revision:record.revision}}};
 const {course,changes,data}=prepareCatalogue(current,replacement(files));
 assert.equal(changes.kept.length,11);
 assert.deepEqual(changes.affected,['岭回归']);
 assert.equal(changes.changed.length,1);
 assert.deepEqual(course.knowledgeModel.relations,[]);
 const next=publishedSample({...current,model:course.knowledgeModel,studio:data},0);
 assert.deepEqual(next.courseIndex.reviewed.prerequisites,[]);
 assert.deepEqual(next.courseIndex.reviewed.points.find(p=>p.id==='ridge').chapters,[3]);
 assert.deepEqual(change,{revision:record.revision+1,changed:7,affected:changes.affected,
  chapterDigest:data.catalogue[6].digest,digest:next.coverage.course.digest});
 const source={...current,canEdit:false,model:{...course.knowledgeModel,revision:change.revision},
  exclusions:publishedExclusions(data),studio:{catalogue:data.catalogue,review:{...data.review,revision:change.revision,declined:[]}}};
 return {source,sample:publishedSample(source,0)};
}
