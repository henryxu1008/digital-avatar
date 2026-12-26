import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {receiptSchema} from '../shared/teaching-api.ts';
import {destination,matchesReceipt} from '../src/remote-teaching/client.ts';
import {graphBody,remoteGraph,resumeGraph} from '../src/remote-teaching/graph-data.ts';

const data={
 courseId:10,canEdit:true,materials:['讲义'],
 questions:[{id:'q1',version:2,point:'一阶导数',material:'讲义'},{id:'q2',version:1,point:'极限'}],
 model:{revision:4,entities:[
  {id:'a',name:'导数',description:'',quiz:{point:'一阶导数',questionIds:['q1']}},
  {id:'b',name:'单调性',description:''}
 ],relations:[{id:'ab',source:'a',target:'b',relation:'先修'}]}
};

test('a remote draft pins only bound questions and never rebases onto newer graph or quiz versions',()=>{
 const body=graphBody(data.model,data);
 assert.deepEqual(body.questionVersions,[{id:'q1',version:2}]);
 const fields={graph:JSON.stringify(body)};
 assert.deepEqual(resumeGraph(fields,data),{model:data.model,stale:false});
 for(const next of [
  {...data,model:{...data.model,revision:5}},
  {...data,questions:[{...data.questions[0],version:3}]},
  {...data,questions:[]}
 ])assert.deepEqual(resumeGraph(fields,next),{model:data.model,stale:true});
 assert.equal(resumeGraph({graph:'broken'},data),undefined);
 const graph=remoteGraph(data,'微积分');
 assert.deepEqual(graph.nodes.find(n=>n.label==='导数').questionIds,['q1']);
 assert.equal(graph.nodes.some(n=>n.label==='一阶导数'),false);
 assert.equal(graph.edges.filter(e=>e.relation==='先修').length,1);
});

for(const kind of ['graph','restoreGraph'])test(kind+' receipts require the exact teaching section, request, operation and next revision',()=>{
 const courseId=data.courseId,id=randomUUID();
 const command={kind,courseId,body:kind==='graph'?graphBody(data.model,data):{expectedRevision:4,revision:2}};
 const target={courseId,revision:5};
 const receipt={kind,requestId:id,committedAt:new Date().toISOString(),targets:[target]};
 assert.equal(destination(command),'/courses/10/knowledge-graph'+(kind==='graph'?'':'/restore'));
 const accepted=patch=>{
  const result=receiptSchema.safeParse({...receipt,...patch});
  return result.success&&matchesReceipt(result.data,{id,command},{courseId});
 };
 assert.ok(accepted({}));
 assert.equal(accepted({requestId:randomUUID()}),false);
 assert.equal(accepted({kind:kind==='graph'?'restoreGraph':'graph'}),false);
 for(const targets of [[target,target],[{...target,learningId:'p1'}],[{...target,courseId:11}],[{...target,revision:4}]]){
  assert.equal(accepted({targets}),false);
 }
});
