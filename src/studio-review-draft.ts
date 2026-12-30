import type {CourseIndex,SemanticPair} from '../shared/studio-course.mjs';
import {parseModel,type KnowledgeModel} from '../shared/knowledge-model.ts';
import type {Course} from './identity.ts';
import {textId} from '../shared/text-id.ts';
import {randomId} from './random-id.ts';
import {canonical,key,rejectionKey,reviewSchema as schema,sourceSchema,kind,checkBindings,type StudioReview,type ReviewSource} from '../shared/graph-review.ts';
export type {StudioReview,ReviewSource};
export type ReviewDraft={model:KnowledgeModel;review:StudioReview};
type Chapter=CourseIndex['chapters'][number];
type Pair=Pick<SemanticPair,'from'|'to'|'kind'>;
type Point=StudioReview['points'][number];
type Command=(Pair&{action:'merge'|'split'|'require'|'reject'|'undoReject'}|
 {action:'edit';from:number;to?:number;kind:SemanticPair['kind']})&{
 name?:string;other?:string;description?:string;aliases?:string[];conditions?:string;counterexample?:string
};

const current=(course:Course,s:ReviewSource)=>course.materials.includes(s.material)&&
 course.materialAssets?.[s.material]?.id===s.assetId;
function source(course:Course,c:Chapter){
 const result=sourceSchema.safeParse({material:c.material,section:c.section,
  assetId:course.materialAssets?.[c.material]?.id,focus:c.focus??''});
 if(result.success&&current(course,result.data))return result.data;
}
function courseModel(input:KnowledgeModel){
 const model=parseModel(input);
 if(model.entities.some(e=>e.keyword!==undefined))throw Error('课程图谱不能包含知识库关键词。');
 return model;
}

// The graph remains the sole owner of definitions, relations and revisions.
// An ordinary graph edit can rename an entity without invalidating its sources.
export function reviewDraft(course:Course):ReviewDraft{
 const model=courseModel(course.knowledgeModel===undefined?{revision:0,entities:[],relations:[]}:course.knowledgeModel);
 const review:StudioReview={courseId:course.id,revision:model.revision,points:[],declined:[]};
 const parsed=schema.safeParse(course.studioReview);
 if(!parsed.success||parsed.data.courseId!==course.id||parsed.data.revision>model.revision)return {model,review};
 const entities=new Set(model.entities.map(e=>e.id));
 for(const point of parsed.data.points){
  if(!entities.has(point.id))continue;
  const sources=point.sources.filter(s=>current(course,s));
  if(sources.length)review.points.push({...point,sources});
 }
 review.declined=parsed.data.declined.filter(d=>current(course,d.from)&&current(course,d.to));
 return checked(course,{model,review},true);
}

// Parse to detached objects before modifying a draft. Never update a stale
// source to a replacement file merely because it has the same display name.
export function checked(course:Course,draft:ReviewDraft,preferGraph=false):ReviewDraft{
 const model=courseModel(draft.model);
 const parsed=schema.safeParse(draft.review);
 if(!parsed.success)throw Error('审核标注无效，请核对章节、别名和说明长度。');
 const review=parsed.data;
 if(review.courseId!==course.id)throw Error('审核内容不属于当前教学班。');
 if(review.revision!==model.revision||model.revision!==(course.knowledgeModel?.revision??0))
  throw Error('知识图谱已更新，请重新打开后编辑。');
 checkBindings(review,model,s=>current(course,s),preferGraph);
 return {model,review};
}

function bound(review:StudioReview,s:ReviewSource){
 const id=key(s);
 return review.points.find(p=>p.sources.some(t=>key(t)===id));
}
export function reviewPoint(course:Course,draft:ReviewDraft,chapter:Chapter){
 const s=source(course,chapter);
 if(s&&draft.review.courseId===course.id&&draft.review.revision===(course.knowledgeModel?.revision??0))
  return bound(draft.review,s);
}
export function isReviewDeclined(course:Course,draft:ReviewDraft,index:CourseIndex,pair:Pair){
 const a=index.chapters[pair.from-1],b=index.chapters[pair.to-1];
 if(draft.review.courseId!==course.id||draft.review.revision!==(course.knowledgeModel?.revision??0)||
  a?.id!==pair.from||b?.id!==pair.to)return false;
 const from=source(course,a),to=source(course,b);
 if(!from||!to)return false;
 const id=rejectionKey({from,to,kind:pair.kind});
 return draft.review.declined.some(d=>rejectionKey(d)===id);
}

// An opaque ID ties a review-created prerequisite to the exact two bindings.
// Rejecting one suggestion must not remove a teacher's own graph edge.
export const anchor=(courseId:number,id:string,s:ReviewSource)=>textId(JSON.stringify([courseId,id,key(s)])).slice(0,32);
export const edgeId=(a:string,b:string)=>'studio-review:'+a+':'+b;
export const authoredEdge=(id:string)=>/^studio-review:[\da-f]{32}:[\da-f]{32}$/u.test(id);
export function disposable(entity:KnowledgeModel['entities'][number],model:KnowledgeModel){
 return /^studio-point:[\da-f-]{36}$/u.test(entity.id)&&!entity.quiz&&!entity.description&&
  !model.relations.some(r=>r.source===entity.id||r.target===entity.id);
}
function chapterSource(course:Course,index:CourseIndex,id:number){
 const chapter=index.chapters[id-1];
 const s=Number.isSafeInteger(id)&&chapter?.id===id&&source(course,chapter);
 if(!s)throw Error('章节或资料已变更，请重新核对。');
 if(index.chapters.some(c=>c!==chapter&&c.material===s.material&&c.section===s.section&&(c.focus??'')===s.focus))
  throw Error('存在无法区分的同名章节，请先核对原文。');
 return s;
}

