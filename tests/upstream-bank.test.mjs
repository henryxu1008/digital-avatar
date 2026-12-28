import {disclosureIndex as indexForScope} from '../server/teaching/disclosure.ts';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {getWork} from '../server/teaching/read.ts';
import {execute} from '../server/teaching/commands.ts';
import {digest} from '../server/teaching/digest.ts';
import {migrate} from '../server/teaching/db.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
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

const batch=(courseId,question,extra={})=>({kind:'batch',body:{paperVersion:2,title:'保密试卷',
 targets:[{courseId,bankVersion:1,rosterVersion:1}],questions:[{type:'简答题',question,max:100,...extra}]}});
const teacher=(iss,courseId)=>({iss,sub:'T001',role:'教师端',courseIds:[courseId]});

test('late evidence follows earlier moves of an empty section, never a different school or a later exercise',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const data=teachingSnapshot(),[a,b]=data.courses,original=a.groupId;
 a.questions=[];
 const ids=await replaceRoster(pool,data),courseId=ids.get(a.externalId),peer=ids.get(b.externalId);
 const other=structuredClone(data);
 other.iss='https://second.test';
 other.courses[0].groupId='unrelated';
 await replaceRoster(pool,other);
 const issue=(...args)=>execute(pool,teacher(data.iss,peer),randomUUID(),batch(peer,...args));
 await issue('调组前已经发布');
 for(const group of ['second','third']){
  a.groupId=group;
  data.revision++;
  await replaceRoster(pool,data);
 }
 data.revision++;
 a.upstream=upstream([]);
 const old={courseId:7,status:'已发布',question:'调组前已经发布',answer:'not-retained'};
 a.upstream.works=[old];
 const report=await preflightQuestionBank(pool,data.iss,data);
 assert.ok(blocked(report).some(i=>i.reason.includes('保密试卷')));
 assert.doesNotMatch(JSON.stringify(report),/not-retained|调组前已经发布/);
 await assert.rejects(replaceRoster(pool,data),status(409));
 const evidence=async()=>(await pool.query("SELECT groups,face FROM teaching.question_disclosures WHERE course_id=$1 AND reason='legacy'",[courseId])).rows;
 assert.deepEqual(await evidence(),[]);
 old.question='转组前的试题';
 a.questions=[{...b.questions[1],id:'later',question:'调组后才启用的自测'}];
 assert.deepEqual(blocked(await preflightQuestionBank(pool,data.iss,data)),[]);
 await replaceRoster(pool,data);
 await replaceRoster(pool,data);
 data.revision++;
 await replaceRoster(pool,data);
 const rows=await evidence();
 assert.equal(rows.length,1);
 assert.deepEqual(new Set(rows[0].groups),new Set([original,'second','third']));
 assert.deepEqual(rows[0].face,{question:old.question});
 await assert.rejects(issue(old.question),status(409));
 await issue(a.questions[0].question,{type:'单选题',options:a.questions[0].options});
 // A failure after the first course upsert rolls back the group change too.
 data.revision++;
 a.groupId='rolled-back';
 b.courseCode='invalid';
 await assert.rejects(replaceRoster(pool,data),status(409));
 const prior=await pool.query('SELECT group_id FROM teaching.prior_course_groups WHERE course_id=$1',[courseId]);
 assert.deepEqual(prior.rows.map(r=>r.group_id).sort(),[original,'second'].sort());
 b.courseCode=a.courseCode;
 a.groupId='fourth';
 a.upstream.works=[{...old,question:'稍后补录的旧题'}];
 await replaceRoster(pool,data);
 assert.ok((await evidence()).every(row=>!row.groups.includes('rolled-back')&&row.groups.includes('fourth')));
});

