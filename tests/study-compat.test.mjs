import assert from 'node:assert/strict';
import test from 'node:test';
import {studyResponseSchema,studySchema,studySummarySchema} from '../shared/teaching-api.ts';
import {actorKey,TeachingError} from '../src/remote-teaching/client.ts';
import {readReport} from '../src/remote-teaching/study-client.ts';

// Independent specimen of the response before migration 009. Do not create it
// by running the new projection: a shared mistake could otherwise pass both ends.
const student={userId:'S001',role:'学生端',school:'school'};
const teacher={userId:'T001',role:'教师端',school:'school'};
const metrics={assigned:2,submitted:1,published:1,average:0,questions:0,quizAttempts:0,
 quizAnswered:0,quizCorrect:0,resourcesCompleted:0,lastActivityAt:'2026-01-02T10:00:00.000Z'};
const row={...metrics,studentId:student.userId,studentName:'学生甲',lastSubmittedAt:metrics.lastActivityAt};
const summary={
 courseId:1,days:7,active:1,timeZone:'Asia/Shanghai',asOf:'2026-01-07T10:00:00.000Z',...metrics,
 students:[row],knowledge:[],
 trend:Array.from({length:7},(_,index)=>({date:'2026-01-0'+(index+1),submissions:Number(index===1),
  active:Number(index===1),questions:0,quizzes:0,resources:0})),
 interventionEffect:{sent:0,received:0,learned:0,assignedRetests:0,retested:0,feedbackCount:0,
  comparable:0,beforeCorrect:0,afterCorrect:0,improved:0},
};

function client(t,reply){
 const fetch=t.mock.method(globalThis,'fetch',async(path,options)=>{
  const url=new URL(path,'https://school.test');
  assert.equal(url.pathname,'/api/teaching/v1/courses/1/study');
  assert.equal(url.searchParams.get('view'),'timeline');
  assert.equal(url.searchParams.get('pageSize'),'10');
  assert.equal(options.cache,'no-store');
  return reply(url.searchParams,options.headers['X-Teaching-Actor']);
 });
 const read=(me,fields={})=>readReport(1,me,{days:7,range:'all',pages:[],...fields},new AbortController().signal);
 return {read,fetch};
}

test('a client accepts a complete pre-event response without inventing activity or losing a published zero',async t=>{
 assert.equal(studySchema.safeParse(summary).success,false);
 assert.deepEqual(studySummarySchema.parse(summary),summary);
 const {read,fetch}=client(t,(query,key)=>{
  assert.equal(key,actorKey(student));
  assert.equal(query.get('days'),'7');
  return Response.json(summary);
 });
 assert.deepEqual(await read(student),summary);
 assert.equal(fetch.mock.callCount(),1);
});

test('a legacy class report cannot stand in for an individual report, even for a class of one',async t=>{
 const {read}=client(t,(query,key)=>{
  assert.equal(key,actorKey(teacher));
  assert.equal(query.get('studentId'),student.userId);
  return Response.json(summary);
 });
 assert.equal(await read(teacher,{studentId:student.userId}),null);
});

test('summary responses must match the current account, course, student and reporting period',async t=>{
 let value;
 const {read}=client(t,()=>Response.json(value));
 const outside=error=>error instanceof TeachingError&&error.status===404;
 for(const patch of [{days:14},{courseId:2},{students:[]},{students:[{...row,studentId:'S002'}]},
  {students:[row,{...row,studentId:'S002'}]}]){
  value={...summary,...patch};
  await assert.rejects(read(student),outside);
 }
 value=summary;
 await assert.rejects(read(teacher,{studentId:'S002'}),outside);
 await assert.rejects(read(student,{studentId:'S002'}),outside);
});

test('partial timeline payloads and denied or interrupted reads never trigger a broader summary retry',async t=>{
 let respond;
 const {read,fetch}=client(t,()=>respond());
 const damaged=[{...summary,learningActions:1},{...summary,students:[{...row,interventions:{}}]},
  {...summary,trend:summary.trend.map(d=>({...d,experiments:0}))},{...summary,interventionEffect:null}];
 for(const payload of damaged){
  assert.equal(studyResponseSchema.safeParse(payload).success,false);
  respond=()=>Response.json(payload);
  await assert.rejects(read(student),{name:'ZodError'});
 }
 for(const status of [401,403,404,409,503]){
  respond=()=>Response.json({error:'读取失败'},{status});
  await assert.rejects(read(teacher,{studentId:'S001'}),e=>e instanceof TeachingError&&e.status===status);
 }
 respond=()=>{throw new TypeError('offline')};
 await assert.rejects(read(teacher),/offline/);
 assert.equal(fetch.mock.callCount(),damaged.length+6);
});
