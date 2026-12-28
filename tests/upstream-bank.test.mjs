import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {replaceRoster} from '../server/teaching/roster.ts';
import {preflightQuestionBank} from '../server/teaching/question-bank-preflight.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';
import {convertUpstream} from '../server/teaching/upstream-bank.ts';
import {questionIdentity} from '../shared/question-identity.ts';

const question={courseId:7,courseGroupId:'g',id:'q7',version:1,enabled:true,point:'旧题',
 question:'请选出偶数',options:['二','三'],correct:0,explanation:'仅教师可见'};
const upstream=(questions=[question])=>({courseId:7,quizQuestions:questions,quizAttempts:[],works:[],historyComplete:true});
const status=code=>e=>e.status===code;
const blocked=report=>report.issues.filter(i=>i.level==='blocked');

test('old published single-work text keeps the original and the structured identity even after deletion or renumbering',()=>{
 const data=teachingSnapshot(2),course=data.courses[0];
 course.upstream=upstream([]);
 const historical={courseId:7,status:'已发布',question:'选择颜色\nA. 红\nB. 蓝',
  sourceQuestion:{id:'retired',version:2},studentId:'private-learner',answer:'private-response'};
 course.upstream.works=[historical];
 const {issues,prior}=convertUpstream(data);
 assert.deepEqual(issues.filter(i=>i.level==='blocked'),[]);
 const identities=prior.map(e=>questionIdentity(e.face));
 assert.ok(identities.includes(questionIdentity(historical)));
 assert.ok(identities.includes(questionIdentity({question:'选择颜色',options:['蓝','红']})));
 assert.doesNotMatch(JSON.stringify(prior),/private-/);
 historical.question='有疑问的旧题\nA. 红\nC. 蓝';
 assert.ok(convertUpstream(data).issues.some(i=>i.level==='blocked'));
});

test('preflight and full import agree on opposite uses within a single new snapshot in either order',async t=>{
 const {pool}=await teachingTestServer(t,{browser:false});
 const data=teachingSnapshot(2);
 const {courseId,courseGroupId,...schoolQuestion}=question;
 data.courses[0].questions.push({...schoolQuestion,id:'x'});
 data.courses[1].questions.push({...data.courses[0].questions.at(-1),id:'y',practice:true,options:['三','二'],correct:1});
 for(const courses of [data.courses,[...data.courses].reverse()]){
  const snapshot={...data,courses};
  const report=await preflightQuestionBank(pool,data.iss,snapshot);
  assert.ok(blocked(report).some(i=>i.reason.includes('用途交叉')));
  await assert.rejects(replaceRoster(pool,snapshot),status(409));
 }
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM teaching.questions WHERE id IN ('x','y')")).rows[0].n,0);
});

test('upstream blank usage defaults stay separate from school legacy, explicit flags and prior exposures survive imports',async t=>{
 const {pool,courseId,request}=await teachingTestServer(t,{browser:false});
 const data=teachingSnapshot(2),c=data.courses[0];
 const privateQuestion={...question,id:'private',question:'仅作业',selfTestEnabled:false};
 c.upstream=upstream([question,privateQuestion,{...question,id:'off',enabled:false,question:'已关闭'}]);
 const snapshot=structuredClone(data);
 const report=await preflightQuestionBank(pool,data.iss,data);
 assert.deepEqual(blocked(report),[]);
 assert.ok(report.issues.some(i=>i.id===question.id&&i.reason.includes('双用途')));
 const mapped=await replaceRoster(pool,data);
 assert.deepEqual(await replaceRoster(pool,data),mapped);
 assert.deepEqual(data,snapshot);
 const uses=await pool.query('SELECT id,practice,assignment_enabled FROM teaching.questions WHERE course_id=$1 ORDER BY id',[courseId]);
 assert.deepEqual(uses.rows.map(q=>[q.id,q.practice,q.assignment_enabled]),[
  ['off',true,true],['p1',true,false],['private',false,true],['q1',false,true],['q7',true,true]]);
 const issue=async (id,allowPublished=false)=>request('T001','/assignment-batches',{
  key:randomUUID(),headers:{'x-teaching-format':'2'},body:{title:id,targets:[{courseId,bankVersion:2,rosterVersion:1}],
   questions:[{question:'',max:100,sourceQuestion:{id,version:1}}],paperVersion:2,allowPublished}});
 assert.equal((await issue('q7')).status,409);
 assert.equal((await issue('q7',true)).status,200);
 assert.equal((await issue('private')).status,200);
 data.revision++;
 c.upstream.quizAttempts=[{...privateQuestion,questionId:'private',studentId:'private-learner',submittedAnswer:'private-response'}];
 const conflict=await preflightQuestionBank(pool,data.iss,data);
 assert.ok(blocked(conflict).some(i=>i.reason.includes('保密试卷')));
 await assert.rejects(replaceRoster(pool,data),status(409));
 assert.equal((await pool.query('SELECT revision FROM teaching.schools WHERE iss=$1',[data.iss])).rows[0].revision,2);
});

