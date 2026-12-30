import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {teachingTestServer,experimentSnapshot} from './teaching-test-server.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';
import {matchesReceipt} from '../src/remote-teaching/client.ts';
import {scheduleCommand,schoolRun,experimentChange} from '../src/school-experiments.ts';

test('upstream experiment batch is atomic, checks both rosters and reconciles on another device',async t=>{
 const {request,restart,courseId,otherCourseId,pool}=await teachingTestServer(t,{browser:false,experiments:true});
 const {data:me}=await request('T001','/me?workspace=upstream');
 const listing=async(actor,course)=> (await request(actor,experimentBase(course))).data;
 const first=await listing('T001',courseId),project=first.templates.find(x=>x.id==='E01');
 const job={id:randomUUID(),courseId,dueDate:new Date(Date.now()+86400000*5).toISOString().slice(0,10)};
 const command=scheduleCommand(me,{...project,remote:project,source:courseId},job,
  [{courseId,studentId:'S001'},{courseId:otherCourseId,studentId:'S003'}]);
 const key=randomUUID();
 const send=(body=command.body,user='T001',id=key)=>request(user,experimentBase(courseId)+experimentPaths.expAssign,{body,key:id});
 assert.equal((await send({...command.body,additional:[{...command.body.additional[0],rosterVersion:119}]})).status,409);
 assert.equal((await listing('S001',courseId)).total,0);
 assert.equal((await send(command.body,'T002')).status,404);
 const result=await Promise.all([send(),send()]);
 assert.deepEqual(result.map(r=>r.status),[200,200]);
 assert.deepEqual(result[0].data,result[1].data);
 assert.ok(matchesReceipt(result[0].data,{id:key,command},{courseId}));
 await restart();
 const url='/receipts/'+key;
 assert.deepEqual((await request('T001',url)).data,result[0].data);
 assert.equal((await listing('S001',courseId)).total,1);
 assert.equal((await listing('S002',courseId)).total,0);
 const row=(await listing('S003',otherCourseId)).items[0];
 const item=async()=>(await request('S003',experimentBase(otherCourseId)+'/runs/'+row.id)).data;
 const start=await item(),old=schoolRun(start,start);
 const change=await experimentChange({school:{},experimentRuns:[old]},{experimentRuns:[{...old,status:'进行中'}]});
 const execute=(cmd,id=randomUUID())=>request('S003',experimentBase(otherCourseId)+experimentPaths[cmd.kind],{body:cmd.body,key:id});
 assert.equal((await execute(change)).status,200);
 assert.equal((await execute(change)).status,409);
 const next=await item(),active=schoolRun(next,next);
 const submit=await experimentChange({school:{},experimentRuns:[active]},{experimentRuns:[{...active,status:'待验收',result:'学生实验成果'}]});
 const submission=randomUUID();
 await execute(submit,submission);
 assert.equal((await execute(submit,submission)).status,200);
 assert.equal((await item()).submissions.length,1);
 const roster=experimentSnapshot(2);
 roster.classes[1].teacherIds=['T002'];roster.courses[1].teacherIds=['T002'];
 await replaceRoster(pool,roster);
 assert.equal((await request('T001',url)).status,404);
 assert.equal((await send()).status,404);
});

test('one teacher claim and one reward across two classrooms, even when both pass together',async t=>{
 const {request,courseId,otherCourseId,pool}=await teachingTestServer(t,{browser:false,experiments:true});
 const post=(who,course,kind,body,key=randomUUID())=>request(who,experimentBase(course)+experimentPaths[kind],{key,body});
 async function ok(...args){
  const res=await post(...args);
  assert.equal(res.status,200,JSON.stringify(res.data));
  return res.data;
 }
 const template={title:'跨班共享项目',templateId:randomUUID(),guide:'提交报告',acceptance:'报告有结论',references:'',
  expectedRevision:0,enabled:false,lifecycle:'草稿',claimLimit:1,studentsPerTeacher:1,teacherRewardPoints:7,rewardPoints:2};
 const listing=async(who,id)=>(await request(who,experimentBase(id))).data;
 await ok('A001',courseId,'expTemplate',template);
 assert.equal((await listing('T001',courseId)).templates.some(r=>r.id===template.templateId),false);
 const publish={...template,expectedRevision:1,lifecycle:'已发布',enabled:true};
 await ok('A001',courseId,'expTemplate',publish);
 const assignment={assignmentId:randomUUID(),templateId:template.templateId,templateVersion:2,rosterVersion:1,
  dueAt:new Date(Date.now()+86400000).toISOString(),studentIds:['S001'],
  additional:[{courseId:otherCourseId,assignmentId:randomUUID(),rosterVersion:1,studentIds:['S003']}]};
 assert.equal((await post('T001',courseId,'expAssign',assignment)).status,409);
 await ok('A001',courseId,'expTemplate',{...publish,expectedRevision:2,studentsPerTeacher:2});
 const history=(await listing('A001',courseId)).templates.find(r=>r.id===template.templateId);
 assert.deepEqual(history.versions.map(v=>v.studentsPerTeacher),[1,2]);
 await ok('T001',courseId,'expAssign',{...assignment,templateVersion:3});
 assert.equal((await listing('T001',courseId)).templates.find(r=>r.id===template.templateId).claims,1);
 const finals=[];
 for(const [id,who] of [[courseId,'S001'],[otherCourseId,'S003']]){
  const {items:[{id:runId}]}=await listing(who,id);
  await ok(who,id,'expStart',{runId,expectedRevision:1});
  await ok(who,id,'expSubmit',{runId,expectedRevision:2,result:'报告有结论',attachments:[],evidence:[]});
  const approval={runId,submissionVersion:1,passed:true,feedback:'已经核实'};
  await ok('T001',id,'expReview',{...approval,expectedRevision:3});
  const key=randomUUID();
  finals.push(()=>ok('A001',id,'expFinalize',{...approval,expectedRevision:4},key));
 }
 assert.deepEqual(await Promise.all(finals.map(f=>f())),await Promise.all(finals.map(f=>f())));
 const {rows}=await pool.query("SELECT recipient_id,points::float8 AS amount FROM teaching.experiment_rewards ORDER BY recipient_id");
 assert.deepEqual(rows,[{recipient_id:'S001',amount:2},{recipient_id:'S003',amount:2},{recipient_id:'T001',amount:7}]);
});
