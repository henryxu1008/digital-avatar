import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,mkdtemp,readdir,rmdir,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {preflightQuestionBank} from '../server/teaching/question-bank-preflight.ts';
import {formatExpected,quizTypes} from '../shared/question-types.ts';
import {questionIdentity} from '../shared/question-identity.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase,contend} from './teaching-postgres.mjs';

const status=code=>e=>e.status===code;
const bank=(id,type,fields)=>({id,type,version:1,enabled:true,assignmentEnabled:true,selfTestEnabled:false,
 point:'题型覆盖',question:'题目 '+id,explanation:'仅供核对',...fields});
const single=bank('solo','单选题',{options:['甲','乙'],correct:1});
const sort=bank('order','排序题',{options:['开始','运行','完成'],correctAnswers:[0,1,2]});
const pairs=bank('pairs','连线题',{matchingLeft:['甲','乙','丙'],matchingRight:['A','B','C'],correctAnswers:[1,2,0]});
const allTypes=[
 single,bank('many','多选题',{options:['红','黄','蓝'],correctAnswers:[2,0]}),
 bank('boolean','判断题',{options:['正确','错误'],correct:0}),
 bank('blanks','填空题',{blankAnswers:[['北京'],['上海','沪']]}),
 bank('short','简答题',{answer:'方法'}),bank('essay','论述题',{answer:'论点'}),
 bank('case','案例分析题',{answer:'案例'}),sort,pairs,
 bank('amount','计算题',{answer:'1.25',tolerance:0.01}),bank('passage','材料分析题',{materialText:'一份材料',answer:'分析'})
];
const practice={...single,id:'practice',question:'自测单选',selfTestEnabled:true,assignmentEnabled:false};
const disabled={...single,id:'off',question:'暂未开放',assignmentEnabled:false};

async function installPrevious(t,pool){
 const src=new URL('../server/teaching/migrations/',import.meta.url);
 const dir=await mkdtemp(join(tmpdir(),'teaching-previous-'));
 const root=pathToFileURL(dir+sep);
 t.after(async()=>{
  for(const file of await readdir(dir))await unlink(join(dir,file));
  await rmdir(dir);
 });
 for(const file of await readdir(src))if(Number(file.slice(0,3))<15)
  await copyFile(new URL(file,src),new URL(file,root));
 await migrate(pool,root);
}