test('attempts, released answers, disabled and uncertain sources keep redacted evidence even after moving or reissuing',async t=>{
 const {pool,courseId}=await teachingTestServer(t,{browser:false});
 const data=teachingSnapshot(2),c=data.courses[0];
 c.upstream=upstream([{...question,enabled:false}]);
 c.upstream.quizAttempts=[{courseId:7,questionId:'gone',version:1,question:'历史题',options:['a','b'],
  studentId:'private-learner',submittedAnswer:'private-response',correct:1,explanation:'private-key'}];
 c.upstream.works=[{courseId:7,status:'已发布',items:[
  {question:'已发布题',releaseAnswer:true,referenceAnswer:'private-key',answer:'private-response'},
  {question:'未公开题',releaseAnswer:false,referenceAnswer:'private-key'}]}];
 const preview=await preflightQuestionBank(pool,data.iss,data);
 assert.ok(preview.issues.some(i=>i.level==='review'&&i.id==='gone'));
 assert.doesNotMatch(JSON.stringify(preview),/private-|历史题|已发布题/);
 await replaceRoster(pool,data);
 const replay=structuredClone(data);
 replay.courses[0].upstream.quizAttempts.push({...c.upstream.quizAttempts[0],studentId:'second'});
 replay.courses[0].upstream.works[0].items.reverse();
 await replaceRoster(pool,replay);
 replay.courses[0].upstream.quizAttempts[0].question='更改后的历史题';
 await assert.rejects(replaceRoster(pool,replay),status(409));
 const evidence=async()=>(await pool.query("SELECT face,source_id,groups FROM teaching.question_disclosures WHERE course_id=$1 AND reason='legacy'",[courseId])).rows;
 const rows=await evidence();
 assert.deepEqual(rows.map(r=>r.face.question).sort(),['历史题','已发布题','请选出偶数'].sort());
 assert.doesNotMatch(JSON.stringify(rows),/private-|correct|explanation|referenceAnswer|submittedAnswer/);
 data.revision++;
 c.groupId='move';
 await replaceRoster(pool,data);
 assert.equal((await evidence()).length,3);
 assert.ok((await evidence()).every(r=>r.groups.includes('move')&&r.groups.includes(data.courses[1].groupId)));
 data.revision++;
 delete c.upstream;
 data.courses[1].questions.push({id:'copy',version:1,question:'历史题',options:['b','a'],enabled:true,point:'旧题',correct:0,explanation:''});
 assert.ok(blocked(await preflightQuestionBank(pool,data.iss,data)).some(i=>i.id==='copy'));
 await assert.rejects(replaceRoster(pool,data),status(409));
 data.courses[1].questions.pop();
 c.upstream={courseId:7,quizQuestions:[{...question,selfTestEnabled:false,id:'unknown',question:'来源不明'}]};
 const report=await preflightQuestionBank(pool,data.iss,data);
 assert.ok(report.issues.some(i=>i.level==='review'&&i.id==='unknown'));
 await replaceRoster(pool,data);
 assert.ok((await evidence()).some(r=>r.source_id==='unknown'));
});

test('wrong course, malformed public evidence, incomplete declarations and ambiguous calculation keys fail closed',async t=>{
 const {pool}=await teachingTestServer(t,{browser:false});
 for(const bad of [
  {...upstream(),courseId:8},{...upstream(),works:undefined},
  {...upstream(),quizAttempts:[{courseId:7,question:'missing source'}]},
  {...upstream(),works:[{courseId:8,status:'已发布',question:'other'}]},
  upstream([{...question,type:'计算题',answer:'2 米\n评分要点',options:[],selfTestEnabled:true}])
 ]){
  const data=teachingSnapshot(2);
  data.courses[0].upstream=bad;
  const report=await preflightQuestionBank(pool,data.iss,data);
  assert.ok(blocked(report).length);
  assert.doesNotMatch(JSON.stringify(report),/评分要点|仅教师可见|请选出偶数/);
  await assert.rejects(replaceRoster(pool,data),status(400));
 }
});

test('first history import during a move protects both the installed and incoming course group',async t=>{
 const {pool,courseId,otherCourseId,request}=await teachingTestServer(t,{browser:false});
 const data=teachingSnapshot(2),a=data.courses[0],b=data.courses[1];
 const body={title:'同题考核',targets:[{courseId:otherCourseId,bankVersion:1,rosterVersion:1}],
  paperVersion:2,questions:[{type:'简答题',question:'原组保密题',max:100}]};
 const response=await request('T001','/assignment-batches',{key:randomUUID(),headers:{'x-teaching-format':'2'},body});
 assert.equal(response.status,200);
 a.groupId='next-group';
 a.upstream=upstream([]);
 const row={courseId:7,questionId:'old-private',version:1,question:'原组保密题'};
 a.upstream.quizAttempts=[row];
 const before=await preflightQuestionBank(pool,data.iss,data);
 assert.ok(blocked(before).some(i=>i.id===row.questionId&&i.reason.includes('保密试卷')));
 await assert.rejects(replaceRoster(pool,data),status(409));
 row.question='曾在原组发布';
 assert.deepEqual(blocked(await preflightQuestionBank(pool,data.iss,data)),[]);
 await replaceRoster(pool,data);
 const {rows:[evidence]}=await pool.query(
  'SELECT groups FROM teaching.question_disclosures WHERE course_id=$1 AND source_id=$2',[courseId,row.questionId]);
 assert.deepEqual(new Set(evidence.groups),new Set([a.groupId,b.groupId]));
});
