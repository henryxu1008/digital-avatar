import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {migrate,snapshot,authorizeCourse} from '../server/teaching/db.ts';
import {dailyTrend,studentTotals,timeline} from '../server/teaching/study-events.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {me,listWorks,getWork,study} from '../server/teaching/read.ts';
import {learning,quizHistory} from '../server/teaching/learning-read.ts';
import {execute} from '../server/teaching/commands.ts';

const status=code=>error=>error.status===code;
const actor=(iss,sub,courseIds)=>({iss,sub,courseIds,role:sub.startsWith('T')?'教师端':'学生端'});

test('PostgreSQL teaching migrations and trusted school snapshots',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await t.test('concurrent startup applies each migration once; the documented example imports unchanged',async()=>{
  await Promise.all([migrate(pool),migrate(pool),migrate(pool)]);
  const before=await pool.query('SELECT * FROM teaching.migrations ORDER BY version');
  assert.equal(before.rows[0].version,1);
  await migrate(pool);
  assert.deepEqual((await pool.query('SELECT * FROM teaching.migrations ORDER BY version')).rows,before.rows);
  const path=fileURLToPath(new URL('../docs/teaching-roster.example.json',import.meta.url));
  const example=JSON.parse(await readFile(path,'utf8'));
  const manage=(issuer,...args)=>promisify(execFile)(process.execPath,
   ['--experimental-strip-types',fileURLToPath(new URL('../server/teaching/manage.ts',import.meta.url)),...args],
   {env:{...process.env,TEACHING_DATABASE_URL:connectionString,SKILL_SESSION_ISSUER:issuer}});
  await manage(example.iss,'migrate');
  await assert.rejects(manage('https://another-school.test','roster',path),/issuer does not match/);
  assert.equal((await pool.query('SELECT 1 FROM teaching.schools')).rowCount,0);
  const loaded=JSON.parse((await manage(example.iss,'roster',path)).stdout);
  const ids=await replaceRoster(pool,example);
  assert.deepEqual(loaded.courseIds,Object.fromEntries(ids));
  assert.equal(ids.size,1);
  assert.ok(Number.isSafeInteger(ids.get(example.courses[0].externalId)));
 });

 await t.test('replay preserves IDs; a stale bank entry in the last section rolls back the full import',async()=>{
  const first=teachingSnapshot();
  first.iss='https://versions.test';
  const [ids,replay]=await Promise.all([replaceRoster(pool,first),replaceRoster(pool,first)]);
  assert.deepEqual(ids,replay);
  const teacher=actor(first.iss,'T001',[...ids.values()]);
  const before=await me(pool,teacher);
  const changed=structuredClone(first);
  changed.accounts[0].name='改名后的教师';
  await assert.rejects(replaceRoster(pool,changed),status(409));
  changed.revision=2;
  changed.classes[0].studentIds=['S002'];
  changed.courses[0].questions[0].question='首班修改';
  changed.courses[0].questions[0].version=2;
  changed.courses[1].questions[0].question='末班同版本不同内容';
  await assert.rejects(replaceRoster(pool,changed),status(409));
  assert.deepEqual(await me(pool,teacher),before);
  assert.deepEqual(await replaceRoster(pool,first),ids);
  const id=ids.get(first.courses[0].externalId);
  assert.equal((await study(pool,teacher,id,7)).students.length,2);
  changed.courses[1].questions[0].version=2;
  assert.deepEqual(await replaceRoster(pool,changed),ids);
  await assert.rejects(replaceRoster(pool,first),status(409));
  const newer=await me(pool,teacher);
  assert.equal(newer.name,changed.accounts[0].name);
  assert.deepEqual(newer.courses.map(c=>[c.rosterVersion,c.bankVersion]),[[2,2],[1,2]]);
  assert.equal((await study(pool,teacher,id,7)).students.length,1);
  const invalid=structuredClone(changed);
  invalid.revision=3;
  invalid.classes[1].studentIds=['T001'];
  await assert.rejects(replaceRoster(pool,invalid),status(400));
  invalid.classes[1].studentIds=['S003'];
  invalid.courses[0].questions[0].version=1;
  await assert.rejects(replaceRoster(pool,invalid),status(409));
  assert.deepEqual(await me(pool,teacher),newer);
 });

 await t.test('same external identifiers remain isolated by school and term; membership and assignment are both required',async()=>{
  const school=teachingSnapshot();
  school.iss='https://scope.test';
  school.courses[0].academicYear='2026-2027';
  const other=structuredClone(school);
  other.iss='https://another.test';
  const ids=await replaceRoster(pool,school),foreign=await replaceRoster(pool,other);
  const [first,second]=ids.values();
  const alien=foreign.get(school.courses[0].externalId);
  assert.notEqual(first,alien);
  const all=[first,second,alien];
  const teacher=actor(school.iss,'T001',all),student=actor(school.iss,'S001',all);
  assert.deepEqual((await me(pool,teacher)).courses.map(c=>c.id),[first,second]);
  assert.deepEqual((await me(pool,teacher,true,true)).courses.map(c=>c.academicYear),['2026–2027',undefined]);
  assert.equal((await me(pool,student,true,true)).courses[0].academicYear,'2026–2027');
  assert.deepEqual((await me(pool,student)).courses.map(c=>c.questions),[[]]);
  assert.deepEqual((await me(pool,{...teacher,courseIds:[second]})).courses.map(c=>c.id),[second]);
  await assert.rejects(listWorks(pool,teacher,alien,1,20),status(404));
  await assert.rejects(study(pool,student,second,7),status(404));

  const nextTerm=structuredClone(school);
  nextTerm.revision=2;
  nextTerm.courses[0].term='2027-1';
  await assert.rejects(replaceRoster(pool,nextTerm),status(409));
  nextTerm.courses[0].externalId='new-term-class-1';
  const nextIds=await replaceRoster(pool,nextTerm);
  assert.notEqual(nextIds.get('new-term-class-1'),first);
  await assert.rejects(study(pool,teacher,first,7),status(404));
  const current=nextIds.get('new-term-class-1');
  const renewed={...teacher,courseIds:[...all,current]};
  const visible=(await me(pool,renewed)).courses;
  assert.equal(visible.length,2);
  const currentSection=visible.find(c=>c.id===current);
  assert.equal(currentSection.term,nextTerm.courses[0].term);
  assert.equal(currentSection.groupId,nextTerm.courses[0].groupId);
  nextTerm.revision=3;
  nextTerm.classes[0].teacherIds=['T002']; // still assigned to the course only
  nextTerm.courses[1].teacherIds=[]; // still a member of the class only
  await replaceRoster(pool,nextTerm);
  assert.deepEqual((await me(pool,renewed)).courses,[]);
  await assert.rejects(study(pool,renewed,current,7),status(404));
  await assert.rejects(study(pool,renewed,second,7),status(404));
  const foreignTeacher=actor(other.iss,'T001',[alien]);
  assert.equal((await me(pool,foreignTeacher)).courses.length,1);
  nextTerm.revision=4;
  nextTerm.accounts[0].enabled=false;
  await replaceRoster(pool,nextTerm);
  await assert.rejects(me(pool,renewed),status(404));
  assert.equal((await me(pool,foreignTeacher)).courses.length,1);
 });

 await t.test('resource and FAQ versions are immutable, old attempts stay private and only current labels count',async()=>{
  const data=teachingSnapshot();
  data.iss='https://learning-versions.test';
  const section=data.courses[0],resource=section.resources[0],faq=section.faqs[0],quiz=section.questions[1];
  const courseId=(await replaceRoster(pool,data)).get(section.externalId);
  const student=actor(data.iss,'S001',[courseId]),teacher=actor(data.iss,'T001',[courseId]);
  const learn=()=>learning(pool,student,courseId,1,10);
  const report=()=>study(pool,teacher,courseId,7);
  const run=(kind,body)=>execute(pool,student,randomUUID(),{kind,courseId,body});
  const attempt=(version,expectedRevision,selected)=>run('quiz',{questionId:quiz.id,version,expectedRevision,selected});
  const complete=version=>run('progress',{resourceId:resource.id,version,expectedRevision:0,percent:100});
  await run('ask',{questionId:randomUUID(),question:faq.question});
  await attempt(1,0,1);
  await attempt(1,1,0);
  await complete(1);
  const before=await learn();
  assert.deepEqual((await me(pool,teacher)).courses[0].questions.map(q=>q.id),['q1']);
  assert.deepEqual(before.quizzes.map(q=>q.id),['p1']);
  assert.equal(before.questions[0].answer,faq.answer);
  assert.equal(before.resources[0].percent,100);
  assert.equal(before.quizzes[0].revision,2);
  const scoped=(part,id)=>learning(pool,student,courseId,1,10,id,part);
  const questionId=before.questions[0].id;
  assert.deepEqual(await scoped('questions',questionId),{...before,resources:[],quizzes:[]});
  assert.deepEqual(await scoped('quiz'),{...before,total:0,questions:[],resources:[]});
  assert.deepEqual(await scoped('resources'),{...before,total:0,questions:[],quizzes:[]});
  await assert.rejects(scoped('quiz',questionId),status(400));
  await assert.rejects(scoped('resources',questionId),status(400));
  await assert.rejects(scoped('questions',randomUUID()),status(404));

  data.revision=2;
  section.questions[0].practice=true;
  await assert.rejects(replaceRoster(pool,data),status(409));
  section.questions[0].version=2;
  await assert.rejects(replaceRoster(pool,data),status(409));
  section.questions[0].version=1;
  delete section.questions[0].practice;
  quiz.practice=false;
  await assert.rejects(replaceRoster(pool,data),status(409));
  quiz.version=2;
  await assert.rejects(replaceRoster(pool,data),status(409));
  quiz.version=1;
  quiz.practice=true;
  resource.content='同名资料的新版正文';
  await assert.rejects(replaceRoster(pool,data),status(409));
  resource.version=2;
  faq.answer='新版标准答案';
  await assert.rejects(replaceRoster(pool,data),status(409));
  assert.deepEqual(await learn(),before); // Resource change rolls back with a bad FAQ.
  faq.version=2;
  section.faqs.push({...faq,id:'duplicate',question:'什 么 是 泛 化 能 力?'});
  await assert.rejects(replaceRoster(pool,data),status(400));
  section.faqs.pop();
  quiz.version=2;
  quiz.point='新版知识点';
  await replaceRoster(pool,data);
  const after=await learn();
  assert.equal((await me(pool,teacher)).courses[0].bankVersion,1);
  assert.equal(after.questions[0].answer,before.questions[0].answer);
  assert.deepEqual(after.resources,[{id:resource.id,title:resource.title,version:2,content:resource.content,revision:0,percent:0}]);
  assert.equal(after.quizzes[0].revision,0);
  assert.equal('latest' in after.quizzes[0],false);
  assert.deepEqual((await quizHistory(pool,student,courseId,1,10)).items.map(a=>[a.version,a.selected,a.revision]),[[1,0,2],[1,1,1]]);
  await assert.rejects(attempt(1,2,0),status(409));
  const archived=await report();
  assert.ok(archived.timeline.items.filter(e=>e.kind==='practiced').every(e=>!('point' in e.details)));
  assert.deepEqual([archived.quizAttempts,archived.quizAnswered,archived.quizCorrect,archived.resourcesCompleted],[2,1,1,1]);
  assert.deepEqual(archived.knowledge,[
   {recognized:false,point:'其他自测（未关联课程题库）',answered:1,correct:1,studentCoverage:1}
  ]);

  await complete(2);
  await attempt(2,0,1);
  const current=await report();
  assert.deepEqual([current.quizAttempts,current.quizAnswered,current.quizCorrect,current.resourcesCompleted],[3,1,0,2]);
  assert.deepEqual(current.timeline.items.filter(e=>e.kind==='completed').map(e=>e.details.version),[2,1]);
  assert.deepEqual(current.timeline.items.filter(e=>e.kind==='practiced').map(e=>e.details.correct),[false,true,false]);
  assert.deepEqual(current.timeline.items.filter(e=>e.kind==='practiced').map(e=>e.details.point),[quiz.point,undefined,undefined]);
  assert.deepEqual(current.knowledge,[
   {recognized:true,point:quiz.point,material:quiz.material,answered:1,correct:0,studentCoverage:1}
  ]);
  assert.equal(current.active,1);
  assert.equal(current.trend.reduce((sum,d)=>sum+d.resources,0),2);
  data.revision=3;
  delete section.resources;
  delete section.faqs;
  await replaceRoster(pool,data);
  assert.deepEqual((await learn()).resources,[]);
  await assert.rejects(execute(pool,actor(data.iss,'S002',[courseId]),randomUUID(),{
   kind:'progress',courseId,body:{resourceId:resource.id,version:2,expectedRevision:0,percent:50}
  }),status(409));
  data.revision=4;
  section.resources=[{...resource,version:1,content:before.resources[0].content}];
  await assert.rejects(replaceRoster(pool,data),status(409));
  delete section.resources;
  data.classes[0].studentIds=['S002'];
  await replaceRoster(pool,data);
  const revoked=await report();
  assert.deepEqual([revoked.questions,revoked.quizAttempts,revoked.resourcesCompleted,revoked.active,revoked.lastActivityAt],[0,0,0,0,null]);
  assert.deepEqual(revoked.knowledge,[]);
  assert.ok(revoked.trend.every(d=>!d.active&&!d.resources&&!d.questions&&!d.quizzes));
 });

 await t.test('an intervening submission and an older submission agree across roster metrics and calendar windows',async()=>{
  const data=teachingSnapshot();
  data.iss='https://calendar.test';
  const ids=await replaceRoster(pool,data);
  const courseId=ids.get(data.courses[0].externalId);
  const teacher=actor(data.iss,'T001',[courseId]),student=actor(data.iss,'S001',[courseId]);
  await execute(pool,teacher,randomUUID(),{kind:'batch',body:{
   title:'交卷时窗',targets:[{courseId,rosterVersion:1,bankVersion:1}],
   questions:[{question:'简答题',max:100}]
  }});
  const list=await listWorks(pool,student,courseId,1,10);
  const work=await getWork(pool,student,list.items[0].id);
  // Hold the real reader between BEGIN and its first SELECT. A second real
  // connection commits the work inside that interval, without timers.
  let committed=false;
  const interleaved={
   async connect(){
    const client=await pool.connect();
    return {
     release:discard=>client.release(discard),
     async query(sql,...values){
      const result=await client.query(sql,...values);
      if(/^BEGIN\b/.test(sql)&&!committed){
       await execute(pool,student,randomUUID(),{kind:'submit',workId:work.id,
        body:{expectedRevision:work.revision,answers:{[work.items[0].id]:'我的答案'}}});
       committed=true;
      }
      return result;
     }
    };
   }
  };
  const recent=await study(interleaved,teacher,courseId,7);
  const total=report=>report.trend.reduce((sum,row)=>sum+row.submissions,0);
  assert.ok(committed);
  assert.equal(recent.assigned,2);
  assert.equal(recent.submitted,1);
  assert.equal(total(recent),1);
  assert.ok(Date.parse(recent.students[0].lastSubmittedAt)<=Date.parse(recent.asOf));

  // Age just the timestamp of the submitted work to midnight on a school
  // calendar day. No synthetic work, submission, grade or aggregate is added.
  const {rows:[older]}=await pool.query(`
   UPDATE teaching.works
   SET submitted_at=((statement_timestamp() AT TIME ZONE $2)::date-8)::timestamp AT TIME ZONE $2
   WHERE id=$1 RETURNING submitted_at,to_char(submitted_at AT TIME ZONE $2,'YYYY-MM-DD') AS day`,
   [work.id,data.timeZone]);
  const week=await study(pool,teacher,courseId,7);
  const window=await study(pool,teacher,courseId,7,{range:'window'});
  const fortnight=await study(pool,student,courseId,14,{range:'window'});
  assert.deepEqual(window.trend,week.trend);
  assert.deepEqual(window.students,week.students);
  assert.deepEqual(window.timeline.items.map(e=>e.kind),['assigned','assigned']);
  assert.equal(week.timeline.total,3);
  assert.equal(week.timeline.items.at(-1).schoolTime,older.day+'T00:00:00');
  assert.equal(fortnight.timeline.total,2);
  assert.deepEqual(fortnight.timeline.items.at(-1),week.timeline.items.at(-1));
  assert.equal(week.submitted,1);
  assert.equal(total(week),0);
  assert.equal(week.students[0].lastSubmittedAt,older.submitted_at.toISOString());
  assert.equal(fortnight.assigned,1);
  assert.equal(fortnight.submitted,1);
  assert.equal(fortnight.students.length,1);
  assert.equal(week.active,0);
  assert.equal(week.lastActivityAt,older.submitted_at.toISOString());
  assert.equal(fortnight.active,1);
  assert.deepEqual(fortnight.trend.filter(d=>d.submissions),[
   {date:older.day,submissions:1,questions:0,quizzes:0,resources:0,studies:0,experiments:0,
    experimentSubmissions:0,experimentAccepted:0,active:1}
  ]);
 });

 await t.test('class averages count published works including zero and round once after summing raw score units',async()=>{
  const data=teachingSnapshot();
  data.iss='https://grade-averages.test';
  const courseId=(await replaceRoster(pool,data)).get(data.courses[0].externalId);
  const teacher=actor(data.iss,'T001',[courseId]);
  const send=(who,command)=>execute(pool,who,randomUUID(),command);
  for(const [title,scores] of [['第一次作业',[100,0]],['第二次作业',[0.01,75]]]){
   await send(teacher,{kind:'batch',body:{title,targets:[{courseId,rosterVersion:1,bankVersion:1}],
    questions:[{question:'请说明。',max:100}]}});
   const works=(await listWorks(pool,teacher,courseId,1,10)).items.filter(w=>w.title===title);
   assert.equal(works.length,2);
   for(const work of works){
    const student=actor(data.iss,work.studentId,[courseId]);
    const {id:workId,items}=await getWork(pool,student,work.id);
    const item=items[0].id,awarded=scores[student.sub==='S001'?0:1];
    await send(student,{kind:'submit',workId,body:{expectedRevision:1,answers:{[item]:'说明'}}});
    await send(teacher,{kind:'grade',workId,body:{expectedRevision:2,comment:'',
     grades:{[item]:{awarded,comment:'见评分标准。',releaseAnswer:false}}}});
    if(awarded!==75)await send(teacher,{kind:'publish',workId,body:{expectedRevision:3}});
   }
  }
  const report=await study(pool,teacher,courseId,7);
  assert.deepEqual([report.assigned,report.submitted,report.published,report.average],[4,4,3,33.34]);
  assert.deepEqual(report.students.map(s=>[s.studentId,s.published,s.average]),[['S001',2,50.01],['S002',1,0]]);
  assert.deepEqual(report.timeline.items.filter(e=>e.kind==='published').map(e=>e.score).sort((a,b)=>a-b),[0,0.01,100]);
  assert.equal(report.learningActions,4);
 });

 await t.test('tied attempt timestamps, a future row and a school midnight give the same answer on each page',async()=>{
  const data=teachingSnapshot();
  data.iss='https://boundaries.test';
  data.timeZone='America/New_York';
  const courseId=(await replaceRoster(pool,data)).get(data.courses[0].externalId);
  const student=actor(data.iss,'S001',[courseId]);
  for(const expectedRevision of [0,1,2,3]){
   await execute(pool,student,randomUUID(),{kind:'quiz',courseId,body:{
    questionId:'p1',version:1,expectedRevision,selected:expectedRevision===2?0:1,
   }});
  }
  // One attempt just before the window, two tied on its first midnight,
  // and a future answer. UUID order deliberately disagrees with sequence.
  const {rows}=await pool.query(`
   UPDATE teaching.quiz_attempts SET
    id=CASE WHEN revision=2 THEN 'ffffffff-ffff-4fff-bfff-ffffffffffff'::uuid
            WHEN revision=3 THEN '00000000-0000-4000-8000-000000000000'::uuid ELSE id END,
    created_at=CASE WHEN revision=4 THEN statement_timestamp()+interval '1 day'
     ELSE (((statement_timestamp() AT TIME ZONE $2)::date-6)::timestamp AT TIME ZONE $2)
      -CASE WHEN revision=1 THEN interval '1 microsecond' ELSE interval '0' END END
   WHERE course_id=$1 RETURNING revision,to_char(created_at AT TIME ZONE $2,'YYYY-MM-DD') AS day`,[courseId,data.timeZone]);
  const all=await study(pool,student,courseId,7);
  assert.deepEqual([all.quizAttempts,all.quizCorrect,all.quizAnswered,all.active,all.learningActions],[3,1,1,1,3]);
  assert.deepEqual(all.timeline.items.map(e=>e.details.revision),[3,2,1]);
  assert.equal(all.timeline.items[0].schoolTime,rows.find(r=>r.revision===2).day+'T00:00:00');
  assert.equal(all.timeline.items.at(-1).schoolTime,rows.find(r=>r.revision===1).day+'T23:59:59');
  assert.deepEqual(all.trend.filter(d=>d.quizzes).map(d=>[d.date,d.quizzes,d.active]),
   [[rows.find(r=>r.revision===2).day,2,1]]);
  const options={range:'window',pageSize:1};
  const first=await study(pool,student,courseId,7,options);
  const next=await study(pool,student,courseId,7,{...options,before:first.timeline.next});
  assert.equal(first.timeline.total,2);
  assert.equal(next.timeline.next,undefined);
  assert.deepEqual([...first.timeline.items,...next.timeline.items],all.timeline.items.slice(0,2));
  const month=await study(pool,student,courseId,30,{range:'window'});
  assert.equal(month.trend.length,30);
  assert.equal(month.timeline.total,3);
  assert.deepEqual(month.knowledge,all.knowledge);
 });

 await t.test('both occurrences of the first midnight hour count on a daylight-saving transition',async()=>{
  const data=teachingSnapshot();
  data.iss='https://school-clock.test';
  data.timeZone='America/Havana';
  const courseId=(await replaceRoster(pool,data)).get(data.courses[0].externalId);
  const student=actor(data.iss,'S001',[courseId]);
  for(const expectedRevision of [0,1]){
   await execute(pool,student,randomUUID(),{kind:'quiz',courseId,body:{questionId:'p1',version:1,selected:1,expectedRevision}});
  }
  await pool.query(`UPDATE teaching.quiz_attempts
   SET created_at=timestamptz '2024-11-03 04:30:00+00'+(revision-1)*interval '1 hour' WHERE course_id=$1`,[courseId]);
  await snapshot(pool,async client=>{
   const {timezone}=await authorizeCourse(client,student,courseId,false);
   const scope={courseId,studentId:student.sub,timeZone:timezone,cutoff:'2024-11-09T18:00:00Z',
    query:{days:7,range:'window',pageSize:10},includePrivate:true};
   const [row]=await studentTotals(client,scope);
   const trend=await dailyTrend(client,scope);
   const events=await timeline(client,scope,row.visible);
   assert.deepEqual([row.active,row.visible,trend[0].active,trend[0].quizzes],[true,2,1,2]);
   assert.deepEqual(events.items.map(e=>e.schoolTime),['2024-11-03T00:30:00','2024-11-03T00:30:00']);
   assert.notEqual(events.items[0].occurredAt,events.items[1].occurredAt);
  });
 });
});
