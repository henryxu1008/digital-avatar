import assert from 'node:assert/strict';
import test from 'node:test';
import {activeUser,seedStore} from '../src/identity.ts';
import {courseKnowledgeGraph} from '../src/course-knowledge-graph.ts';
import {knowledgeBaseGraph} from '../src/knowledge-graph.ts';
import {availableSources} from '../src/knowledge-graph-data.ts';
import {saveKnowledgeModel,readKnowledgeModel} from '../src/knowledge-model.ts';
import {entityNodeId,learningPaths,modelGraph,projectKnowledgeModel,studyOrder} from '../src/knowledge-paths.ts';
import {addKnowledgeEntry,knowledgeFor,saveKnowledge,setKnowledgeEntryEnabled} from '../src/personal-knowledge.ts';

const entity=(id,name=id)=>({id,name,description:''});
const edge=(source,target,relation)=>({id:source+'-'+target,source,target,relation});
const byEntity=(graph,id)=>graph.nodes.find(n=>n.entityId===id);
function verifyGraph(graph){
 const ids=new Set(graph.nodes.map(n=>n.id));
 assert.equal(ids.size,graph.nodes.length);
 const links=new Set();
 for(const e of graph.edges){
  assert.ok(ids.has(e.source)&&ids.has(e.target),JSON.stringify(e));
  links.add(JSON.stringify([e.source,e.target,e.relation]));
 }
 assert.equal(links.size,graph.edges.length);
 return graph;
}
function sources(graph,node,relation){
 const ids=graph.edges.filter(e=>e.target===node.id&&e.relation===relation).map(e=>e.source);
 return graph.nodes.filter(n=>ids.includes(n.id));
}
function courseFixture(){
 const store=seedStore(),user=activeUser(store,'T001'),student=activeUser(store,'S001');
 const scope={scope:'course',courseId:1,user};
 const graph=(s,viewer=student)=>verifyGraph(courseKnowledgeGraph(s,viewer,1));
 const source=graph(store).nodes.find(n=>n.questionIds?.length);
 const quiz={point:source.label,questionIds:source.questionIds};
 const model={
  revision:0,entities:[{...entity('foundation',source.label),quiz},entity('advanced','专题应用')],
  relations:[edge('foundation','advanced','先修')]
 };
 return {store:saveKnowledgeModel(store,scope,model),scope,source,graph};
}

test('explicit quiz imports replace the derived node and keep their file, quiz and path IDs after renaming',()=>{
 const {store,scope,source,graph}=courseFixture();
 const before=graph(store),managed=byEntity(before,'foundation');
 assert.equal(managed.label,source.label);
 assert.equal(managed.id,entityNodeId('foundation'));
 assert.ok(!before.nodes.some(n=>n.id===source.id));
 const model=readKnowledgeModel(store,scope);
 model.entities[0].name='智能系统基础';
 const renamed=saveKnowledgeModel(store,scope,model);
 const after=graph(renamed),point=byEntity(after,'foundation');
 assert.equal(point.id,managed.id);
 assert.equal(point.label,'智能系统基础');
 assert.deepEqual(point.questionIds,source.questionIds);
 assert.deepEqual(after.edges,before.edges);
 const questions=after.nodes.flatMap(n=>n.questionIds||[]);
 assert.equal(questions.filter(q=>q===source.questionIds[0]).length,1);
 const [file]=sources(after,point,'考查');
 assert.equal(file.sourceId,store.quizQuestions.find(q=>q.id===source.questionIds[0]).material);
 const paths=verifyGraph(learningPaths(after));
 assert.deepEqual(paths.nodes.map(n=>n.entityId).sort(),['advanced','foundation']);
 assert.deepEqual(studyOrder(paths).map(n=>n.id),[point.id,byEntity(after,'advanced').id]);
 assert.deepEqual(after,graph(renamed,scope.user));
});