export function applyReview(course:Course,draft:ReviewDraft,index:CourseIndex,command:Command):ReviewDraft{
 const {model,review}=checked(course,draft);
 const {action,kind:relation}=command;
 if(!kind.safeParse(relation).success)throw Error('审核关系无效。');
 const from=chapterSource(course,index,command.from);
 const first=bound(review,from);
 const result=()=>checked(course,{model,review},true);
 function edit(p:Point){
  const entity=model.entities.find(e=>e.id===p.id)!;
  if(command.name!==undefined)entity.name=command.name;
  if(command.description!==undefined)entity.description=command.description;
  if(command.aliases!==undefined)p.aliases=command.aliases;
  if(command.conditions!==undefined)p.conditions=command.conditions;
  if(command.counterexample!==undefined)p.counterexample=command.counterexample;
 }
 if(action==='edit'){
  if(!first)throw Error('请先确认此章节的知识点。');
  edit(first);
  return result();
 }
 const to=chapterSource(course,index,command.to);
 if(key(from)===key(to))throw Error('请选择两个不同章节。');
 const second=bound(review,to);
 const rejection={from,to,kind:relation};
 const remove=(type:SemanticPair['kind'])=>{
  const id=rejectionKey({...rejection,kind:type});
  review.declined=review.declined.filter(d=>rejectionKey(d)!==id);
 };
 if(action==='reject'||action==='undoReject'){
  remove(relation);
  if(action==='reject'){
   if(relation==='same'&&first&&first===second)throw Error('请先拆分已合并的知识点。');
   if(relation==='infer'&&first&&second){
    const edge=model.relations.find(e=>e.source===first.id&&e.target===second.id);
    if(edge){
     if(!authoredEdge(edge.id)||edge.relation!=='先修')throw Error('已有人工依赖关系，请在课程知识图谱中核对。');
     model.relations=model.relations.filter(e=>e!==edge);
    }
   }
   review.declined.push(rejection);
  }
  return result();
 }
 function attach(s:ReviewSource,name?:string){
  // Exact, explicitly supplied names may reuse existing teacher entities.
  // A coincidental chapter title never binds another chapter on its own.
  const title=(name??s.section).trim();
  let entity=model.entities.find(e=>canonical(e.name)===canonical(title));
  if(entity&&name===undefined)throw Error('知识点重名，请明确填写规范名。');
  if(!entity){
   entity={id:'studio-point:'+randomId(),name:title,description:''};
   model.entities.push(entity);
  }
  if(review.points.some(p=>p.id===entity.id))throw Error('同名知识点已有其他章节，请选择对应章节后再合并。');
  const p:Point={id:entity.id,aliases:[],conditions:'',counterexample:'',sources:[s]};
  review.points.push(p);
  return p;
 }
 function detach(p:Point,s:ReviewSource){
  p.sources=p.sources.filter(other=>key(other)!==key(s));
  if(!p.sources.length)review.points=review.points.filter(t=>t!==p);
  const token=anchor(course.id,p.id,s);
  model.relations=model.relations.filter(e=>!(e.relation==='先修'&&authoredEdge(e.id)&&
   ((e.source===p.id&&e.id.startsWith('studio-review:'+token+':'))||
    (e.target===p.id&&e.id.endsWith(':'+token)))));
  if(!p.sources.length)model.entities=model.entities.filter(e=>e.id!==p.id||!disposable(e,model));
 }
 if(action==='merge'){
  const name=command.name?.trim();
  const preferred=second&&name&&model.entities.some(e=>e.id===second.id&&canonical(e.name)===canonical(name))?second:undefined;
  const target=preferred??first??second??attach(from,command.name);
  if(first!==target&&first)detach(first,from);
  if(second!==target&&second)detach(second,to);
  if(!bound(review,from))target.sources.push(from);
  if(!bound(review,to))target.sources.push(to);
  edit(target);
  const merged=new Set(target.sources.map(key));
  review.declined=review.declined.filter(d=>d.kind!=='same'||!merged.has(key(d.from))||!merged.has(key(d.to)));
 }else if(action==='split'||action==='require'){
  const left=first??attach(from,command.name);
  edit(left);
  if(action==='split'&&second===left)detach(left,to);
  const right=second&&!(action==='split'&&second===left)?second:attach(to,command.other);
  if(left===right)throw Error('请为两个知识点填写不同的规范名。');
  if(command.other!==undefined)model.entities.find(e=>e.id===right.id)!.name=command.other;
  if(action==='split'){
   remove('same');
   review.declined.push({from,to,kind:'same'});
  }else{
   const existing=model.relations.find(e=>e.source===left.id&&e.target===right.id);
   if(!existing)model.relations.push({id:edgeId(anchor(course.id,left.id,from),anchor(course.id,right.id,to)),
    source:left.id,target:right.id,relation:'先修'});
   else if(existing.relation!=='先修')throw Error('已有人工依赖关系，请在课程知识图谱中核对。');
   remove('infer');
  }
 }else throw Error('审核操作无效。');
 return result();
}
