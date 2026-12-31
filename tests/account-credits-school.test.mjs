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

test('original course grant flow posts all classes once, recovers across devices and rechecks class access',async t=>{
 const {walletClient}=await import('../server/wallet-transactions.mjs');
 const {auditWallet}=await import('../server/wallet-audit.mjs');
 const {initializeScript}=await import('../server/wallet-scripts.mjs');
 const {pool}=await teachingDatabase(t),redis=await teachingTestWallet(t);
 await migrate(pool);
 const data=school(1),iss=data.iss,env={PLATFORM_ORIGIN:iss,SCHOOL_OIDC_ISSUER:'https://school-id.test'};
 const [first,second]=(await replaceRoster(pool,data)).values();
 const db=walletClient({issuer:iss,pool,redis});
 const initial={id:'initialize:T001',actor:'A001',accountId:'T001',units:100000,kind:'initialize',time:new Date().toISOString()};
 await db(['EVAL',initializeScript,6,'wallet:units:T001','skill:hold:T001','skill:usage:T001','voice:usage:T001',
  'payment:ledger:T001','account:ledger:T001',initial.units,JSON.stringify(initial)]);
 const client=async(name,execute=db)=>{
  const session=(await createSchoolSession(pool,iss,'school-'+name,600)).sessionId;
  const handle=createAccountCredits({env,teachingPool:async()=>pool,redis:execute});
  const actor=await readSchoolSession(pool,iss,session);
  return Object.assign(body=>inSchoolRequest(env,actor,()=>handle({method:'POST',headers:{origin:iss}},{actorId:name,...body})),{session});
 };
 let drop=true;
 const a=await client('T001',walletClient({issuer:iss,pool,redis:async cmd=>{
  const result=await redis(cmd);
  if(drop&&cmd[0]==='EVAL'&&cmd[1].includes('account-credit-transfer')){drop=false;throw Error('reply lost')}
  return result;
 }}));
 const b=await client('T001'),s=await client('S001');
 const batch={action:'course-transfer',previous:null,id:randomUUID(),amount:1.5,batches:[
  {courseId:first,rosterVersion:1,ids:['S002','S001']},{courseId:second,rosterVersion:1,ids:['S003']}]};
 const history={action:'course-receipts'};
 assert.deepEqual((await a(history)).records,[]);
 await assert.rejects(s(history),status(403));
 await assert.rejects(s(batch),status(403));
 await assert.rejects(b({...batch,batches:[...batch.batches,batch.batches[0]]}),status(400));
 await assert.rejects(b({...batch,batches:[batch.batches[0],{...batch.batches[1],ids:['S002']}]}),status(400));
 await assert.rejects(b({...batch,batches:[batch.batches[0],{...batch.batches[1],rosterVersion:2}]}),status(409));
 await assert.rejects(b({...batch,batches:[batch.batches[0],{...batch.batches[1],ids:['S001','S003']}] }),status(400));
 await assert.rejects(b({...batch,batches:[{...batch.batches[0],ids:['S001']},{...batch.batches[1],ids:['S002']}] }),status(403));
 assert.equal(await redis(['GET','wallet:units:T001']),'100000');
 await assert.rejects(a(batch),/reply lost/);
 const after=await b(history);
 assert.equal(after.revision,batch.id);assert.equal(after.unseen,true);
 assert.deepEqual(after.records.map(r=>[r.courseId,r.amount,r.ids]),[[second,1.5,['S003']],[first,3,['S001','S002']]]);
 assert.deepEqual(await db.recover(),{checked:1,pending:0});
 const replay=await b(batch);
 assert.equal(replay.applied,false);assert.equal(replay.count,3);assert.equal(replay.receipts.length,2);
 await assert.rejects(b({...batch,amount:1}),status(409));
 const next={...batch,id:randomUUID(),previous:batch.id,amount:1};
 await assert.rejects(b(next),status(409));
 assert.equal((await b({...history,seen:batch.id})).unseen,false);
 const calls=await Promise.allSettled([a(next),b({...next,id:randomUUID()})]);
 assert.equal(calls.filter(r=>r.status==='fulfilled'&&r.value.applied).length,1);
 assert.equal(calls.find(r=>r.status==='rejected').reason.status,409);
 const state=await a(history);
 assert.equal(state.records.length,4);
 await a({...history,seen:state.revision});
 assert.equal(await redis(['GET','wallet:units:T001']),'25000');
 await assert.rejects(b({...next,id:randomUUID(),previous:state.revision,amount:10}),status(402));
 assert.equal((await b(history)).revision,state.revision);
 for(const id of ['S001','S002','S003'])assert.equal(await redis(['GET','wallet:units:'+id]),'25000');
 const ledger=await s({action:'ledger',accountId:'S001',paged:true});
 assert.deepEqual(ledger.entries.map(e=>[e.reason,e.courseId]),[['教师发放',first],['教师发放',first]]);
 assert.deepEqual((await auditWallet(redis,{issuer:iss})).issues,[]);
 const rows=await pool.query("SELECT account_id, course_id FROM teaching.wallet_entries WHERE account_id LIKE 'S%' ORDER BY account_id");
 assert.deepEqual(rows.rows.map(r=>r.course_id),[first,first,first,first,second,second]);
 const moved=school(2);
 moved.classes[0].studentIds=['S002'];moved.classes[1].studentIds.push('S001');
 await replaceRoster(pool,moved);
 const authorized=await client('T001');
 assert.deepEqual((await authorized(history)).records.find(r=>r.courseId===first).ids,['S002']);
 await assert.rejects(authorized({...next,id:randomUUID(),previous:state.revision}),status(409));
 await endSchoolSession(pool,iss,authorized.session);
 await assert.rejects(authorized(history),status(401));
 await assert.rejects(authorized(batch),status(401));
 assert.equal(await redis(['GET','wallet:units:T001']),'25000');
});

