import {Graph,alg} from '@dagrejs/graphlib';
import {z} from 'zod';
import {graphLimits,graphLimitMessages,withinBindingLimit} from './graph-schemas.ts';

export type KnowledgeEntity={
 id:string;name:string;description:string;keyword?:string;
 quiz?:{point:string;questionIds:string[]};
};
// Both relations point from the foundation to the more advanced entity.
export type KnowledgeRelation={id:string;source:string;target:string;relation:'先修'|'依赖'};
export type KnowledgeModel={revision:number;entities:KnowledgeEntity[];relations:KnowledgeRelation[]};

const nonblank=z.string().refine(value=>!!value.trim());
function schema(strict:boolean){
 // Public projection strips unknown metadata. Editing must never overwrite
 // unrecognised fields from a future or damaged backup.
 const object=strict?z.strictObject:z.object;
 return object({
  revision:z.int().nonnegative(),
  entities:z.array(object({
   id:nonblank,name:z.string().trim().min(1).max(100),description:z.string().trim().max(500),
   keyword:z.string().trim().min(1).max(24).optional(),
   quiz:object({point:nonblank,questionIds:z.array(nonblank).min(1)}).optional()
  })),
  relations:z.array(object({id:nonblank,source:nonblank,target:nonblank,relation:z.enum(['先修','依赖'])}))
 });
}
const editableSchema=schema(true),publicSchema=schema(false);

export function parseModel(input:unknown,publicView=false):KnowledgeModel{
 const result=(publicView?publicSchema:editableSchema).safeParse(input);
 if(!result.success){
  switch(result.error.issues[0].path[2]){
   case 'name':throw Error('请填写实体名称，最多 100 字。');
   case 'description':throw Error('实体说明最多 500 字。');
   case 'keyword':throw Error('关键词不能为空，最多 24 字。');
   case 'quiz':throw Error('自测题绑定格式无效。');
   default:throw Error('知识图谱数据格式无效。');
  }
 }
 const model=result.data;
 const ids=new Map<string,string>(),names=new Set<string>(),questions=new Set<string>(),keywords=new Set<string>();
 for(const entity of model.entities){
  if(ids.has(entity.id))throw Error('实体编号重复。');
  // Keep application IDs opaque, including characters reserved by graphlib.
  ids.set(entity.id,String(ids.size));
  const name=entity.name.normalize('NFKC').toLowerCase();
  if(names.has(name))throw Error('实体名称重复。');
  names.add(name);
  if(entity.keyword){
   const keyword=entity.keyword.toLowerCase();
   if(keywords.has(keyword))throw Error('同一关键词只能绑定一次。');
   keywords.add(keyword);
  }
  for(const id of entity.quiz?.questionIds||[]){
   if(questions.has(id))throw Error('同一道自测题只能绑定一次。');
   questions.add(id);
  }
 }
 const graph=new Graph({directed:true}),edges=new Set<string>();
 for(const edge of model.relations){
  if(edges.has(edge.id))throw Error('关系编号重复。');
  edges.add(edge.id);
  const source=ids.get(edge.source),target=ids.get(edge.target);
  if(source===undefined||target===undefined)throw Error('关系两端必须是当前图谱中的实体。');
  if(source===target)throw Error('不能将实体关联到自身。');
  if(graph.hasEdge(source,target))throw Error('相同方向的两个实体之间只能有一条关系。');
  graph.setEdge(source,target);
 }
 if(!alg.isAcyclic(graph))throw Error('先修和依赖关系不能形成循环。');
 return model;
}

export function validateKnowledgeModel(draft:KnowledgeModel):void{
 parseModel(draft);
}

// Local backups may exceed the teaching service's limits. Check only remote
// edits, before a confirmed change replaces the last resumable draft.
export function validateRemoteGraph(draft:KnowledgeModel):void{
 if(draft.entities.length>graphLimits.entities)throw Error(graphLimitMessages.entities);
 if(draft.relations.length>graphLimits.relations)throw Error(graphLimitMessages.relations);
 if(!withinBindingLimit(draft.entities))throw Error(graphLimitMessages.bindings);
 validateKnowledgeModel(draft);
}

export function sameQuizBinding(quiz:KnowledgeEntity['quiz'],other:KnowledgeEntity['quiz']){
 return !!quiz&&!!other&&quiz.point===other.point&&quiz.questionIds.length===other.questionIds.length
  &&quiz.questionIds.every((id,i)=>other.questionIds[i]===id);
}