test('school bank import, immutable versions and preflight on PostgreSQL',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await installPrevious(t,pool);
 const legacy=teachingSnapshot(),{iss}=legacy;
 legacy.courses[0].questions[0].options=Array.from({length:20},(_,i)=>'旧选项'+i);
 const ids=await replaceRoster(pool,legacy),courseId=ids.get(legacy.courses[0].externalId);
 const school=async()=> (await pool.query('SELECT revision,source_digest FROM teaching.schools WHERE iss=$1',[iss])).rows[0];
 const course=async()=> (await pool.query('SELECT bank_version,bank_digest,roster_version FROM teaching.courses WHERE course_id=$1',[courseId])).rows[0];
 const current=async id=>(await pool.query('SELECT * FROM teaching.questions WHERE course_id=$1 AND id=$2',[courseId,id])).rows[0];
 const versions=async id=>(await pool.query('SELECT * FROM teaching.question_versions WHERE course_id=$1 AND id=$2 ORDER BY version',[courseId,id])).rows;
 const incoming=structuredClone(legacy);
 incoming.revision=2;
 incoming.courses[0].questions.push(...structuredClone(allTypes),practice,disabled);
 const initial=await school(),before=await course();

 await t.test('an upgrade keeps legacy digests, twenty choices and practice scope, without inventing older versions',async()=>{
  assert.deepEqual(await preflightQuestionBank(pool,iss),{versioned:false,current:4,proposed:0,issues:[]});
  assert.ok((await preflightQuestionBank(pool,iss,incoming)).issues.some(i=>i.level==='blocked'&&i.reason.includes('迁移')));
  await assert.rejects(replaceRoster(pool,incoming),status(409));
  await migrate(pool);
  assert.deepEqual(await replaceRoster(pool,legacy),ids);
  assert.deepEqual(await school(),initial);
  assert.deepEqual(await course(),before);
  const q=await current('q1'),p=await current('p1');
  assert.deepEqual([q.definition,q.assignment_enabled,q.practice,q.options.length],[null,true,false,20]);
  assert.deepEqual([p.definition,p.assignment_enabled,p.practice],[null,false,true]);
  assert.equal((await versions('p1')).length,1);
  assert.deepEqual((await versions('q1'))[0].source.options,q.options);
  const cli=fileURLToPath(new URL('../server/teaching/question-bank-preflight.ts',import.meta.url));
  const {stdout}=await promisify(execFile)(process.execPath,['--experimental-strip-types',cli],
   {env:{...process.env,TEACHING_DATABASE_URL:connectionString,SKILL_SESSION_ISSUER:iss}});
  assert.deepEqual(JSON.parse(stdout),{versioned:true,current:4,proposed:0,issues:[]});
 });

 await t.test('no aliasing between legacy practice, legacy assignment and structured IDs',async()=>{
  for(const change of [{practice:true,version:2},{...single,id:'q1',version:2}]){
   const next=structuredClone(incoming);
   next.courses[0].questions[0]={...next.courses[0].questions[0],...change};
   await assert.rejects(replaceRoster(pool,next),status(409));
  }
  const reversed=structuredClone(incoming);
  reversed.courses[0].questions[1].practice=false;
  await assert.rejects(replaceRoster(pool,reversed),status(409));
  assert.deepEqual(await school(),initial);
 });

 await t.test('preflight diagnoses rejected uses and broken matching without writing or returning student-facing material',async()=>{
  const bad=structuredClone(legacy);
  bad.revision=2;
  const issues=[
   {...single,type:'简答题',options:[],answer:'要点',selfTestEnabled:true},
   {...sort,type:'论述题',selfTestEnabled:true,assignmentEnabled:false},
   {...practice,type:'材料分析题',materialText:'不能由旧自测呈现的正文'},
   {...pairs,correctAnswers:[0,0,2]},
   {...pairs,id:'bad-right',matchingRight:['A','A','C']},
  ];
  for(const issue of issues){
   const next=structuredClone(bad);
   next.courses[0].questions.push(issue);
   await assert.rejects(replaceRoster(pool,next),status(400));
  }
  bad.courses[0].questions.push(...issues);
  const report=await preflightQuestionBank(pool,iss,bad);
  assert.equal(report.issues.filter(i=>i.level==='blocked').length,5);
  assert.equal(report.issues.filter(i=>i.reason.includes('自动判定')).length,3);
  assert.equal(report.issues.filter(i=>i.reason.includes('一一对应')).length,2);
  assert.doesNotMatch(JSON.stringify(report),/不能由旧自测呈现的正文|旧选项|仅供核对/);
  await assert.rejects(preflightQuestionBank(pool,'different-school',bad),/学校来源/);
  assert.deepEqual(await school(),initial);
 });

 await t.test('eleven assignment types preserve real source fields and stable presentation, with no fabricated answer indices',async()=>{
  assert.deepEqual(allTypes.map(q=>q.type),quizTypes);
  await replaceRoster(pool,incoming);
  const first=await course();
  assert.deepEqual([first.bank_version,first.roster_version],[2,1]);
  for(const source of allTypes){
   const q=await current(source.id);
   assert.equal(q.assignment_enabled,true);
   assert.equal(q.practice,false);
   assert.deepEqual(q.options,q.definition.options??null);
   assert.equal(q.correct,source.correct??null);
   assert.equal(formatExpected(q.definition),formatExpected(source));
   assert.equal(questionIdentity(q.definition),questionIdentity(source));
   const [{source:saved,definition}]=await versions(q.id);
   const {enabled,...unshuffled}=source;
   assert.deepEqual(saved,unshuffled);
   assert.deepEqual(q.definition,definition);
  }
  const p=await current(practice.id),off=await current(disabled.id);
  assert.deepEqual([p.assignment_enabled,p.practice,p.correct,p.options],[false,true,1,['甲','乙']]);
  assert.deepEqual([off.assignment_enabled,off.practice],[false,false]);
  const replay=structuredClone(incoming);
  replay.revision=3;
  const q=replay.courses[0].questions.find(q=>q.id==='short');
  Object.assign(q,{options:[],correct:0});
  await replaceRoster(pool,replay);
  assert.deepEqual(await course(),first);
  for(const {id} of [sort,pairs]){
   const history=await versions(id);
   assert.equal(history.length,1);
   assert.deepEqual((await current(id)).definition,history[0].definition);
  }
 });

 await t.test('changes require a new version and the final section can roll back an entire school',async()=>{
  const next=structuredClone(incoming);
  next.revision=4;
  const q=next.courses[0].questions.find(q=>q.id===sort.id);
  q.assignmentEnabled=false;
  await assert.rejects(replaceRoster(pool,next),status(409));
  q.assignmentEnabled=true;
  q.correctAnswers=[1,0,2];
  await assert.rejects(replaceRoster(pool,next),status(409));
  q.version=2;
  next.courses[1].questions[0].question='未升级';
  await assert.rejects(replaceRoster(pool,next),status(409));
  assert.equal((await versions(sort.id)).length,1);
  const revert=structuredClone(incoming);
  revert.revision=4;
  revert.courses[0].questions.splice(2,1,{...legacy.courses[0].questions[0],id:single.id,version:2});
  await assert.rejects(replaceRoster(pool,revert),status(409));
  assert.equal((await school()).revision,3);
 });

 await t.test('a practice-only edit leaves assignment drafts valid and omitted questions retain their display order',async()=>{
  const next=structuredClone(incoming);
  next.revision=4;
  const p=next.courses[0].questions.find(q=>q.id===practice.id);
  p.enabled=false;
  await replaceRoster(pool,next);
  assert.equal((await course()).bank_version,2);
  assert.equal((await current(p.id)).definition.enabled,false);
  next.revision=5;
  next.courses[0].questions=next.courses[0].questions.filter(q=>q.id!==sort.id);
  const frozen=(await current(sort.id)).definition;
  await replaceRoster(pool,next);
  assert.equal((await course()).bank_version,5);
  assert.deepEqual((await current(sort.id)).definition,{...frozen,enabled:false});
  next.revision=6;
  next.courses[0].questions.push(sort);
  await replaceRoster(pool,next);
  assert.deepEqual((await current(sort.id)).definition,frozen);
  assert.equal((await versions(sort.id)).length,1);
  assert.equal((await course()).bank_version,6);
 });

 await t.test('cross-section reuse of a practice prompt under a new ID is reported, then rejected atomically',async()=>{
  const next=structuredClone(incoming);
  next.revision=7;
  next.courses[1].questions.push({...single,id:'other',question:' 自测 单选 ',options:['乙','甲'],correct:0});
  const report=await preflightQuestionBank(pool,iss,next);
  assert.ok(report.issues.some(i=>i.id==='other'&&i.reason.includes('换号')));
  await assert.rejects(replaceRoster(pool,next),status(409));
  assert.equal((await school()).revision,6);
 });

 await t.test('racing content updates serialize by school and retain exactly one immutable next version',async()=>{
  const candidates=[['A','B','C'],['D','E','F']].map(options=>{
   const next=structuredClone(incoming);
   next.revision=7;
   Object.assign(next.courses[0].questions.find(q=>q.id===sort.id),{version:2,options});
   return next;
  });
  const results=await contend(pool,{text:'SELECT iss FROM teaching.schools WHERE iss=$1 FOR UPDATE',values:[iss]},
   candidates.map(next=>()=>replaceRoster(pool,next).then(()=>200,e=>e.status)));
  assert.deepEqual(results.sort(),[200,409]);
  const history=await versions(sort.id);
  assert.deepEqual(history.map(v=>v.version),[1,2]);
  assert.deepEqual(history[0].source.options,sort.options);
  assert.deepEqual(history[1].definition,(await current(sort.id)).definition);
  await assert.rejects(pool.query('UPDATE teaching.question_versions SET practice=true'),{code:'55000'});
  const older=structuredClone(incoming);
  older.revision=8;
  await assert.rejects(replaceRoster(pool,older),status(409));
  assert.equal((await course()).bank_version,7);
 });

 await t.test('a version can change explicit uses while a disabled draft stays closed and past exposures still block reuse',async()=>{
  const next=structuredClone(incoming);
  next.revision=8;
  const items=next.courses[0].questions;
  const latest=(await versions(sort.id)).at(-1);
  Object.assign(items.find(q=>q.id===sort.id),latest.source);
  Object.assign(items.find(q=>q.id===practice.id),{question:'已更新的自测题',version:2});
  Object.assign(items.find(q=>q.id===disabled.id),{assignmentEnabled:true,version:2});
  items.push({...single,id:'draft',question:'未经批准的用途组合',enabled:false,selfTestEnabled:true});
  await replaceRoster(pool,next);
  assert.equal((await course()).bank_version,8);
  assert.deepEqual((await versions(disabled.id)).map(v=>v.assignment_enabled),[false,true]);
  const draft=await current('draft');
  assert.deepEqual([draft.enabled,draft.assignment_enabled,draft.practice],[false,true,true]);
  const omitted=structuredClone(next);
  omitted.revision=9;
  omitted.courses[0].questions.at(-1).enabled=true;
  assert.ok((await preflightQuestionBank(pool,iss,omitted)).issues.some(i=>i.id==='draft'&&i.reason.includes('双用途')));
  next.revision=9;
  next.courses[1].questions.push({...single,id:'alias',question:practice.question});
  const report=await preflightQuestionBank(pool,iss,next);
  assert.ok(report.issues.some(i=>i.level==='blocked'&&i.id==='alias'&&i.reason.includes('用途交叉')));
  assert.ok(report.issues.some(i=>i.level==='review'&&i.id==='draft'));
  await assert.rejects(replaceRoster(pool,next),status(409));
  assert.equal((await school()).revision,8);
 });

 await t.test('database projections still reject subjective practice and inconsistent records',async()=>{
  for(const q of [{...single,type:'论述题',selfTestEnabled:true},{...sort,type:'简答题',version:2,selfTestEnabled:true,assignmentEnabled:false}]){
   await assert.rejects(pool.query(`UPDATE teaching.questions SET practice=true,definition=$3
    WHERE course_id=$1 AND id=$2`,[courseId,q.id,q]),{code:'23514'});
   const {enabled,...source}={...q,version:9};
   await assert.rejects(pool.query(`INSERT INTO teaching.question_versions
    (course_id,id,version,source,definition,assignment_enabled,practice) VALUES ($1,$2,9,$3,$4,$5,true)`,
    [courseId,q.id,source,{...source,enabled},q.assignmentEnabled]),{code:'23514'});
  }
  await assert.rejects(pool.query("UPDATE teaching.questions SET correct=NULL WHERE course_id=$1 AND id='practice'",[courseId]),{code:'23514'});
  assert.equal((await versions(single.id)).length,1);
 });
});

