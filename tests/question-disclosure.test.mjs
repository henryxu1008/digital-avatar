import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {replaceRoster} from '../server/teaching/roster.ts';
import {preflightQuestionBank} from '../server/teaching/question-bank-preflight.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {contend} from './teaching-postgres.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

const teacher='T001',batch='/assignment-batches',headers={'x-teaching-format':'2'};
const example={id:'model',version:1,enabled:true,assignmentEnabled:true,selfTestEnabled:false,type:'多选题',
 point:'模型选择',question:'请选择模型指标',options:['准确率','召回率','训练时间'],correctAnswers:[0,1],explanation:'仅核对'};
const copy={question:'请 选择模型指标',type:'多选题',options:[...example.options].reverse(),max:100};
const reference=q=>({question:'',sourceQuestion:{id:q.id,version:q.version},max:100});
const assignment=(courseId,q,extra={})=>({title:randomUUID(),paperVersion:2,questions:[q],
 targets:[{courseId,bankVersion:1,rosterVersion:1}],...extra});
const issue=async t=>{
 const {pool,request,courseId,otherCourseId,restart}=await teachingTestServer(t,{browser:false});
 async function call(user,path,body,status=200,key=randomUUID()){
  const result=await request(user,path,{body,key,headers});
  assert.equal(result.status,status,path+' '+JSON.stringify(result.data).slice(0,200));
  return result.data;
 }
 const me=()=>call(teacher,'/me');
 const paper=async(user,course,title)=>{
  const {items}=await call(user,'/courses/'+course+'/works');
  return '/works/'+items.find(w=>w.title===title).id;
 };
 async function review(user,course,title,releaseAnswer){
  const path=await paper(user,course,title);
  const {items:[item],revision}=await call(user,path);
  await call(user,path+'/submissions',{paperVersion:2,expectedRevision:revision,answers:{[item.id]:item.type==='多选题'?'["准确率"]':'答卷'}});
  const submitted=await call(teacher,path);
  await call(teacher,path+'/grades',{expectedRevision:submitted.revision,comment:'',grades:{
   [item.id]:{awarded:80,comment:'请复查',releaseAnswer},
  }});
  const reviewed=await call(teacher,path);
  return {path,body:{expectedRevision:reviewed.revision},reviewed};
 }
 return {pool,request,courseId,otherCourseId,call,paper,review,me,restart};
};

test('dual uses require explicit acceptance, even after removal, renumbering and a section move',async t=>{
 const {pool,request,courseId,otherCourseId,me,call,restart}=await issue(t);
 const roster=teachingSnapshot(2);
 const dual={...example,selfTestEnabled:true};
 roster.courses[0].questions.push(dual);
 await replaceRoster(pool,roster);
 assert.equal((await me()).courses[0].questions.find(q=>q.id===dual.id).disclosure,'practice');
 assert.equal((await request(teacher,'/me')).data.courses[0].questions.some(q=>q.id===dual.id),false);
 const body=assignment(courseId,reference(dual),{targets:[{courseId,bankVersion:2,rosterVersion:1}]});
 await call(teacher,batch,body,409);
 // A manual confidential paper has no source option fields. The historic
 // display format must still match this live, structured disclosure.
 const flat={question:dual.question+'\nA. 训练时间\nB. 准确率\nC. 召回率',type:'简答题',max:100};
 await call(teacher,batch,assignment(otherCourseId,flat),409);
 const key=randomUUID(),consent={...body,allowPublished:true};
 const issued=await call(teacher,batch,consent,200,key);
 assert.equal((await pool.query('SELECT allow_published FROM teaching.assignments')).rows[0].allow_published,true);
 await call(teacher,batch,assignment(otherCourseId,copy),409);
 const quiz={interventionId:randomUUID(),rosterVersion:1,studentId:'S001',kind:'定向答疑',message:'请复测',
  quiz:{id:dual.id,version:dual.version}};
 await call(teacher,'/courses/'+courseId+'/interventions',quiz);
 roster.revision=3;
 Object.assign(dual,{version:2,selfTestEnabled:false,question:'全新的题面'});
 await replaceRoster(pool,roster);
 const revised=assignment(courseId,reference(dual),{targets:[{courseId,bankVersion:3,rosterVersion:1}]});
 await call(teacher,batch,revised,409);
 assert.ok((await me()).courses[0].questions.find(q=>q.id===dual.id).disclosure);
 roster.revision++;
 roster.courses[0].groupId='第二组';
 roster.courses[0].questions.pop();
 await replaceRoster(pool,roster);
 await restart();
 assert.deepEqual(await call(teacher,batch,consent,200,key),issued);
 await call(teacher,batch,assignment(otherCourseId,copy),409);
 const permissions=(await pool.query("SELECT reason,version FROM teaching.question_disclosures WHERE source_id='model' ORDER BY reason")).rows;
 assert.deepEqual(permissions,[{reason:'practice',version:1},{reason:'retest',version:1}]);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.assignments')).rows[0].n,1);
});

