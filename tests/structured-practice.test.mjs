import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {copyFile,mkdtemp,readdir,rmdir,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {execute} from '../server/teaching/commands.ts';
import {migrate} from '../server/teaching/db.ts';
import {intervention} from '../server/teaching/intervention-read.ts';
import {learning,quizHistory} from '../server/teaching/learning-read.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {preflightQuestionBank} from '../server/teaching/question-bank-preflight.ts';
import {graphPath} from '../shared/knowledge-api.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {contend,teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

const student='S001',peer='S002',teacher='T001',headers={'x-teaching-format':'2'};
const learningPath='/learning?section=quiz',attempts='/quiz-attempts',history='/quiz-history';
const inbox='/interventions',retest=inbox+'/retest',timeline='/study?category=quiz&pageSize=50';
const lock='LOCK TABLE teaching.quiz_attempts IN SHARE MODE';
const ref=({id,version})=>({id,version});
const submit=(q,answer,expectedRevision=0)=>({questionId:q.id,version:q.version,format:2,answer,expectedRevision});
const retry=(itemId,answer,expectedAttemptRevision=1)=>({itemId,format:2,answer,expectedAttemptRevision,expectedRevision:3});
const quiz=(id,type,fields,invalid,wrong,right,expected)=>({
 q:{id,version:1,type,enabled:true,assignmentEnabled:false,selfTestEnabled:true,point:'知识点'+id,
  question:'练习题'+id,explanation:'判定说明'+id,...fields},invalid,wrong,right,expected
});
// Explicit expected responses keep the tests independent of the grading implementation.
const bank=[
 quiz('one','单选题',{options:['甲','乙'],correct:1},'1','甲','乙','乙'),
 quiz('many','多选题',{options:['红','黄','蓝'],correctAnswers:[0,2]},
  '["红","红"]','["红"]','["蓝","红"]','红、蓝'),
 quiz('judge','判断题',{options:['正确','错误'],correct:0},'对','错误','正确','正确'),
 quiz('fill','填空题',{blankAnswers:[['春','春季','备用同义词'],['冬']]},
  '["春",""]','["冬","春"]','["春季","冬"]','春；冬'),
 quiz('order','排序题',{options:['丙','乙','甲'],correctAnswers:[2,1,0]},
  '["甲","乙"]','["丙","甲","乙"]','["甲","乙","丙"]','甲 → 乙 → 丙'),
 quiz('pairs','连线题',{matchingLeft:['天','海'],matchingRight:['水','云'],correctAnswers:[1,0]},
  '["云","云"]','["水","云"]','["云","水"]','天 → 云；海 → 水'),
 quiz('calc','计算题',{answer:'0.3',tolerance:0.1,materialText:'请根据图表计算差值。'},
  '0.3 分','0.40000000000000001','0.4','0.3')
];
const single=bank[0],multiple=bank[1],pairs=bank[5],calc=bank[6];
function hidden(value){
 assert.doesNotMatch(JSON.stringify(value),/"(correct|correctAnswers|answer|expectedAnswer|blankAnswers|isCorrect|explanation|tolerance|selected|definition|source|latest|result)"|备用同义词|判定说明/);
}
function checkFace(actual,original){
 for(const key of ['type','question','options','blankCount','matchingLeft','matchingRight','materialText','version'])
  assert.deepEqual(actual[key],original[key],original.type+' '+key);
}
function feedback(actual,{q,expected},correct){
 assert.equal(actual.isCorrect,correct,q.type);
 assert.equal(actual.expectedAnswer,expected,q.type);
 assert.equal(actual.explanation,q.explanation);
 assert.doesNotMatch(JSON.stringify(actual),/"(correctAnswers|blankAnswers|tolerance|definition|selected|correct)"|备用同义词/);
}
async function setup(t){
 const {request,pool,courseId,restart}=await teachingTestServer(t,{browser:false});
 const root='/courses/'+courseId,roster=teachingSnapshot(2);
 roster.courses[0].questions.push(...structuredClone(bank.map(entry=>entry.q)));
 await replaceRoster(pool,roster);
 const path=url=>url.startsWith('/receipts/')?url:root+url;
 const raw=(user,url,options)=>request(user,path(url),{headers:options.body?{}:headers,...options});
 async function call(user,url,{status=200,...options}={}){
  const result=await raw(user,url,options);
  assert.equal(result.status,status,user+' '+url+' '+JSON.stringify(result.data).slice(0,240));
  assert.equal(result.cache,'no-store');
  return result.data;
 }
 const post=(user,url,body,key)=>call(user,url,{body,key});
 const old=(user,url,status=200)=>call(user,url,{headers:{},status});
 const list=async()=>new Map((await call(student,learningPath)).quizzes.map(q=>[q.id,q]));
 const assign=async q=>{
  const interventionId=randomUUID();
  await post(teacher,inbox,{interventionId,studentId:student,rosterVersion:1,kind:'定向答疑',
   message:'请完成练习。',quiz:ref(q)});
  const {items:[{id}]}=await call(student,inbox+'?interventionId='+interventionId);
  assert.equal((await call(student,inbox+'/'+id)).quiz,undefined);
  await post(student,inbox+'/receive',{itemId:id,expectedRevision:1});
  await post(student,inbox+'/study',{itemId:id,expectedRevision:2});
  return id;
 };
 return {pool,roster,restart,raw,call,post,old,list,assign,graph:graphPath(courseId).slice(root.length)};
}

test('seven practice formats share feedback, snapshots, history, graph references and one set of study totals',async t=>{
 const {pool,roster,restart,call,post,old,list,assign,graph}=await setup(t);
 const initial=await list();
 const issued=new Map();

 await t.test('authorized projections hide keys, respect format negotiation and preserve legacy attempts',async()=>{
  const modern=await call(student,learningPath);
  assert.deepEqual(await old(student,learningPath+'&format=2'),modern);
  assert.deepEqual((await old(student,learningPath)).quizzes.map(q=>q.id),['p1']);
  assert.deepEqual((await old(teacher,inbox)).quizzes.map(q=>q.id),['p1']);
  assert.equal(initial.size,8);
  const catalog=(await call(teacher,inbox)).quizzes;
  hidden(modern);hidden(catalog);
  for(const {q} of bank){
   assert.equal(initial.get(q.id).type,q.type);
   assert.equal(catalog.find(item=>item.id===q.id).type,q.type);
  }
  assert.equal(initial.get('fill').blankCount,2);
  assert.equal(initial.get('calc').materialText,calc.q.materialText);
  assert.deepEqual(initial.get('pairs').matchingLeft,pairs.q.matchingLeft);
  await call('S003',learningPath,{status:404});
  await call(teacher,history,{status:404});
  await call(teacher,attempts,{status:404,body:submit(single.q,single.right)});
  const legacy={questionId:'p1',version:1,expectedRevision:0,selected:1};
  await call(peer,attempts,{headers:{},body:legacy});
  assert.deepEqual(await old(peer,history),await call(peer,history));
  assert.equal((await old(peer,history)).items[0].selected,1);
  await call(student,attempts,{status:409,body:{...legacy,questionId:single.q.id}});
  await call(student,attempts,{status:409,body:submit({id:'p1',version:1},'过拟合')});
  await call(student,attempts,{status:409,body:submit({id:'q1',version:1},'训练集')});
 });

 await t.test('reject invented grading fields and malformed answers before allocating an attempt or receipt',async()=>{
  const bad=bank.map(({q,invalid})=>submit(q,invalid));
  const valid=submit(calc.q,calc.right);
  bad.push({...valid,isCorrect:true},{...valid,correct:0},{...valid,selected:0},{...valid,format:1},
   ...['','0x10','Infinity','1e309','1 2'].map(answer=>submit(calc.q,answer)),
   submit(multiple.q,'["红","绿"]'),submit(pairs.q,'["水","火"]'));
  for(const body of bad)await call(student,attempts,{status:400,body});
  assert.equal((await call(student,history)).total,0);
  const counts=await pool.query("SELECT count(*) AS n FROM teaching.receipts WHERE command_kind='quiz' AND actor_id=$1",[student]);
  assert.equal(Number(counts.rows[0].n),0);
  assert.deepEqual(await list(),initial);
 });

 await t.test('all seven types record a valid wrong answer and freeze a designated retest without revealing its key',async()=>{
  const graphEdit={expectedRevision:0,relations:[],entities:bank.map(({q})=>({
   id:'node-'+q.id,name:q.point,description:'专项练习',quiz:{point:q.point,questionIds:[q.id]}
  })),questionVersions:bank.map(({q})=>ref(q))};
  await post(teacher,graph,graphEdit);
  const published=await call(student,graph);
  assert.equal(published.model.entities.length,7);
  assert.deepEqual(published.model.entities.map(e=>e.quiz.questionIds[0]),bank.map(({q})=>q.id));
  assert.doesNotMatch(JSON.stringify(published),/练习题|判定说明|备用同义词|请根据图表|正确|泛化能力/);
  for(const entry of bank){
   const {q,wrong}=entry,key=randomUUID(),body=submit(q,wrong);
   const receipt=await post(student,attempts,body,key);
   assert.deepEqual(await post(student,attempts,body,key),receipt);
   hidden(receipt);
   const id=await assign(q);
   issued.set(q.id,id);
   const before=await call(student,inbox+'/'+id);
   assert.equal(before.baselineCorrect,false);
   assert.equal(before.quiz.attemptRevision,1);
   checkFace(before.quiz,initial.get(q.id));
   hidden(before.quiz);
  }
  const current=await list();
  for(const entry of bank){
   const actual=current.get(entry.q.id);
   feedback(actual.latest,entry,false);
   assert.equal(actual.latest.answer,entry.wrong);
   assert.equal(actual.revision,1);
  }
  const pinned=inbox+'/'+issued.get('pairs');
  await old(student,pinned,409);
  await call(peer,pinned,{status:404});
  await old(student,history,409);
  hidden((await call(teacher,learningPath)).quizzes);
  hidden((await call(peer,learningPath)).quizzes.filter(q=>q.type));
  const stats=await call(student,timeline);
  assert.deepEqual([stats.quizAttempts,stats.quizAnswered,stats.quizCorrect,stats.average],[7,7,0,null]);
  assert.equal(stats.timeline.total,7);
  assert.ok(stats.timeline.items.every(e=>e.kind==='practiced'&&!e.details.correct));
 });

 await t.test('a new version cannot take over old graph bindings, frozen retests or history',async()=>{
  const oldHistory=await call(student,history);
  roster.revision++;
  for(const q of roster.courses[0].questions.filter(q=>q.type)){
   if(q.id==='calc')Object.assign(q,{version:2,point:'新版知识点',question:'全新计算题',answer:'9',tolerance:0,explanation:'新版解析'});
   else q.enabled=false;
  }
  await replaceRoster(pool,roster);
  await restart();
  assert.deepEqual(await call(student,history),oldHistory);
  const current=await list();
  assert.deepEqual([...current.keys()].sort(),['calc','p1']);
  hidden(current.get('calc'));
  const graphView=await call(student,graph);
  assert.ok(graphView.model.entities.every(e=>!e.quiz));
  assert.equal(graphView.questions.find(q=>q.id==='calc').version,2);
  assert.equal(graphView.questions.some(q=>q.id==='pairs'),false);
  assert.doesNotMatch(JSON.stringify(graphView),/全新计算题|新版解析/);
  await call(student,attempts,{status:409,body:submit(pairs.q,pairs.right,1)});
  await call(student,attempts,{status:409,body:submit(calc.q,calc.right,1)});
  await post(student,attempts,submit(current.get('calc'),'0.4'));
  assert.equal((await list()).get('calc').latest.isCorrect,false);
  for(const entry of bank){
   const {q,invalid,right}=entry,itemId=issued.get(q.id),path=inbox+'/'+itemId;
   const frozen=(await call(student,path)).quiz;
   checkFace(frozen,initial.get(q.id));
   hidden(frozen);
   await call(student,retest,{body:retry(itemId,invalid),status:400});
   const receipt=await post(student,retest,retry(itemId,right));
   assert.deepEqual(await post(student,retest,retry(itemId,right),receipt.requestId),receipt);
   const done=await call(student,path);
   assert.deepEqual([done.baselineCorrect,done.retestCorrect,done.quiz.attemptRevision],[false,true,2]);
   feedback(done.quiz.result,entry,true);
   assert.deepEqual((await call(teacher,path)).quiz.result,done.quiz.result);
  }
  assert.equal((await list()).get('calc').latest.isCorrect,false);
  const pages=await Promise.all([1,2,3].map(i=>call(student,history+'?pageSize=5&page='+i)));
  const rows=pages.flatMap(p=>p.items);
  assert.ok(pages.every(p=>p.total===15));
  assert.equal(rows.filter(row=>row.retest).length,7);
  assert.ok(rows.filter(row=>row.revision===1).every(row=>!('retest' in row)));
  assert.deepEqual(rows.slice(8),oldHistory.items);
  for(const entry of bank){
   const row=rows.find(r=>r.questionId===entry.q.id&&r.revision===2);
   assert.equal(row.retest,true);
   checkFace(row,initial.get(entry.q.id));
   feedback(row,entry,true);
  }
  const stats=await call(student,timeline);
  assert.deepEqual([stats.quizAttempts,stats.quizAnswered,stats.quizCorrect,stats.average],[15,7,7,null]);
  assert.equal(stats.timeline.total,15);
  assert.equal(stats.timeline.items.filter(e=>e.kind==='retested'&&e.details.correct).length,7);
  assert.equal(stats.knowledge.length,1);
  assert.deepEqual([stats.knowledge[0].recognized,stats.knowledge[0].answered],[false,7]);
  const summary=await call(teacher,'/study?studentId='+student+'&category=quiz');
  assert.deepEqual(summary.knowledge,stats.knowledge);
  assert.doesNotMatch(JSON.stringify(summary),/练习题|判定说明|备用同义词|请根据图表|新版解析/);
  const {effect}=await call(teacher,inbox);
  assert.deepEqual(effect,{sent:7,received:7,learned:7,assignedRetests:7,retested:7,feedbackCount:0,
   comparable:7,beforeCorrect:0,afterCorrect:7,improved:7});
  assert.deepEqual(stats.interventionEffect,effect);
 });
});

test('decimals and ratios keep their meaning in both practice and a frozen retest across devices',async t=>{
 const {pool,roster,post,call,assign,restart}=await setup(t);
 const q=roster.courses[0].questions.find(question=>question.id==='fill');
 Object.assign(q,{version:2,blankAnswers:[['.5'],['1:2']]});
 roster.revision++;
 await replaceRoster(pool,roster);
 await post(student,attempts,submit(q,'["5","1:2"]'));
 const id=await assign(q);
 await restart();
 await post(student,retest,retry(id,'[".5","12"]'));
 const detail=await call(teacher,inbox+'/'+id);
 assert.deepEqual([detail.baselineCorrect,detail.retestCorrect],[false,false]);
 const before=await call(student,timeline);
 assert.deepEqual([before.quizAttempts,before.quizCorrect,before.interventionEffect.improved],[2,0,0]);
 await post(student,attempts,submit(q,'[".5","1:2"]',2));
 const {items}=await call(student,history);
 assert.deepEqual(items.map(row=>[!!row.retest,row.isCorrect]),[[false,true],[true,false],[false,false]]);
 const after=await call(student,timeline);
 assert.deepEqual([after.quizAttempts,after.quizAnswered,after.quizCorrect],[3,1,1]);
});

test('a retest and ordinary practice compete for one revision, with one alert and one successful replay',async t=>{
 const {pool,call,raw,post,list,assign,restart}=await setup(t);
 const {q,right,wrong}=multiple,first=submit(q,wrong),key=randomUUID();
 const issue=()=>raw(student,attempts,{key,body:first});
 const [saved,replayed]=await contend(pool,lock,[issue,issue]);
 assert.deepEqual([saved.status,replayed.status],[200,200]);
 assert.deepEqual(saved.data,replayed.data);
 await call(student,attempts,{body:submit(q,right),key,status:409});
 await call(peer,'/receipts/'+key,{status:404});
 const alerts=async()=>(await call(teacher,'/alerts?studentId='+student)).items[0].evidence;
 assert.equal((await alerts()).repeat,0);
 await post(student,attempts,submit(q,wrong,1));
 const observed=await alerts();
 assert.equal(observed.repeat,1);
 assert.equal(observed.signals[0].quiz.id,q.id);
 const id=await assign(q),detail=inbox+'/'+id;
 await call(student,retest,{status:409,body:{itemId:id,expectedRevision:3,expectedAttemptRevision:2,selected:0}});
 const jobs=[{path:attempts,body:submit(q,wrong,2),key:randomUUID()},
  {path:retest,body:retry(id,wrong,2),key:randomUUID()}];
 const results=await contend(pool,lock,jobs.map(({path,body,key})=>()=>raw(student,path,{body,key})));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const winner=results.findIndex(r=>r.status===200);
 await call(student,'/receipts/'+jobs[1-winner].key,{status:404});
 assert.equal((await call(student,history)).total,3);
 if(jobs[winner].path===attempts)await post(student,retest,retry(id,wrong,3));
 const linked=await call(student,detail);
 assert.deepEqual([linked.baselineCorrect,linked.retestCorrect],[false,false]);
 const failed=await alerts();
 assert.deepEqual([failed.repeat,failed.retest],[0,1]);
 assert.equal(failed.signals[0].itemId,id);
 assert.doesNotMatch(JSON.stringify(failed),/练习题|判定说明|红|蓝/);
 const revision=linked.quiz.attemptRevision;
 await post(student,attempts,submit(q,right,revision));
 await restart();
 assert.deepEqual(await post(student,attempts,first,key),saved.data);
 assert.deepEqual(await call(student,'/receipts/'+key),saved.data);
 const current=(await list()).get(q.id);
 feedback(current.latest,multiple,true);
 assert.equal(current.latest.answer,'["红","蓝"]');
 const resolved=await alerts();
 assert.deepEqual([resolved.retest,resolved.repeat],[0,0]);
 assert.deepEqual((await call(student,detail)).quiz,linked.quiz);
 const stats=await call(student,timeline);
 assert.deepEqual([stats.quizAttempts,stats.quizAnswered,stats.quizCorrect],[revision+1,1,1]);
 assert.equal(stats.timeline.items.filter(e=>e.kind==='retested').length,1);
 assert.equal(stats.interventionEffect.afterCorrect,0);
});

// Use the actual pre-upgrade schema. In 015 a structured single-choice
// definition still produced index-based attempts and intervention snapshots.
test('an existing 015 single-choice attempt and pending retest survive the change of grading format',async t=>{
 const {pool}=await teachingDatabase(t);
 const src=new URL('../server/teaching/migrations/',import.meta.url);
 const dir=await mkdtemp(join(tmpdir(),'teaching-practice-')),release=pathToFileURL(dir+sep);
 t.after(async()=>{
  for(const file of await readdir(dir))await unlink(join(dir,file));
  await rmdir(dir);
 });
 for(const file of await readdir(src))if(Number(file.slice(0,3))<=15)
  await copyFile(new URL(file,src),new URL(file,release));
 await migrate(pool,release);
 const roster=teachingSnapshot(),course=roster.courses[0];
 const {q}=single;
 course.questions.push(q);
 const courseId=(await replaceRoster(pool,roster)).get(course.externalId);
 const next=structuredClone(roster);
 next.revision++;
 next.courses[0].upstream={courseId:7,historyComplete:true,quizAttempts:[],works:[],
  quizQuestions:[{...teachingSnapshot().courses[0].questions[0],courseId:7,id:'oldDual'}]};
 const preview=await preflightQuestionBank(pool,next.iss,next);
 assert.ok(preview.issues.some(i=>i.level==='blocked'&&i.reason.includes('迁移')));
 await assert.rejects(replaceRoster(pool,next),e=>e.status===409&&e.message.includes('迁移'));
 const actor={iss:roster.iss,sub:student,role:'学生端',courseIds:[courseId]};
 const prior=randomUUID(),batchId=randomUUID(),itemId=randomUUID();
 await pool.query('INSERT INTO teaching.quiz_attempts '+
  '(id,course_id,student_id,question_id,version,revision,question,options,selected,correct,explanation,point) '+
  'SELECT $1,course_id,$2,id,version,1,question,options,0,correct,explanation,point FROM teaching.questions '+
  'WHERE course_id=$3 AND id=$4',[prior,student,courseId,q.id]);
 await pool.query('INSERT INTO teaching.intervention_batches '+
  '(id,course_id,teacher_id,whole_class,kind,message,question_id,question_version,question,options,correct,explanation,point) '+
  "SELECT $1,course_id,$2,false,'定向答疑','旧版复测',id,version,question,options,correct,explanation,point "+
  'FROM teaching.questions WHERE course_id=$3 AND id=$4',[batchId,teacher,courseId,q.id]);
 await pool.query('INSERT INTO teaching.interventions '+
  '(id,course_id,batch_id,student_id,baseline_id,revision,accepted_at,learned_at) '+
  'VALUES ($1,$2,$3,$4,$5,3,statement_timestamp(),statement_timestamp())',[itemId,courseId,batchId,student,prior]);
 const issued=randomUUID(),legacyItem={id:randomUUID(),type:'简答题',question:'旧版开放题',maxUnits:10000,referenceAnswer:'旧卷参考'};
 await pool.query('INSERT INTO teaching.batches(id,iss,teacher_id) VALUES ($1,$2,$3)',[issued,roster.iss,teacher]);
 await pool.query("INSERT INTO teaching.assignments(id,batch_id,course_id,title,items) VALUES ($1,$1,$2,'旧版任务',$3)",
  [issued,courseId,JSON.stringify([legacyItem])]);
 const workId=(await pool.query(`INSERT INTO teaching.works(assignment_id,course_id,student_id)
  VALUES ($1,$2,$3),($1,$2,'S002') RETURNING id`,[issued,courseId,student])).rows[0].id;
 await migrate(pool);
 const author={...actor,sub:teacher,role:'教师端'};
 // Pre-policy papers still allow release before peers submit. Their content
 // cannot be reissued as a confidential paper, even before that release.
 await assert.rejects(execute(pool,author,randomUUID(),{kind:'batch',body:{
  title:'保密重发',targets:[{courseId,rosterVersion:1,bankVersion:1}],
  questions:[{type:'简答题',question:legacyItem.question,max:100}],
 }}),e=>e.status===409&&e.message.includes('用途冲突'));
 await execute(pool,actor,randomUUID(),{kind:'submit',workId,body:{expectedRevision:1,answers:{[legacyItem.id]:'旧答卷'}}});
 await execute(pool,author,randomUUID(),{kind:'grade',workId,body:{expectedRevision:2,comment:'',grades:{
  [legacyItem.id]:{awarded:100,comment:'',releaseAnswer:true},
 }}});
 await execute(pool,author,randomUUID(),{kind:'publish',workId,body:{expectedRevision:3}});
 const old=await quizHistory(pool,actor,courseId,1,50,false);
 assert.deepEqual(old.items.map(r=>[r.questionId,r.selected,r.correct]),[[q.id,0,1]]);
 const active=async()=>(await learning(pool,actor,courseId,1,50,undefined,'quiz',true)).quizzes.find(row=>row.id===q.id);
 feedback((await active()).latest,single,false);
 const pending=await intervention(pool,actor,courseId,itemId,true);
 assert.equal(pending.baselineCorrect,false);
 assert.deepEqual(pending.quiz.options,q.options);
 assert.equal(pending.quiz.type,undefined);
 hidden(pending.quiz);
 await execute(pool,actor,randomUUID(),{kind:'retest',courseId,body:{itemId,expectedRevision:3,expectedAttemptRevision:1,selected:1}});
 assert.equal((await intervention(pool,actor,courseId,itemId,true)).retestCorrect,true);
 assert.equal('retest' in (await quizHistory(pool,actor,courseId,1,50,false)).items[0],false);
 feedback((await active()).latest,single,true);
 await execute(pool,actor,randomUUID(),{kind:'quiz',courseId,body:submit(q,single.wrong,2)});
 const mixed=await quizHistory(pool,actor,courseId,1,50,true);
 assert.deepEqual(mixed.items.map(row=>row.retest),[undefined,true,undefined]);
 assert.deepEqual(mixed.items.map(r=>[r.revision,r.selected,r.isCorrect]),[[3,undefined,false],[2,1,undefined],[1,0,undefined]]);
 assert.deepEqual(mixed.items[2],old.items[0]);
 const {rows}=await pool.query('SELECT rule_version,selected,correct,is_correct FROM teaching.quiz_attempts ORDER BY revision');
 assert.deepEqual(rows,[
  {rule_version:1,selected:0,correct:1,is_correct:false},
  {rule_version:1,selected:1,correct:1,is_correct:true},
  {rule_version:2,selected:null,correct:null,is_correct:false}
 ]);
});