test('school finance pages use current roles, encrypted code inventory, stable histories and immutable audit reviews',async t=>{
 const {pool}=await teachingDatabase(t),db=await teachingTestWallet(t);
 await migrate(pool);
 const data=school(1),iss=data.iss,env={PLATFORM_ORIGIN:iss,SCHOOL_OIDC_ISSUER:'https://school-id.test',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()};
 data.accounts.push({id:'A001',name:'财务',role:'管理端',enabled:true,oidcSubject:'school-A001',oidcPermissions:['credits:manage']});
 await replaceRoster(pool,data);
 const handle=createAccountCredits({env,redis:db,teachingPool:async()=>pool});
 const client=async id=>{
  const session=(await createSchoolSession(pool,iss,'school-'+id,600)).sessionId;
  const actor=await readSchoolSession(pool,iss,session);
  return Object.assign(body=>inSchoolRequest(env,actor,()=>handle({method:'POST',headers:{origin:iss}},{actorId:id,...body})),{session});
 };
 const a=await client('A001'),b=await client('A001'),s=await client('S001');
 const query={action:'credit-directory',role:'学生端',term:'S00',page:1};
 assert.deepEqual((await a(query)).rows.map(r=>r.id),['S001','S002','S003']);
 await assert.rejects(s(query),status(403));
 await assert.rejects(b({action:'ledger',accountId:'unbound'}),status(403));
 await assert.rejects(b({action:'grant',id:'invalid',ids:['unbound'],amount:1}),status(403));
 const roster=await a({...query,allocation:true});
 assert.ok(roster.members.some(m=>m.account==='S001'));
 assert.equal((await b({action:'credit-grants',automatic:true})).rows.length,0);
 const grant={action:'grant',id:randomUUID(),ids:['S002','S003'],amount:1,role:'学生端',previous:0};
 const pair=await Promise.all([a(grant),b(grant)]);
 assert.deepEqual(pair.map(x=>x.applied).sort(),[false,true]);
 await assert.rejects(b({...grant,id:randomUUID()}),status(409));
 await assert.rejects(b({...grant,amount:2}),status(409));
 const grants=await b({action:'credit-grants'});
 assert.equal(grants.revision,1);
 assert.deepEqual(grants.records.map(r=>r.ids),[grant.ids]);
 assert.equal(await db(['GET','wallet:units:S002']),'10000');
 const code='REDEEM-P0',list={action:'code-list'};
 await a({action:'code-create',code,kind:'订阅',amount:7,limit:1,expiresAt:new Date(Date.now()+900000).toISOString()});
 const [record]=(await b(list)).codes;
 assert.equal(record.code,code);assert.equal(record.kind,'订阅');assert.equal(record.uses,0);
 const [key]=await db(['KEYS','account:code:*']);
 assert.ok(!(await db(['GET',key])).includes(code));
 await assert.rejects(s(list),status(403));
 const pause={action:'code-toggle',code,enabled:false,version:record.version};
 await a(pause);
 await assert.rejects(b(pause),status(409));
 await assert.rejects(s({action:'code-lookup',code}),status(409));
 await b({...pause,enabled:true,version:record.version+1});
 const redeem={action:'code-redeem',code};
 const tries=await Promise.allSettled([s(redeem),s(redeem)]);
 assert.equal(tries.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await (await client('S001'))({action:'code-receipt',code})).redeemed,true);
 assert.equal((await a(list)).codes[0].uses,1);
 assert.equal(await db(['GET','wallet:units:S001']),'70000');
 const rows=Array.from({length:201},(_,i)=>JSON.stringify({id:'ledger-'+i,accountId:'S001',units:1,time:new Date(2026,1,1,0,0,i).toISOString(),kind:'grant'}));
 await db(['LPUSH','account:ledger:S001',...rows]);
 const ledger={action:'ledger',accountId:'S001',paged:true};
 const first=await s(ledger);
 assert.equal(first.entries.length,200);
 await db(['LPUSH','account:ledger:S001',JSON.stringify({...JSON.parse(rows[0]),id:'new'})]);
 const second=await s({...ledger,before:first.next});
 assert.equal(second.next,null);
 assert.equal(new Set([...first.entries,...second.entries].map(r=>r.id)).size,202);
 assert.ok(!second.entries.some(r=>r.id==='new'));
 const audit={action:'credit-differences',page:1};
 await assert.rejects(a(audit),status(409));
 async function report(){
  const wallet={accounts:[{accountId:'S001',expectedUnits:20000,unexplainedUnits:10000}]};
  await pool.query('INSERT INTO teaching.wallet_audits(iss,run_id,ok,block_all,blocked_accounts,report) VALUES($1,$2,false,false,$3,$4)',[iss,randomUUID(),['S001'],{wallet}]);
 }
 await report();
 const [diff]=(await a(audit)).rows;
 assert.equal(diff.difference,-1);
 const note={action:'review-difference',ownerId:diff.ownerId,fingerprint:diff.fingerprint,reason:'待核对'};
 await assert.rejects(s(note),status(403));
 await a(note);await b(note);
 assert.equal((await b(audit)).rows[0].review.reason,note.reason);
 await assert.rejects(b({...note,reason:'冲突'}),status(409));
 await report();
 await assert.rejects(b(note),status(409));
 await endSchoolSession(pool,iss,b.session);
 await assert.rejects(b(list),status(401));
 await assert.rejects(b(query),status(401));
 assert.equal(await db(['GET','wallet:units:S001']),'70000');
});
