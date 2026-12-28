import {Graph,alg} from '@dagrejs/graphlib';
import {graphSources,type GraphNode,type KnowledgeGraph} from './knowledge-graph-data.ts';
import type {KnowledgeModel} from './knowledge-model.ts';

export const entityNodeId=(id:string)=>'entity:'+id;

export function modelGraph(model:KnowledgeModel):KnowledgeGraph{
 return {
  nodes:model.entities.map(e=>({id:entityNodeId(e.id),entityId:e.id,kind:'知识点',label:e.name,description:e.description})),
  edges:model.relations.map(e=>({source:entityNodeId(e.source),target:entityNodeId(e.target),relation:e.relation}))
 };
}

// Only replace a derived point after an explicit import. Re-resolve its links
// against the current visible sources, never against a saved copy of a document.
export function projectKnowledgeModel(raw:KnowledgeGraph,model:KnowledgeModel):KnowledgeGraph{
 if(!model.entities.length||!raw.nodes.length)return raw;
 const managed=modelGraph(model);
 const questions=new Map<string,{point:string;node:GraphNode}>(),keywords=new Map<string,GraphNode>();
 model.entities.forEach(({quiz,keyword},index)=>{
  const node=managed.nodes[index];
  if(quiz)for(const qid of quiz.questionIds)questions.set(qid,{point:quiz.point,node});
  if(keyword)keywords.set(keyword.toLowerCase(),node);
 });
 const targets=new Map<string,Set<string>>();
 const nodes:GraphNode[]=[];
 for(const node of raw.nodes){
  if(node.kind==='关键词'){
   const mapped=keywords.get(node.label.toLowerCase());
   if(mapped){targets.set(node.id,new Set([mapped.id]));continue}
  }
  if(node.questionIds){
   const ids=new Set<string>(),remaining:string[]=[];
   for(const qid of node.questionIds){
    const linked=questions.get(qid);
    if(!linked||linked.point!==node.label){remaining.push(qid);continue}
    (linked.node.questionIds??=[]).push(qid);
    ids.add(linked.node.id);
   }
   if(remaining.length){
    nodes.push({...node,questionIds:remaining});
    ids.add(node.id);
   }
   targets.set(node.id,ids);
  }else nodes.push(node);
 }
 const edges=raw.edges.flatMap(edge=>[...(targets.get(edge.target)??[edge.target])].map(target=>({...edge,target})));
 const attached=new Set(edges.map(edge=>edge.target));
 for(const node of managed.nodes){
  if(!attached.has(node.id))edges.push({source:raw.nodes[0].id,target:node.id,relation:'包含'});
 }
 return {nodes:[...nodes,...managed.nodes],edges:[...edges,...managed.edges],sources:graphSources(raw)};
}

export function learningPaths(graph:KnowledgeGraph):KnowledgeGraph{
 return {nodes:graph.nodes.filter(n=>n.entityId),edges:graph.edges.filter(e=>e.relation==='先修'||e.relation==='依赖')};
}

// Traverse both kinds together. A prerequisite of a dependency is also needed.
// Topological order presents one valid sequence without inventing extra edges.
export function studyOrder(paths:KnowledgeGraph,target?:string){
 const dag=new Graph({directed:true});
 const keys=new Map(paths.nodes.map((n,i)=>[n.id,String(i)]));
 for(const key of keys.values())dag.setNode(key);
 for(const edge of paths.edges)dag.setEdge(keys.get(edge.source)!,keys.get(edge.target)!);
 const selected=target&&keys.get(target);
 const ancestors=selected?alg.dijkstra(dag,selected,undefined,id=>dag.inEdges(id)??[]):undefined;
 return alg.topsort(dag).filter(id=>!ancestors||Number.isFinite(ancestors[id].distance))
  .map(id=>paths.nodes[Number(id)]);
}
