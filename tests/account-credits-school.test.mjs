import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createAccountCredits} from '../server/account-credits.mjs';
import {inSchoolRequest} from '../server/school-request.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession,endSchoolSession,readSchoolSession} from '../server/teaching/school-sessions.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {contend,teachingDatabase} from './teaching-postgres.mjs';

function school(revision){
 const data=teachingSnapshot(revision);
 for(const account of data.accounts)account.oidcSubject='school-'+account.id;
 return data;
}
const status=code=>error=>error.status===code;

test('school transfers authorize the current teaching class and reconcile lost responses without a second debit',async t=>{
 const {pool}=await teachingDatabase(t);
 const redis=await teachingTestWallet(t);
 const data=school(1),iss=data.iss,env={PLATFORM_ORIGIN:iss,SCHOOL_OIDC_ISSUER:'https://school-id.test'};
 await migrate(pool);
 const [first,second]=(await replaceRoster(pool,data)).values();
 let dispatches=0;
 const handle=createAccountCredits({env,teachingPool:async()=>pool,redis:async command=>{
  if(command[0]==='EVAL'){
   // A concurrent directory import or logout cannot pass its lock until
   // the already admitted transfer has returned from Redis.
   await assert.rejects(pool.query('SELECT iss FROM teaching.schools WHERE iss=$1 FOR UPDATE NOWAIT',[iss]),
    error=>error.code==='55P03');
   dispatches++;
  }
  return redis(command);
 }});
 const send=(actor,body)=>inSchoolRequest(env,actor,()=>handle({method:'POST',headers:{origin:iss}},body));
 const login=async name=>(await createSchoolSession(pool,iss,'school-'+name,600)).sessionId;
 const session=await login('T001'),read=()=>readSchoolSession(pool,iss,session);
 const teacher=await read(),other=await readSchoolSession(pool,iss,await login('T002'));
 assert.deepEqual(teacher.courseIds,[first,second]);
 assert.equal(teacher.creditStudentIds,undefined);
 const transfer={action:'transfer',actorId:'T001',id:randomUUID(),courseId:first,rosterVersion:1,ids:['S001','S002'],amount:1.25};
 const check={...transfer,action:'transfer-status'};
 await redis(['SET','wallet:units:T001',100000]);
 await redis(['SET','wallet:units:T002',100000]);
 assert.equal((await send(teacher,transfer)).applied,true);
 assert.equal((await send(await read(),transfer)).applied,false);
 assert.equal((await send(teacher,check)).confirmed,true);
 await assert.rejects(send(teacher,{...transfer,amount:2}),status(409));
 await assert.rejects(send(teacher,{...check,amount:2}),status(409));
 await assert.rejects(send(teacher,{...transfer,courseId:undefined}),status(400));
 await assert.rejects(send(teacher,{...transfer,rosterVersion:undefined}),status(400));
 // The first teacher also teaches S003, but only in another class.
 const fresh={...transfer,id:randomUUID()};
 await assert.rejects(send(teacher,{...fresh,ids:['S003','S001']}),status(403));
 await assert.rejects(send(other,{...fresh,actorId:'T002',courseId:second,ids:['S003']}),status(403));
 await assert.rejects(send(teacher,{...fresh,ids:['T002']}),status(403));
 await assert.rejects(send(await readSchoolSession(pool,iss,await login('S001')),{...fresh,actorId:'S001',ids:['S002']}),status(403));
 assert.equal((await send(teacher,{...fresh,action:'transfer-status'})).confirmed,false);

 const attempts=await Promise.all([send(teacher,fresh),send(await read(),{...fresh,ids:[...fresh.ids].reverse()})]);
 assert.deepEqual(attempts.map(r=>r.applied).sort(),[false,true]);
 const beforeMove=dispatches;
 assert.ok(beforeMove>0);
 // Stall the original teacher after session admission, then commit a roster
 // change. Replaying a browser-supplied list cannot authorize a new transfer.
 const moved=school(2);
 moved.classes[0].studentIds=['S002'];
 moved.classes[1].studentIds.push('S001');
 await replaceRoster(pool,moved);
 const next={...transfer,id:randomUUID(),rosterVersion:2};
 await assert.rejects(send(teacher,{...next,creditStudentIds:next.ids}),status(403));
 await assert.rejects(send(teacher,{...next,ids:['S002'],rosterVersion:1}),status(409));
 await assert.rejects(send(await read(),next),status(403));
 assert.equal((await send(await read(),check)).confirmed,true);
 await assert.rejects(send(teacher,transfer),status(403));

 // A logout committed during admission must win even if the old account
 // still teaches the same class and the body still matches the roster.
 await endSchoolSession(pool,iss,session);
 await assert.rejects(send(teacher,{...next,ids:['S002']}),status(401));
 const current=await readSchoolSession(pool,iss,await login('T001'));
 const [denied]=await contend(pool,'SELECT iss FROM teaching.schools FOR UPDATE',[
  ()=>send(current,{...next,ids:['S002']}).then(()=>0,e=>e.status),
 ],async client=>{
  await client.query("DELETE FROM teaching.course_teachers WHERE teacher_id='T001' AND course_id=$1",[first]);
 });
 assert.equal(denied,403);
 await assert.rejects(send(current,check),status(403));
 assert.equal(dispatches,beforeMove);
 assert.deepEqual(await redis(['MGET',...['T001','T002','S001','S002','S003'].map(id=>'wallet:units:'+id)]),
  ['50000','100000','25000','25000',null]);
 assert.equal(await redis(['LLEN','account:ledger:T001']),2);
 assert.equal(await redis(['GET','account:grant:T001:'+next.id]),null);
});
