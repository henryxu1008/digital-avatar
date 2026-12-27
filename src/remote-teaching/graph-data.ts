import {saveGraphSchema,type CourseGraph} from '../../shared/knowledge-api.ts';
import {parseModel,type KnowledgeModel} from '../../shared/knowledge-model.ts';
import {libraryTransferSchema,type LibraryScope} from '../../shared/library-api.ts';
import {addQuestionPoints,type KnowledgeGraph} from '../knowledge-graph-data.ts';
import {projectKnowledgeModel} from '../knowledge-paths.ts';

export function parseLibraryTransfer(text:string,scope:LibraryScope):KnowledgeModel{
 const invalid='图谱文件无效，请核对知识点、先修和依赖关系。';
 let raw:unknown;
 try{raw=JSON.parse(text)}catch{throw Error(invalid)}
 const transfer=libraryTransferSchema.safeParse(raw);
 if(!transfer.success){
  const limit=transfer.error.issues.find(issue=>issue.code==='too_big'&&issue.origin==='array');
  throw Error(limit?.message??invalid);
 }
 if(transfer.data.scope!==scope)throw Error('请选择与当前知识库类型一致的图谱文件。');
 const {entities,relations}=transfer.data;
 return parseModel({revision:0,entities,relations});
}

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
  // A missing or duplicate version must not become an editable draft just
  // because its question is also absent from the current bank.
  const bindings=model.entities.flatMap(e=>e.quiz?.questionIds??[]);
  if(old.size!==(draft.questionVersions?.length??0)||old.size!==bindings.length||bindings.some(id=>!old.has(id)))return;
  const current=graphBody(model,source).questionVersions;
  const retired=current.length!==old.size||current.some(q=>q.version!==old.get(q.id));
  return {model,stale:changed||retired};
 }catch{return undefined}
}
