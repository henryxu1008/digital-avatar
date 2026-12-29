import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {setLimit} from '../server/teaching/ai-limits.ts';
import {migrate} from '../server/teaching/db.ts';
import {env,memory,request} from './managed-skill-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';

const provider='阿里云百炼（北京）',model='wan2.7-t2v',task='video-generation';
const wallet='wallet:units:T001',hold='skill:hold:T001';
const succeeded=()=>Response.json({output:{task_status:'SUCCEEDED',
 video_url:'https://result.oss-cn-beijing.aliyuncs.com/a.mp4'},usage:{output_video_duration:4}});

async function fixture(t,pool){
 const {db,data}=memory();
 data.set(wallet,'1000000');data.set('wallet:units:T002','1000000');
 let starts=0,polls=0;
 const fetcher=async url=>{
  if(url.endsWith('/video-synthesis')){starts++;return fixtureState.submit()}
  if(url.endsWith('/tasks/task-123')){polls++;return fixtureState.poll()}
  assert.equal(url,'https://result.oss-cn-beijing.aliyuncs.com/a.mp4');
  return new Response(Buffer.from([0,0,0,20,102,116,121,112,109,112,52,50]));
 };
 const gateway=createSkillGateway({env:pool?{...env,TEACHING_DATABASE_URL:'test-only'}:env,
  redis:db,teachingPool:()=>pool,fetcher});
 t.after(()=>gateway.close());
 const admin=body=>gateway(request('管理端','A001',body,['models:manage']));
 assert.equal((await admin({action:'provider-save',owner:'A001',provider,apiKey:'fake',workspace:'workspace123'})).status,200);
 assert.equal((await admin({action:'platform-bailian-media-sync',models:[{id:1,provider,name:model,task,rate:'2'}]})).status,200);
 const id=randomUUID();
 const fixtureState={
  data,get starts(){return starts},get polls(){return polls},
  submit:()=>Response.json({output:{task_id:'task-123'}}),
  poll:()=>Response.json({output:{task_status:'RUNNING'}}),
  send:(operation,sub='T001',requestId=id)=>gateway(request('教师端',sub,
   {action:'managed-bailian-media',operation,modelId:1,task,prompt:'课程示例',units:5,id:requestId}))
 };
 return fixtureState;
}

test('media polling preserves a hold on transient errors, settles once and releases on provider failure',async t=>{
 const f=await fixture(t);
 assert.deepEqual((await f.send('start')).body,{pending:true});
 const original=f.data.get(hold);
 assert.ok(original);
 assert.deepEqual((await f.send('start')).body,{pending:true});
 assert.deepEqual((await f.send('poll')).body,{pending:true});
 for(const transient of [()=>{throw Error('offline')},()=>new Response(null,{status:503}),()=>Response.json({})]){
  f.poll=transient;
  assert.equal((await f.send('poll')).status,502);
  assert.equal(f.data.get(hold),original);
 }
 f.poll=succeeded;
 assert.equal((await f.send('poll')).body.points,8);
 assert.equal((await f.send('poll')).body.points,8);
 assert.equal((await f.send('start')).body.points,8);
 assert.equal(f.data.has(hold),false);
 assert.equal(f.data.get(wallet),'920000');
 assert.deepEqual([f.starts,f.polls],[1,5]);
 const id=randomUUID();
 assert.equal((await f.send('start','T001',id)).status,200);
 f.poll=()=>Response.json({output:{task_status:'FAILED'}});
 assert.equal((await f.send('poll','T001',id)).status,502);
 assert.equal(f.data.has(hold),false);
 assert.equal(f.data.get(wallet),'920000');
});

test('PostgreSQL keeps one media dispatch leased across polls and associates settlement with the original attempt',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 await setLimit(pool,env.SKILL_SESSION_ISSUER,{scope:'model',subject:model,concurrency:1});
 const f=await fixture(t,pool);
 const rows=async()=> (await pool.query(`SELECT invocation_id,outcome,http_status,issues,receipt_confirmed,
  lease_until-started_at BETWEEN interval '20 minutes' AND interval '23 minutes' AS bounded
  FROM teaching.studio_provider_calls WHERE channel='media' ORDER BY started_at`)).rows;
 assert.equal((await f.send('start')).status,200);
 const [first]=await rows();
 assert.equal(first.outcome,'dispatched');
 assert.equal(first.bounded,true);
 assert.equal((await f.send('start','T002')).status,429);
 assert.deepEqual((await f.send('poll')).body,{pending:true});
 f.poll=()=>new Response(null,{status:503});
 assert.equal((await f.send('poll')).status,502);
 assert.deepEqual(await rows(),[{...first,http_status:503,issues:['media-poll-http-error']}]);
 assert.equal((await f.send('start','T002')).status,429);
 f.poll=succeeded;
 assert.equal((await f.send('poll')).body.points,8);
 assert.equal((await f.send('poll')).body.points,8);
 assert.deepEqual(await rows(),[{...first,outcome:'validated',http_status:200,receipt_confirmed:true}]);
 assert.deepEqual((await pool.query('SELECT invocation_id,state,units FROM teaching.ai_settlements')).rows,
  [{invocation_id:first.invocation_id,state:'confirmed',units:'80000'}]);
 assert.equal(f.starts,1);
 assert.equal((await f.send('start','T002')).status,200);
 f.poll=()=>Response.json({output:{task_status:'FAILED'}});
 assert.equal((await f.send('poll','T002')).status,502);
 assert.equal((await rows())[1].outcome,'rejected');
 for(const [submit,outcome,status] of [
  [()=>new Response(null,{status:429}),'http-error',429],
  [()=>Response.json({}),'invalid-response',200],
  [()=>{throw Error('offline')},'network',null]
 ]){
  f.submit=submit;
  assert.equal((await f.send('start','T001',randomUUID())).status,502);
  const row=(await rows()).at(-1);
  assert.deepEqual([row.outcome,row.http_status],[outcome,status]);
 }
 assert.equal(f.data.get(wallet),'920000');
});
