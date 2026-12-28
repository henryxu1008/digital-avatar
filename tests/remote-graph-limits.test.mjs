import assert from 'node:assert/strict';
import test from 'node:test';
import {saveGraphSchema} from '../shared/knowledge-api.ts';
import {validateKnowledgeModel,validateRemoteGraph} from '../shared/knowledge-model.ts';
import {saveLibrarySchema} from '../shared/library-api.ts';
import {graphFile} from '../src/library-transfer.ts';
import {graphBody,parseLibraryTransfer,resumeGraph} from '../src/remote-teaching/graph-data.ts';

const entities=n=>Array.from({length:n},(_,i)=>({id:'p'+i,name:'知识点'+i,description:''}));
// Two disjoint layers keep all 5,001 pairs unique and acyclic.
const relations=n=>Array.from({length:n},(_,i)=>({
 id:'r'+i,source:'p'+(i%100),target:'p'+(100+Math.floor(i/100)),relation:'先修'
}));
const library={scope:'personal',name:'示例',intro:'',enabled:true,visibility:'internal',entries:[]};
const body=({entities,relations})=>({expectedRevision:0,entities,relations});
const resume=(draft,questions=[])=>resumeGraph({graph:JSON.stringify(draft)},{model:{revision:0},questions});

for(const [label,model,extra,message] of [
 ['entity',{revision:0,entities:entities(1000),relations:[]},{entities:entities(1001)},/1000 个知识点/],
 ['relation',{revision:0,entities:entities(151),relations:relations(5000)},{relations:relations(5001)},/5000 条关系/],
])test('remote '+label+' limits match across editing, course drafts and library migration',()=>{
 assert.doesNotThrow(()=>validateRemoteGraph(model));
 assert.deepEqual(parseLibraryTransfer(graphFile('personal',model),'personal'),model);
 assert.ok(saveLibrarySchema.safeParse({...library,...body(model)}).success);
 assert.equal(resume(body(model)).stale,false);
 const larger={...model,...extra};
 assert.doesNotThrow(()=>validateKnowledgeModel(larger));
 assert.throws(()=>validateRemoteGraph(larger),message);
 assert.throws(()=>parseLibraryTransfer(graphFile('personal',larger),'personal'),message);
 assert.throws(()=>saveLibrarySchema.parse({...library,...body(larger)}),message);
 assert.throws(()=>saveGraphSchema.parse(body(larger)),message);
 assert.equal(resume(body(larger)),undefined);
});

test('the course limit counts all quiz bindings together, without limiting unbound bank questions',()=>{
 const questions=Array.from({length:5001},(_,i)=>({id:'q'+i,version:1,point:'考点'}));
 const ids=questions.map(q=>q.id);
 const model={revision:0,entities:entities(2),relations:[]};
 model.entities[0].quiz={point:'考点',questionIds:ids.slice(0,2500)};
 model.entities[1].quiz={point:'考点',questionIds:ids.slice(2500,5000)};
 assert.doesNotThrow(()=>validateRemoteGraph(model));
 const valid=graphBody(model,{questions});
 assert.equal(valid.questionVersions.length,5000);
 assert.equal(resume(valid,questions).stale,false);
 model.entities[1].quiz.questionIds.push(ids[5000]);
 assert.throws(()=>validateRemoteGraph(model),/5000 道自测题/);
 // Count the edges even if a broken draft omits the version list entirely.
 assert.throws(()=>saveGraphSchema.parse(body(model)),/5000 道自测题/);
 assert.equal(resume(body(model),questions),undefined);
});

test('a missing or repeated question version cannot turn into a resumable draft when the bank changes',()=>{
 const draft=body({entities:entities(1),relations:[]});
 draft.entities[0].quiz={point:'考点',questionIds:['q1']};
 const question={id:'q1',version:1};
 assert.equal(resume(draft),undefined);
 assert.equal(resume({...draft,questionVersions:[question,question]},[question]),undefined);
 assert.equal(resume({...draft,questionVersions:[question]}).stale,true);
});

test('library imports distinguish a malformed file, wrong scope and invalid endpoints',()=>{
 const file=graphFile('official',{entities:entities(1),relations:relations(1)});
 assert.throws(()=>parseLibraryTransfer('{','personal'),/图谱文件无效/);
 assert.throws(()=>parseLibraryTransfer(file,'personal'),/知识库类型一致/);
 assert.throws(()=>parseLibraryTransfer(file,'official'),/关系两端/);
});