test('legacy conflicts allow revocation, but reopening or moving the section never clears prior exposure',async t=>{
 const {pool}=await teachingDatabase(t);
 await installPrevious(t,pool);
 const data=teachingSnapshot(),{iss}=data;
 const [first,second]=data.courses;
 const open={...first.questions[1],id:'historic',question:'曾经公开的额外练习题'};
 first.questions.push({...open});
 second.questions.push({...open,id:'private-copy',practice:false});
 const ids=await replaceRoster(pool,data);
 const past={...open,id:'old-version',question:'旧快照中的题面'};
 await pool.query(`INSERT INTO teaching.quiz_attempts
  (id,course_id,student_id,question_id,version,revision,question,options,selected,correct,explanation,point)
  VALUES (gen_random_uuid(),$1,'S001',$2,1,1,$3,$4,0,0,'解析','知识点')`,
  [ids.get(first.externalId),past.id,past.question,JSON.stringify(past.options)]);
 await migrate(pool);
 const copy=structuredClone(data);
 copy.revision++;
 copy.courses[1].questions.push({...past,id:'from-attempt',practice:false});
 await assert.rejects(replaceRoster(pool,copy),status(409));
 const report=await preflightQuestionBank(pool,iss);
 assert.ok(report.issues.some(i=>i.level==='review'&&i.reason.includes('用途交叉')));
 data.revision++;
 data.accounts.find(a=>a.id==='T002').enabled=false;
 await replaceRoster(pool,data);
 assert.equal((await pool.query("SELECT enabled FROM teaching.accounts WHERE id='T002'")).rows[0].enabled,false);
 data.revision++;
 first.questions.at(-1).enabled=false;
 second.questions.at(-1).enabled=false;
 await replaceRoster(pool,data);
 data.revision++;
 second.questions.at(-1).enabled=true;
 await assert.rejects(replaceRoster(pool,data),status(409));
 second.questions.pop();
 first.groupId='独立组';
 await replaceRoster(pool,data);
 data.revision++;
 second.questions.push({...open,id:'another-copy',practice:false});
 const again=await preflightQuestionBank(pool,iss,data);
 assert.ok(again.issues.some(i=>i.level==='blocked'&&i.id==='another-copy'&&i.reason.includes('用途交叉')));
 await assert.rejects(replaceRoster(pool,data),status(409));
 second.questions.pop();
 first.questions.push({...open,id:'new-group-only',question:'调组后才开放的题目'});
 second.questions.push({...open,id:'other-group',question:'调组后才开放的题目',practice:false});
 await replaceRoster(pool,data);
});
