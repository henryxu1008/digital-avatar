import {saveGraphSchema,type CourseGraph} from '../../shared/knowledge-api.ts';
import {parseModel,type KnowledgeModel} from '../../shared/knowledge-model.ts';
import {addQuestionPoints,type KnowledgeGraph} from '../knowledge-graph-data.ts';
import {projectKnowledgeModel} from '../knowledge-paths.ts';

export function remoteGraph(data:CourseGraph,name:string){
 const root='course:'+data.courseId;
 const graph:KnowledgeGraph={nodes:[{id:root,kind:'课程',label:name}],edges:[]};
 const materials=new Map<string,string>();
 for(const label of data.materials){
  const id='material:'+label;
  materials.set(label,id);
  graph.nodes.push({id,kind:'资料',label});
  graph.edges.push({source:root,target:id,relation:'包含'});
 }
 addQuestionPoints(graph,data.courseId,materials,data.questions);
 return projectKnowledgeModel(graph,data.model);
}

// Capture the versions from the editor's original snapshot, including newly
// imported topics. A later roster refresh must never silently rebind a draft.
export function graphBody(model:KnowledgeModel,source:CourseGraph){
 const bound=new Set(model.entities.flatMap(e=>e.quiz?.questionIds??[]));
 const questionVersions=source.questions.filter(q=>bound.has(q.id)).map(({id,version})=>({id,version}));
 return {expectedRevision:model.revision,entities:model.entities,relations:model.relations,questionVersions};
}

export function resumeGraph(fields:Record<string,string>,source:CourseGraph){
 try{
  const draft=saveGraphSchema.parse(JSON.parse(fields.graph));
  const model=parseModel({revision:draft.expectedRevision,entities:draft.entities,relations:draft.relations});
  const changed=model.revision!==source.model.revision;
  const old=new Map(draft.questionVersions?.map(q=>[q.id,q.version]));
  const current=graphBody(model,source).questionVersions;
  const retired=current.length!==old.size||current.some(q=>q.version!==old.get(q.id));
  return {model,stale:changed||retired};
 }catch{return undefined}
}