test('a teacher can move a released quiz source to another point in a single draft',()=>{
 const {store,scope,source,graph}=courseFixture();
 const model=readKnowledgeModel(store,scope);
 model.entities[0].name='重新命名的知识点';
 const saved=saveKnowledgeModel(store,scope,model),projected=graph(saved,scope.user);
 const draft=readKnowledgeModel(saved,scope),[first,second]=draft.entities;
 const candidates=()=>availableSources(projected,draft.entities,second.id)
  .filter(s=>s.quiz?.questionIds.includes(source.questionIds[0]));
 assert.deepEqual(candidates(),[]);
 delete first.quiz;
 const [released]=candidates();
 assert.deepEqual(released.quiz,{point:source.label,questionIds:source.questionIds});
 assert.equal(released.parent,sources(projected,byEntity(projected,first.id),'考查')[0].label);
 second.quiz=released.quiz;
 assert.ok(!availableSources(projected,draft.entities).some(s=>s.quiz?.questionIds.includes(source.questionIds[0])));
 const moved=graph(saveKnowledgeModel(saved,scope,draft));
 assert.equal(byEntity(moved,first.id).questionIds,undefined);
 assert.deepEqual(byEntity(moved,second.id).questionIds,source.questionIds);
});

test('unbound questions remain visible, and retired or reassigned questions leave the imported point',()=>{
 const {store,scope,source,graph}=courseFixture();
 const id=source.questionIds[0],q=store.quizQuestions.find(q=>q.id===id);
 const extra={...q,id:'second',question:'另一个同知识点的问题'};
 const split=graph({...store,quizQuestions:[...store.quizQuestions,extra]});
 const managed=byEntity(split,'foundation'),auto=split.nodes.find(n=>n.id===source.id);
 assert.deepEqual(managed.questionIds,[id]);
 assert.deepEqual(auto.questionIds,['second']);
 assert.deepEqual(availableSources(split,readKnowledgeModel(store,scope).entities)
  .find(s=>s.quiz?.questionIds.includes('second')).quiz.questionIds,['second']);
 assert.deepEqual(sources(split,auto,'考查'),sources(split,managed,'考查'));
 for(const update of [{enabled:false},{point:'重新归类的知识点'}]){
  const changed={...store,quizQuestions:store.quizQuestions.map(item=>item.id===id?{...item,...update}:item)};
  const projected=graph(changed);
  assert.deepEqual(projected,graph(changed,scope.user));
  const imported=byEntity(projected,'foundation');
  assert.equal(imported.id,managed.id);
  assert.equal(imported.questionIds,undefined);
  assert.deepEqual(sources(projected,imported,'考查'),[]);
  assert.deepEqual(sources(projected,imported,'包含'),[projected.nodes[0]]);
  const bound=projected.nodes.filter(n=>n.questionIds?.includes(id));
  assert.deepEqual(bound.map(n=>n.label),update.point?[update.point]:[]);
  assert.deepEqual(availableSources(projected,[]).filter(s=>s.quiz?.questionIds.includes(id)).map(s=>s.label),
   update.point?[update.point]:[]);
  assert.deepEqual(learningPaths(projected).edges,learningPaths(split).edges);
 }
});