test('015 published scores and receipts survive a concurrent upgrade, 017 late evidence recovers the recorded group',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,15);
 const data=teachingSnapshot(),[a,b]=data.courses;
 const ids=await replaceRoster(pool,data),courseId=ids.get(a.externalId),peer=ids.get(b.externalId);
 const author=teacher(data.iss,courseId),student={...author,sub:'S001',role:'学生端'};
 const assignmentId=randomUUID(),shown=randomUUID(),hidden=randomUUID();
 const items=[{id:shown,type:'简答题',maxUnits:6000,question:'旧题甲',referenceAnswer:'可见答案'},
  {id:hidden,type:'简答题',maxUnits:4000,question:'旧题乙',referenceAnswer:'保留在教师端'}];
 const grades={[shown]:{awardedUnits:5825,comment:'核对',releaseAnswer:true},
  [hidden]:{awardedUnits:3000,comment:'补充',releaseAnswer:false}};
 await pool.query('INSERT INTO teaching.batches(id,iss,teacher_id) VALUES ($1,$2,$3)',[assignmentId,data.iss,author.sub]);
 await pool.query("INSERT INTO teaching.assignments(id,batch_id,course_id,title,items) VALUES ($1,$1,$2,'旧版任务',$3)",
  [assignmentId,courseId,JSON.stringify(items)]);
 const {rows:[{id:workId}]}=await pool.query(`INSERT INTO teaching.works
  (assignment_id,course_id,student_id,revision,status,submitted_at,answers,teacher_id,graded_at,grades,score_units,
   published_by,result_published_at) VALUES ($1,$2,'S001',4,'已发布',now(),$3,'T001',now(),$4,8825,'T001',now()) RETURNING id`,
  [assignmentId,courseId,{[shown]:'学生答案甲',[hidden]:'学生答案乙'},grades]);
 const key=randomUUID(),command={kind:'publish',workId,body:{expectedRevision:3}};
 const receipt={requestId:key,kind:'publish',targets:[{courseId,assignmentId,workId,revision:4}],committedAt:new Date().toISOString()};
 await pool.query(`INSERT INTO teaching.receipts(iss,actor_id,request_id,actor_role,command_kind,digest,course_ids,work_id,result)
  VALUES ($1,'T001',$2,'教师端','publish',$3,$4,$5,$6)`,[data.iss,key,digest(command),[courseId],workId,receipt]);
 const works=async()=>(await pool.query('SELECT * FROM teaching.works WHERE id=$1',[workId])).rows;
 const before=await works();
 await installTeachingRelease(t,pool,17);
 // An F installation moved a section, then imported an old paper without
 // the optional source reference. Only the current group was stored by F.
 a.groupId='new';
 data.revision++;
 await replaceRoster(pool,data);
 const historic={courseId:7,status:'已发布',question:'旧题目\nA. 甲\nB. 乙'};
 const reversed={type:'单选题',options:['乙','甲']};
 await execute(pool,teacher(data.iss,peer),randomUUID(),batch(peer,'旧题目',reversed));
 a.upstream={...upstream([]),works:[historic]};
 data.revision++;
 assert.ok(blocked(await preflightQuestionBank(pool,data.iss,data)).some(i=>i.reason.includes('课程组历史迁移')));
 await assert.rejects(replaceRoster(pool,data),e=>e.status===409&&e.message.includes('课程组历史迁移'));
 const old=convertUpstream(data).prior.find(p=>p.face.question===historic.question);
 await pool.query(`INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
  VALUES ($1,$2,'legacy',$3,$4,$5,$6)`,[courseId,[a.groupId],old.origin,old.version,old.sourceId,old.face]);
 await Promise.all([migrate(pool),migrate(pool)]);
 const installed=async()=>(await pool.query('SELECT * FROM teaching.migrations ORDER BY version')).rows;
 const history=await installed();
 const audit=await preflightQuestionBank(pool,data.iss);
 assert.ok(blocked(audit).some(i=>i.course===a.externalId&&i.reason.includes('保密试卷')));
 assert.doesNotMatch(JSON.stringify(audit),/旧题目|学生答案|可见答案|保留在教师端/);
 await migrate(pool);
 assert.deepEqual(await installed(),history);
 assert.deepEqual(await works(),before);
 assert.deepEqual(await execute(pool,author,key,command),receipt);
 const work=await getWork(pool,student,workId);
 assert.equal(work.score,88.25);
 assert.deepEqual(work.items.map(i=>[i.awarded,i.referenceAnswer]),[[58.25,'可见答案'],[30,undefined]]);
 assert.equal((await getWork(pool,author,workId,true)).items[1].referenceAnswer,'保留在教师端');
 assert.deepEqual(await works(),before);
 const issue=(...args)=>execute(pool,teacher(data.iss,peer),randomUUID(),batch(peer,...args));
 await assert.rejects(issue(items[0].question),status(409));
 await assert.rejects(issue(historic.question),status(409));
 await assert.rejects(issue('旧题目',reversed),status(409));
 const {rows}=await pool.query('SELECT groups,face FROM teaching.question_disclosures WHERE origin=$1',[old.origin]);
 assert.equal(rows.length,1);
 assert.deepEqual(new Set(rows[0].groups),new Set([a.groupId,b.groupId]));
 assert.doesNotMatch(JSON.stringify(rows),/学生答案|可见答案|保留在教师端/);
});

test('disclosure compares legacy and structured presentations on both operands for all reasons',()=>{
 const flat={question:'选择颜色\nA. 红\nB. 蓝'},structured={question:'选择颜色',options:['蓝','红']};
 for(const reason of ['feedback','retest','practice','legacy'])for(const [stored,query] of [[flat,structured],[structured,flat]]){
  const found=indexForScope([{groups:['A'],source_id:'old',reason,face:stored}]);
  assert.ok(found(['A'],'new',query));assert.equal(found(['B'],'new',query),undefined);
 }
 for(const [first,second] of [['2² + 1','22 + 1'],['1 2','12'],['1 MW','1 mW'],['apart','a part']])
  assert.notEqual(questionIdentity({question:first}),questionIdentity({question:second}));
 assert.equal(questionIdentity({question:' Ａ１  自测 单选 '}),questionIdentity({question:'A1 自测单选'}));
});
