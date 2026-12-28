import type {KnowledgeEntity} from '../shared/knowledge-model.ts';

export type GraphNode={
 id:string;
 kind:'课程'|'教材'|'章节'|'资料'|'知识点'|'知识库'|'关键词';
 label:string;
 description?:string;
 sourceId?:string;
 questionIds?:string[];
 entityId?:string;
};
export type GraphEdge={source:string;target:string;relation:'包含'|'考查'|'提及'|'先修'|'依赖'};
export type GraphSource=Pick<KnowledgeEntity,'keyword'|'quiz'>&{label:string;parent?:string};
export type KnowledgeGraph={nodes:GraphNode[];edges:GraphEdge[];sources?:GraphSource[]};

// Capture only visible source labels and question IDs before projection replaces
// them with managed points. Which sources are free depends on the current draft.
export function graphSources(graph:KnowledgeGraph):GraphSource[]{
 if(graph.sources)return graph.sources;
 const labels=new Map(graph.nodes.map(n=>[n.id,n.label]));
 const parents=new Map(graph.edges.filter(e=>e.relation==='考查').map(e=>[e.target,labels.get(e.source)]));
 const sources:GraphSource[]=[];
 for(const {id,entityId,kind,label,questionIds} of graph.nodes){
  if(entityId)continue;
  if(kind==='关键词')sources.push({label,keyword:label});
  if(questionIds?.length)sources.push({label,parent:parents.get(id),quiz:{point:label,questionIds}});
 }
 return sources;
}

export function availableSources(graph:KnowledgeGraph,entities:KnowledgeEntity[],editingId?:string){
 const others=entities.filter(e=>e.id!==editingId);
 const usedQuestions=new Set(others.flatMap(e=>e.quiz?.questionIds??[]));
 const usedKeywords=new Set(others.map(e=>e.keyword?.toLowerCase()));
 const sources:GraphSource[]=[];
 for(const source of graphSources(graph)){
  if(source.keyword&&!usedKeywords.has(source.keyword.toLowerCase()))sources.push(source);
  if(source.quiz){
   const questionIds=source.quiz.questionIds.filter(id=>!usedQuestions.has(id));
   if(questionIds.length)sources.push({...source,quiz:{...source.quiz,questionIds}});
  }
 }
 return sources;
}

// Limit only the drawing. Search and the list of direct links use the entire graph.
export function graphNeighborhood(graph:KnowledgeGraph,center:string,limit=28):KnowledgeGraph{
 if(graph.nodes.length<=limit)return graph;
 const adjacent=new Map(graph.nodes.map(n=>[n.id,[] as string[]]));
 for(const {source,target} of graph.edges){
  adjacent.get(source)!.push(target);
  adjacent.get(target)!.push(source);
 }
 // Leave space for second-level links at a busy root, otherwise every
 // visible node in a large library would be a file and no topics would show.
 const first=adjacent.get(center)!;
 const busyRoot=!graph.nodes[0].entityId&&center===graph.nodes[0].id&&first.length+1>=limit;
 const visible=new Set([center,...first.slice(0,busyRoot?Math.floor(limit/2):limit-1)]);
 for(const id of visible){
  if(id===center)continue;
  for(const neighbor of adjacent.get(id)!){
   if(visible.size>=limit)break;
   visible.add(neighbor);
  }
  if(visible.size>=limit)break;
 }
 for(const id of first){
  if(visible.size>=limit)break;
  visible.add(id);
 }
 // A path view can have multiple components, including unconnected new topics.
 for(const node of graph.nodes){
  if(visible.size>=limit)break;
  visible.add(node.id);
 }
 const nodes=graph.nodes.filter(n=>visible.has(n.id));
 nodes.sort((a,b)=>Number(b.id===center)-Number(a.id===center));
 return {nodes,edges:graph.edges.filter(e=>visible.has(e.source)&&visible.has(e.target))};
}

export function addQuestionPoints(graph:KnowledgeGraph,courseId:number,materials:Map<string,string>,
 questions:{id:string;material?:string;point:string;enabled?:boolean}[]){
 const root=graph.nodes[0].id;
 const points=new Map<string,string[]>();
 for(const q of questions){
  if(q.enabled===false||!q.point.trim())continue;
  const pointId=JSON.stringify([courseId,'知识点',q.material||'',q.point]);
  let questionIds=points.get(pointId);
  if(!questionIds){
   questionIds=[];
   points.set(pointId,questionIds);
   graph.nodes.push({id:pointId,kind:'知识点',label:q.point,questionIds});
   graph.edges.push({source:materials.get(q.material||'')??root,target:pointId,relation:'考查'});
  }
  questionIds.push(q.id);
 }
}
