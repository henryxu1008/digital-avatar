import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogueDigest,catalogueSources,validatePublication} from '../shared/graph-review.ts';
import {courseGraphSchema,graphPath} from '../shared/knowledge-api.ts';
import {textId} from '../shared/text-id.ts';
import {anchor,edgeId} from '../src/studio-review-draft.ts';
import {publishedSample} from '../src/studio-publication.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {publishedId,publishedKind} from '../shared/published-id.ts';
import {authorizeCourse,inTransaction} from '../server/teaching/db.ts';
import {checkPublicationPlan} from '../server/teaching/studio-previous.ts';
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

test('withdrawing one book retires its reviewed edge even when both points survive on another book',async t=>{
 const {request,courseId,pool}=await teachingTestServer(t,{browser:false});
 const base=graphPath(courseId),roster=teachingSnapshot(2),course=roster.courses[0];
 course.materials.push(second);
 await replaceRoster(pool,roster);
 async function call(user,body,path=base,status=200){
  const res=await request(user,path,{body});
  assert.equal(res.status,status,JSON.stringify(res.data).slice(0,180));
  return res.data;
 }
 const data=revision(courseId),[point]=data.review.points;
 const [target]=point.sources.splice(1,1);
 data.review.points.push({...point,id:'compare',sources:[target]});
 const nodes=[...entities,{id:'compare',name:'指标对比',description:''},{id:'extra',name:'拓展',description:''}];
 const reviewed={source:'accuracy',target:'compare',relation:'先修',
  id:edgeId(anchor(courseId,point.id,point.sources[1]),anchor(courseId,'compare',target))};
 const manual={id:'manual',source:'compare',target:'extra',relation:'先修'};
 const draft={expectedRevision:0,entities:nodes,relations:[reviewed,manual]};
 const {materialsDigest}=await call('T001');
 const studio={action:'propose',note:'',materialsDigest,data};
 const reversed={...reviewed,source:reviewed.target,target:reviewed.source};
 await call('T001',{...draft,relations:[reversed,manual],studio},base,400);
 await call('T001',{...draft,studio});
 const {pending}=await call('T002');
 await call('T002',{expectedRevision:0,entities:[],relations:[],studio:{action:'approve',id:pending.id,note:''}});
 assert.deepEqual((await call('S001')).model.relations,draft.relations);
 // A normal edit may not turn a reviewed prerequisite into a manual one.
 await call('T002',{...draft,expectedRevision:1,relations:[{...reviewed,id:'relabelled'},manual]},base,409);
 course.materials.pop();
 roster.revision++;
 await replaceRoster(pool,roster);
 const student=await call('S001');
 assert.deepEqual(student.studio.review.points.map(p=>p.sources.length),[1,1]);
 const sample=publishedSample(student);
 assert.deepEqual(sample.courseIndex.reviewed.prerequisites,[]);
 // The database still contains the original edge until the next edit.
 // Admit the same visible edition as the reader, with distinct private IDs
 // for both lesson modes and a plain deck despite their shared billing format.
 const me={school:roster.iss,userId:'S001',role:'学生端'};
 const actor={iss:me.school,sub:me.userId,role:me.role,courseIds:[courseId]};
 const plan=kind=>publicationPlan(me,student,sample,kind,{modelId:1,revision:1});
 const admit=task=>inTransaction(pool,async client=>{
  const course=await authorizeCourse(client,actor,courseId);
  await checkPublicationPlan(client,actor,course,task,()=>assert.fail('unexpected patch'));
 });
 const lesson=plan('教学讲解'),layered=plan('分层讲解'),deck=plan('课件PPT');
 const {digest,part}=sample.coverage.course;
 for(const [kind,task] of [['教学讲解',lesson],['分层讲解',layered],['课件PPT',deck],['思维导图',plan('思维导图')]]){
  assert.equal(publishedKind(task.kind,task.document.teaching,task.document.layered),kind);
  assert.equal(task.id,publishedId(me.school,me.userId,me.role,courseId,1,digest,part,kind));
  await admit(task);
 }
 assert.equal(new Set([lesson.id,layered.id,deck.id]).size,3);
 assert.equal(layered.count,sample.sources.length+2);
 assert.equal(publishedKind('思维导图',1),undefined);
 assert.equal(publishedKind('课件PPT','1'),undefined);
 assert.equal(publishedKind('课件PPT',undefined,1),undefined);
 assert.equal(publishedKind('课件PPT',1,'1'),undefined);
 await assert.rejects(admit({...lesson,id:layered.id}),{status:409});
 await assert.rejects(admit({...layered,id:lesson.id}),{status:409});
 await assert.rejects(admit({...lesson,id:deck.id}),{status:409});
 await assert.rejects(admit({...deck,id:lesson.id}),{status:409});
 for(const view of [student,await call('T002'),await call('T001',undefined,base+'/versions/1')]){
  assert.deepEqual(view.model.relations,[manual]);
 }
 await call('T002',{...draft,expectedRevision:1},base,409);
 await call('T002',{...draft,expectedRevision:1,relations:[manual]});
 await call('T001',{expectedRevision:2,revision:1},base+'/restore');
 const restored=await call('S001');
 assert.equal(restored.model.revision,3);
 assert.deepEqual(restored.model.relations,[manual]);
 const {rows}=await pool.query('SELECT id FROM teaching.graph_relations WHERE course_id=$1 AND revision=3',[courseId]);
 assert.deepEqual(rows,[{id:manual.id}]);
});
