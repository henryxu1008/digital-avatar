import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {migrate,account,identityCourses,snapshot} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {me} from '../server/teaching/read.ts';
import {meSchema} from '../shared/teaching-api.ts';

// Use the pre-P6 roster and intervention reads as the reference, including
// duplicate and stale course grants. Count actual PG calls on both paths.
async function reference(pool,a){
 return snapshot(pool,async c=>{
  const {name}=await account(c,a);
  const courses=await identityCourses(c,a);
  const {rows}=await c.query(`SELECT course_id,count(*)::int AS amount FROM teaching.interventions
   WHERE student_id=$1 AND course_id=ANY($2::int[]) AND feedback_at IS NULL
   GROUP BY course_id`,[a.sub,courses.map(course=>course.course_id)]);
  const counts=new Map(rows.map(row=>[row.course_id,row.amount]));
  return {school:a.iss,userId:a.sub,name,role:a.role,courses:courses.map(row=>({
   id:row.course_id,name:row.name,className:row.class_name,term:row.term,groupId:row.group_id,phase:row.phase,
   rosterVersion:row.roster_version,bankVersion:row.bank_version,pendingInterventions:counts.get(row.course_id)??0,questions:[]
  }))};
 });
}

test('P6 student identity uses one PG statement and rechecks the live roster on every request',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot();
 const {iss}=roster,sub='S001';
 roster.classes[1].studentIds.push(sub);
 const [one,two]=(await replaceRoster(pool,roster)).values();
 const other={...teachingSnapshot(),iss:'https://other.test'};
 const [foreign]=(await replaceRoster(pool,other)).values();
 const a={iss,sub,role:'学生端',courseIds:[two,foreign,one,one]};
 for(const [id,student,finished] of [[one,sub,false],[one,sub,true],[two,sub,false],[two,sub,false],[one,'S002',false],[foreign,sub,false]]){
  await pool.query(`WITH batch AS (
   INSERT INTO teaching.intervention_batches(id,course_id,teacher_id,whole_class,kind,message)
   VALUES ($1,$2,'T001',false,'定向答疑','练习') RETURNING id,course_id
  ) INSERT INTO teaching.interventions(id,course_id,batch_id,student_id,accepted_at,learned_at,feedback,feedback_at)
   SELECT $3,course_id,id,$4,now(),now(),CASE WHEN $5 THEN '完成' END,CASE WHEN $5 THEN now() END FROM batch`,
  [randomUUID(),id,randomUUID(),student,finished]);
 }
 let calls=0;
 const query=target=>(...args)=>{calls++;return target.query(...args)};
 const measured={query:query(pool),async connect(){
  const client=await pool.connect();
  return {query:query(client),release:discard=>client.release(discard)};
 }};
 const expected=await reference(measured,a);
 assert.equal(calls,6);
 assert.deepEqual(expected.courses.map(c=>[c.id,c.pendingInterventions]),[[one,1],[two,2]]);
 calls=0;
 const profiles=await Promise.all(Array.from({length:500},()=>me(measured,a)));
 assert.equal(calls,profiles.length);
 for(const profile of profiles)assert.deepEqual(meSchema.parse(profile),expected);
 assert.deepEqual((await me(pool,{...a,courseIds:[two]})).courses,[expected.courses[1]]);
 assert.deepEqual((await me(pool,{...a,courseIds:[]})).courses,[]);
 assert.deepEqual((await me(pool,{...a,courseIds:[foreign]})).courses,[]);
 assert.equal((await me(pool,{...a,iss:other.iss})).courses[0].id,foreign);
 await assert.rejects(me(pool,{...a,sub:'T001'}),{status:404});
 const teacher=await me(pool,{...a,role:'教师端',sub:'T001'});
 assert.deepEqual(teacher.courses.map(c=>c.questions.map(q=>q.id)),[['q1'],['q1']]);
 roster.revision++;
 roster.classes[0].studentIds=['S002'];
 roster.courses[1].linked=false;
 await replaceRoster(pool,roster);
 assert.deepEqual((await me(pool,a)).courses,[]);
 roster.revision++;
 roster.accounts.find(row=>row.id===sub).enabled=false;
 await replaceRoster(pool,roster);
 await assert.rejects(me(pool,a),{status:404});
 t.diagnostic('500 student reads, 500 PG statements; reference profile uses 6 statements per read.');
});
