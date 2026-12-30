import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogueDigest,catalogueSources,validatePublication} from '../shared/graph-review.ts';
import {courseGraphSchema,graphPath} from '../shared/knowledge-api.ts';
import {textId} from '../shared/text-id.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

const first='第一章.pdf',second='配套练习.pptx';
const entities=[{id:'accuracy',name:'评估指标',description:'评估指标需要与任务匹配。'}];
const revision=(courseId,version=0,focus='第一章 模型评估')=>{
 const catalogue=[[first,'模型评估',focus],[first,'指标','比较两种方法的准确率。'],[second,'实验','测量准确率。']]
  .map(([material,section,focus])=>({material,section,focus,digest:textId(JSON.stringify([focus]))}));
 const origins=[first,second].map((material,i)=>({
  material,format:i?'pptx':'pdf',parser:'course-files-v1',bytes:i+125,
  fileDigest:textId('教师文件 '+material+(i?'':focus)),catalogueDigest:catalogueDigest(catalogue,material)
 }));
 const review={courseId,revision:version,declined:[],points:[{id:'accuracy',aliases:[],counterexample:'',conditions:'',
  sources:[...catalogueSources(catalogue).values()]}]};
 return {catalogue,origins,review};
};

test('file declarations bind to exactly one complete, ordered catalogue and an accepted parser',()=>{
 const data=revision(1),[a,b]=data.origins;
 const validate=d=>validatePublication(d,1,[first,second],{revision:0,entities,relations:[]});
 validate(data);
 validate({...data,origins:undefined});
 const replacement=revision(1,0,'更新章节');
 assert.notEqual(a.catalogueDigest,replacement.origins[0].catalogueDigest);
 assert.equal(b.catalogueDigest,replacement.origins[1].catalogueDigest);
 assert.notEqual(catalogueDigest([...data.catalogue].reverse(),first),a.catalogueDigest);
 for(const fields of [
  {bytes:0},{bytes:25*1024*1024+1},{parser:'unverified'},{format:'xlsx'},{fileDigest:'bad'},
  {material:'伪造教材.pdf'},{catalogueDigest:b.catalogueDigest},{verified:true}
 ])assert.throws(()=>validate({...data,origins:[{...a,...fields}]}));
 assert.throws(()=>validate({...data,origins:[a,a]}));
 assert.throws(()=>validate({...replacement,origins:data.origins}));
});

test('only teachers see file declarations and live text matches, including across edits and revocation',async t=>{
 const {request,courseId,pool,restart}=await teachingTestServer(t,{browser:false});
 const base=graphPath(courseId),roster=teachingSnapshot(2),course=roster.courses[0];
 course.materials.push(second);
 await replaceRoster(pool,roster);
 async function call(user,body,status=200,path=base){
  const res=await request(user,path,{body});
  assert.equal(res.status,status,JSON.stringify(res.data).slice(0,180));
  return res.data;
 }
 const read=async(user='T001',path=base)=>courseGraphSchema.parse(await call(user,undefined,200,path));
 const propose=async(data,status=200)=>{
  const {materialsDigest}=await read();
  return call('T001',{expectedRevision:data.review.revision,entities,relations:[],questionVersions:[],
   studio:{action:'propose',note:'教师核对说明',materialsDigest,data}},status);
 };
 const approve=(id,expectedRevision,status=200)=>call('T002',{expectedRevision,entities:[],relations:[],questionVersions:[],
  studio:{action:'approve',id,note:'复核意见'}},status);
 const data=revision(courseId);
 const [a,b]=data.origins;
 await propose({...data,origins:[{...a,catalogueDigest:b.catalogueDigest}]},400);
 await propose({...data,origins:[a,a]},400);
 await propose(data);
 const {pending}=await read('T002');
 const evidence={material:first,resourceId:'r1',version:1,matched:1,total:2};
 assert.deepEqual(pending.materialEvidence,[evidence]);
 assert.deepEqual(pending.data.origins,[a,b]);
 assert.doesNotMatch(JSON.stringify(pending),/比较训练误差与验证误差/);
 assert.equal((await read('S001')).pending,undefined);
 await approve(pending.id,0);
 await restart();
 const teacher=await read(),student=await read('S001');
 assert.deepEqual(teacher.studio.origins,[a,b]);
 assert.deepEqual(teacher.materialEvidence,[evidence]);
 assert.deepEqual(student.studio.catalogue,data.catalogue);
 assert.equal(student.studio.origins,undefined);
 assert.equal(student.materialEvidence,undefined);
 assert.doesNotMatch(JSON.stringify(student),/fileDigest|catalogueDigest|course-files-v1|教师核对说明|复核意见/);
 assert.ok(!JSON.stringify(student).includes(a.fileDigest));
 const changed=revision(courseId,1,'校方简介没有提及的章节。');
 // Existing file identity cannot be omitted, nor can it be reused for
 // a different set of excerpts under the same parser.
 await propose({...changed,origins:undefined},409);
 await propose({...changed,origins:[{...changed.origins[0],fileDigest:a.fileDigest}]},409);
 const next=changed.origins[0];
 await propose({...changed,origins:[next]});
 const mixed=await read('T002');
 assert.deepEqual(mixed.materialEvidence,[evidence]);
 assert.deepEqual(mixed.pending.materialEvidence,[{...evidence,matched:0}]);
 assert.deepEqual(mixed.pending.data.origins,[next,b]);
 await approve(mixed.pending.id,1);
 await call('T001',{expectedRevision:2,entities,relations:[],questionVersions:[]});
 assert.deepEqual((await read()).studio.origins,[next,b]);
 await call('T002',{expectedRevision:3,revision:1},200,base+'/restore');
 const restored=await read();
 assert.deepEqual(restored.studio.origins,[a,b]);
 assert.deepEqual(restored.materialEvidence,[evidence]);
 await propose(restored.studio);
 const stale=(await read()).pending.id;
 course.resources[0].version++;
 course.resources[0].content='同名但不同版本';
 roster.revision++;
 await replaceRoster(pool,roster);
 await approve(stale,4,409);
 for(const graph of [await read(),await read('T002',base+'/versions/1'),await read('T001',base+'/versions/2')]){
  assert.deepEqual(graph.studio.origins,[b]);
  assert.equal(graph.studio.review.points[0].sources.length,1);
  assert.equal(graph.materialEvidence,undefined);
  assert.equal(graph.pending,undefined);
  assert.ok(!JSON.stringify(graph).includes(a.fileDigest));
 }
 const remaining=await read('S001');
 assert.equal(remaining.studio.origins,undefined);
 assert.deepEqual(remaining.studio.catalogue.map(c=>c.material),[second]);
});