test('a managed keyword retains all matching documents, then loses only revoked mentions',()=>{
 let store=seedStore();
 const user=activeUser(store,'S001');
 store=saveKnowledge(store,user,{name:'光学笔记',intro:''});
 const baseId=knowledgeFor(store,user)[0].id,scope={scope:'personal',user,baseId};
 const graph=()=>verifyGraph(knowledgeBaseGraph(store,scope));
 for(const [title,content] of [['Prisms','Spectroscopy spectroscopy'],['Mirrors','SPECTROSCOPY']]){
  store=addKnowledgeEntry(store,user,baseId,{sourceType:'手工文本',title,content});
 }
 const raw=graph(),keyword=raw.nodes.find(n=>n.kind==='关键词'&&n.label.toLowerCase()==='spectroscopy');
 const documents=sources(raw,keyword,'提及');
 assert.equal(documents.length,2);
 const model={
  revision:0,entities:[{...entity('optics','光谱分析'),keyword:'spectroscopy'},entity('lab','实验方法')],
  relations:[edge('optics','lab','依赖')]
 };
 const before=structuredClone({raw,model});
 const projected=verifyGraph(projectKnowledgeModel(raw,model));
 assert.deepEqual({raw,model},before);
 assert.ok(!projected.nodes.some(n=>n.id===keyword.id));
 assert.deepEqual(sources(projected,byEntity(projected,'optics'),'提及'),documents);
 const free=(view,entities)=>availableSources(view,entities,'lab').some(s=>s.keyword?.toLowerCase()==='spectroscopy');
 const released=[entity('optics','光谱分析'),model.entities[1]];
 assert.equal(free(projected,model.entities),false);
 assert.equal(free(projected,released),true);
 store=saveKnowledgeModel(store,scope,model);
 assert.deepEqual(graph(),projected);
 for(const doc of documents){
  store=setKnowledgeEntryEnabled(store,user,baseId,doc.sourceId,false);
  const current=graph(),point=byEntity(current,'optics');
  assert.equal(point.id,byEntity(projected,'optics').id);
  assert.ok(!current.nodes.some(n=>n.sourceId===doc.sourceId));
  const remaining=documents.slice(documents.indexOf(doc)+1);
  assert.equal(free(current,released),remaining.length>0);
  assert.deepEqual(sources(current,point,'提及'),remaining);
  if(!remaining.length)assert.deepEqual(sources(current,point,'包含'),[current.nodes[0]]);
  assert.deepEqual(learningPaths(current),learningPaths(projected));
 }
 assert.deepEqual(knowledgeBaseGraph(store,{...scope,user:activeUser(store,'T001')}),{nodes:[],edges:[]});
});

test('an explicit keyword still resolves its exact source after dropping out of the suggested terms',()=>{
 let store=seedStore();
 const user=activeUser(store,'T001');
 store=saveKnowledge(store,user,{name:'化学实验',intro:''});
 const baseId=knowledgeFor(store,user)[0].id,scope={scope:'personal',user,baseId};
 const content='Electromagnetism Thermodynamics Chromatography Spectroscopy';
 for(const title of ['Ion','Ionization','Electron']){
  store=addKnowledgeEntry(store,user,baseId,{sourceType:'手工文本',title,content});
 }
 const raw=knowledgeBaseGraph(store,scope);
 assert.ok(!raw.nodes.some(n=>n.kind==='关键词'&&n.label.toLowerCase()==='ion'));
 store=saveKnowledgeModel(store,scope,{revision:0,entities:[{...entity('ions','离子'),keyword:'ion'}],relations:[]});
 const projected=verifyGraph(knowledgeBaseGraph(store,scope));
 assert.deepEqual(sources(projected,byEntity(projected,'ions'),'提及').map(n=>n.label),['Ion']);
});

test('study order follows both types through branches and joins without adding siblings or successors',()=>{
 const model={
  revision:7,
  entities:['goal','left','right','start','side','after','isolated'].map(id=>entity(id)),
  relations:[
   edge('start','left','先修'),edge('start','right','依赖'),
   edge('left','goal','依赖'),edge('right','goal','先修'),
   edge('left','side','先修'),edge('goal','after','依赖')
  ]
 };
 const paths=verifyGraph(modelGraph(model));
 const order=target=>studyOrder(paths,target&&entityNodeId(target)).map(n=>n.entityId);
 const all=order();
 assert.equal(new Set(all).size,model.entities.length);
 for(const {source,target} of model.relations)assert.ok(all.indexOf(source)<all.indexOf(target));
 const goal=order('goal');
 assert.equal(goal.length,4);
 assert.equal(goal[0],'start');
 assert.deepEqual(goal.slice(1,3).sort(),['left','right']);
 assert.equal(goal[3],'goal');
 assert.deepEqual(order('side'),['start','left','side']);
 assert.deepEqual(order('isolated'),['isolated']);
 assert.deepEqual(order('start'),['start']);
 assert.deepEqual(studyOrder({nodes:[],edges:[]}),[]);
});