test('protected work blocks cross-section practice and answers, never private grades or replay, and guards extensions',async t=>{
 const {pool,courseId,otherCourseId,review,call}=await issue(t);
 const body=assignment(courseId,{...copy,referenceAnswer:'准确率、召回率'});
 const receipt=await call(teacher,batch,body);
 const roster=teachingSnapshot(2);
 roster.courses[1].questions.push({...example,selfTestEnabled:true});
 const report=await preflightQuestionBank(pool,roster.iss,roster);
 assert.ok(report.issues.some(i=>i.level==='blocked'&&i.reason.includes('保密试卷')));
 await assert.rejects(replaceRoster(pool,roster),e=>e.status===409);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM teaching.questions WHERE id='model'")).rows[0].n,0);
 const privateGrade=await review('S001',courseId,body.title,false);
 const key=randomUUID();
 const saved=await call(teacher,privateGrade.path+'/publication',privateGrade.body,200,key);
 assert.equal((await call('S001',privateGrade.path)).score,80);
 const publicPaper=assignment(otherCourseId,body.questions[0],{allowPublished:true});
 await call(teacher,batch,publicPaper);
 const released=await review('S003',otherCourseId,publicPaper.title,true);
 assert.deepEqual(released.reviewed.blockedAnswers,[released.reviewed.items[0].id]);
 const pub=released.path+'/publication';
 await call(teacher,pub,released.body,409);
 assert.equal((await call('S003',released.path)).score,undefined);
 const {assignmentId}=receipt.targets[0];
 await pool.query("UPDATE teaching.works SET due_at=statement_timestamp()-interval '1 second' WHERE assignment_id=$1 AND status='待提交'",[assignmentId]);
 await call(teacher,pub,released.body);
 assert.equal((await call('S003',released.path)).items[0].referenceAnswer,'准确率、召回率');
 await call(teacher,'/assignments/'+assignmentId+'/deadline',{expectedRevision:1,dueAt:new Date(Date.now()+86400000).toISOString()},409);
 assert.equal((await pool.query('SELECT revision FROM teaching.assignments WHERE id=$1',[assignmentId])).rows[0].revision,1);
 await call(teacher,batch,body,409);
 await replaceRoster(pool,roster);
 assert.deepEqual(await call(teacher,privateGrade.path+'/publication',privateGrade.body,200,key),saved);
});

test('concurrent private issuance versus answer release has one winner across teaching sections',async t=>{
 const {pool,request,courseId,otherCourseId,review,call}=await issue(t);
 const q={type:'简答题',question:'两班共用的私有题',max:100,referenceAnswer:'仅在发布后公开'};
 const open=assignment(otherCourseId,q,{allowPublished:true});
 await call(teacher,batch,open);
 const {path,body}=await review('S003',otherCourseId,open.title,true);
 const protect=assignment(courseId,q),jobs=[
  ()=>request(teacher,path+'/publication',{body}),
  ()=>request('T002',batch,{body:protect}),
 ];
 const results=await contend(pool,'LOCK TABLE teaching.receipts IN SHARE MODE',jobs);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const published=results[0].status===200;
 const visible=await call('S003',path);
 assert.equal(visible.status,published?'已发布':'待发布');
 const row=(await pool.query(`SELECT
  (SELECT count(*) FROM teaching.assignments WHERE allow_published=false)::int AS papers,
  (SELECT count(*) FROM teaching.question_disclosures WHERE reason='feedback')::int AS feedback`)).rows[0];
 assert.deepEqual(row,published?{papers:0,feedback:1}:{papers:1,feedback:0});
});

test('enabling dual use cannot race a confidential cross-section batch or bypass a later roster reactivation',async t=>{
 const {pool,courseId,request,call,review}=await issue(t);
 const roster=teachingSnapshot(2);
 roster.courses[1].questions.push({...example,selfTestEnabled:true});
 const body=assignment(courseId,{...copy,referenceAnswer:'准确率和召回率'});
 const results=await contend(pool,'SELECT iss FROM teaching.schools FOR UPDATE',[
  async()=>{try{await replaceRoster(pool,roster);return 200}catch(e){return e.status}},
  async()=>(await request(teacher,batch,{body})).status,
 ]);
 assert.deepEqual([...results].sort(),[200,409]);
 const {rows:[row]}=await pool.query(`SELECT
  (SELECT count(*) FROM teaching.assignments)::int AS assigned,
  (SELECT count(*) FROM teaching.question_disclosures WHERE source_id='model')::int AS visible`);
 assert.deepEqual(row,results[0]===200?{assigned:0,visible:1}:{assigned:1,visible:0});

 // A move out of the roster can close a pending submission. Restoring that
 // student must not silently reopen an assessment whose answers are out.
 const second=assignment(courseId,{type:'简答题',max:100,question:'说明抽样依据',referenceAnswer:'抽样框'});
 await call(teacher,batch,second);
 const graded=await review('S001',courseId,second.title,true);
 const removed=teachingSnapshot(3);
 removed.classes[0].studentIds=['S001'];
 await replaceRoster(pool,removed);
 await call(teacher,graded.path+'/publication',graded.body);
 const report=await preflightQuestionBank(pool,removed.iss,teachingSnapshot(4));
 assert.ok(report.issues.some(i=>i.level==='blocked'&&i.reason.includes('保密试卷')));
 await assert.rejects(replaceRoster(pool,teachingSnapshot(4)),e=>e.status===409&&e.message.includes('保密试卷'));
 assert.equal((await pool.query('SELECT revision FROM teaching.schools')).rows[0].revision,3);
});
