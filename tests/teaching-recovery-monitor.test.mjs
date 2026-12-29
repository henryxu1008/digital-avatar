import assert from 'node:assert/strict';
import test from 'node:test';
import {courseChat} from '../server/teaching/course-chat.ts';
import {experimentRewards} from '../server/teaching/experiment-rewards.ts';
import {accountingRecovery} from '../server/teaching/http.ts';

const issuer='https://private-school.test';
const outage=Object.assign(Error('private connection details'),{code:'private-code'});

function capture(t){
 const lines=[];
 for(const level of ['info','warn','error']){
  t.mock.method(console,level,(...args)=>lines.push({level,args}));
 }
 return ()=>lines.map(({level,args})=>{
  assert.equal(args.length,1);
  assert.doesNotMatch(args[0],/private|wallet:|teaching:|987654/);
  const {time,...entry}=JSON.parse(args[0]);
  assert.ok(Number.isFinite(Date.parse(time)));
  return {level,...entry};
 });
}

const clear={active:0,stale:0,pending:0,mismatch:0,unconfirmed:0,unknown:0,unpriced:0,blocked:0};
for(const source of ['redis','malformed','postgres']){
 test('AI recovery shares concurrent probes and retains backlog during '+source+' failures',async t=>{
  const logs=capture(t),lookups=[];
  let failed=true,scans=0;
  const counts={active:1,stale:2,pending:3,mismatch:4,unconfirmed:8,unknown:5,unpriced:6,blocked:7};
  const pool={query:async(sql,params)=>{
   assert.equal(params[0],issuer);
   if(sql.includes('LIMIT 100')){
    scans++;
    if(!failed)return {rows:[]};
    if(source==='postgres')throw outage;
    return {rows:[{id:'private-invocation',requestKey:'private-key'}]};
   }
   return {rows:[{...(failed?counts:clear),private:987654}]};
  }};
  const service=accountingRecovery(pool,{issuer,redis:async command=>{
   lookups.push(command);
   if(source==='malformed')return [123];
   throw outage;
  }});
  const run=service.drain();
  assert.equal(run,service.drain());
  assert.equal(run,service.idle());
  await run;
  assert.equal(scans,1);
  assert.deepEqual(lookups,source==='postgres'?[]:[['MGET','ai:proof:private-invocation']]);
  assert.deepEqual(logs(),[
   {level:'error',component:'ai-settlements',event:'unavailable',dependency:source==='postgres'?'postgres':'redis',code:'unknown'},
   {level:'warn',component:'ai-accounting',event:'backlog',...counts}
  ]);
  failed=false;
  await service.drain();
  assert.deepEqual(logs().slice(2),[
   {level:'info',component:'ai-settlements',event:'recovered'},
   {level:'info',component:'ai-accounting',event:'recovered',...clear}
  ]);
 });
}

test('AI metrics never report an empty backlog on query failure or invalid counters',async t=>{
 const logs=capture(t);
 let sample;
 const service=accountingRecovery({query:async sql=>{
  if(sql.includes('LIMIT 100'))return {rows:[]};
  if(!sample)throw outage;
  return {rows:[sample]};
 }},{issuer,redis:async()=>assert.fail('Unexpected Redis lookup')});
 await service.drain();
 sample={...clear,pending:null};
 await service.drain();
 sample={...clear,blocked:2};
 await service.drain();
 assert.deepEqual(logs().filter(e=>e.component==='ai-accounting'),[
  {level:'error',component:'ai-accounting',event:'unavailable',dependency:'postgres',code:'unknown'},
  {level:'warn',component:'ai-accounting',event:'backlog',...sample}
 ]);
});

test('course recovery counts acknowledgements once, preserves failed entries and reads beyond the scanned page',async t=>{
 const logs=capture(t),commands=[],transactions=[];
 const pool={connect:async()=>({
  query:async(sql,params)=>{
   if(sql.includes('INSERT INTO teaching.discussions')){
    if(params[6]==='private-write')throw outage;
    return {rows:[{id:'private-discussion'}]};
   }
   if(['COMMIT','ROLLBACK'].includes(sql))transactions.push(sql);
  },release(){}
 })};
 const time=new Date().toISOString(),studentId='private-student';
 function entry(requestId){
  return [studentId+':'+requestId,JSON.stringify({
   iss:issuer,studentId,requestId,courseId:1,askedAt:time,time,
   question:'private-question',answer:'private-answer',receipt:{digest:'private-digest',text:'private-text'}
  })];
 }
 const first=entry('private-first'),peer=entry('private-race'),lost=entry('private-lost');
 const chat=courseChat(pool,issuer,async command=>{
  commands.push(command);
  const [verb,,arg]=command;
  if(verb==='HSCAN')return arg==='0'?
   ['17',[...first,'private-field','private-invalid-json',...entry('private-write'),...lost,...peer]]:['0',[]];
  if(verb==='HDEL'&&arg===lost[0])throw outage;
  if(verb==='HDEL')return arg===first[0]?1:0;
  if(verb==='HLEN')return 104;
  throw outage;
 });
 const run=chat.drain();
 assert.equal(chat.drain(),run);
 await run;
 assert.deepEqual(logs(),[{level:'warn',component:'course-chat',event:'backlog',
  pending:104,processed:1,failed:3,invalid:1,postgresFailed:1,redisFailed:1}]);
 await chat.drain();
 assert.deepEqual(transactions,['COMMIT','ROLLBACK','COMMIT','COMMIT']);
 assert.deepEqual(commands,[
  ['HSCAN',chat.outbox,'0','COUNT',32],['HDEL',chat.outbox,first[0]],
  ['HDEL',chat.outbox,lost[0]],['HDEL',chat.outbox,peer[0]],
  ['HLEN',chat.outbox],['HSCAN',chat.outbox,'17','COUNT',32],['HLEN',chat.outbox]
 ]);
});

test('foreground receipt recovery surfaces its original delivery error without a background report',async t=>{
 const logs=capture(t);
 const actor={role:'学生端',sub:'private-student',iss:issuer};
 const time=new Date().toISOString();
 const chat=courseChat({connect:async()=>{throw outage}},issuer,async()=>JSON.stringify({
  iss:issuer,studentId:actor.sub,requestId:'private-request',courseId:1,askedAt:time,time,
  question:'private-question',answer:'private-answer',receipt:{digest:'private-digest',text:'private-text'}
 }));
 await assert.rejects(chat.open(actor,1,'private-request','private-digest'),error=>error===outage);
 assert.deepEqual(logs(),[]);
});

test('reward recovery separates insufficient funds, delivery failures and acknowledgements by another worker',async t=>{
 const logs=capture(t),queries=[],deliveries=[];
 const rows=Array.from({length:10},(_,i)=>({id:'private-'+i,course_id:1,recipient_id:'private-student',
  payer_id:'private-teacher',units:987654}));
 const pool={query:async(sql,params)=>{
  queries.push({sql,params});
  if(sql.includes('SKIP LOCKED'))return {rows};
  if(sql.includes('count(*)'))return {rows:[{pending:125}]};
  if(params[0]===rows[5].id)throw outage;
  return {rowCount:params[0]===rows[6].id?0:1};
 }};
 const rewards=experimentRewards(pool,issuer,async command=>{
  deliveries.push(command[0]);
  const i=deliveries.length-1;
  if(i===1)throw outage;
  return [1,1,0,null,-1,1,1,1,0,1][i];
 });
 const run=rewards.drain();
 assert.equal(rewards.drain(),run);
 await run;
 assert.deepEqual(deliveries,Array(10).fill('EVAL'));
 assert.equal(queries.length,7);
 assert.deepEqual(queries[0].params,[issuer]);
 const count=queries.at(-1);
 assert.match(count.sql,/count\(\*\).*FROM teaching\.experiment_rewards\s+WHERE iss=\$1 AND credited_at IS NULL/i);
 assert.doesNotMatch(count.sql,/SKIP LOCKED|LIMIT/i);
 assert.deepEqual(count.params,[issuer]);
 assert.deepEqual(logs(),[{level:'warn',component:'experiment-rewards',event:'backlog',
  pending:125,processed:3,failed:4,insufficient:2,redisFailed:1,postgresFailed:1,invalid:2}]);
});

for(const dependency of ['redis','postgres']){
 const component=dependency==='redis'?'course-chat':'experiment-rewards';
 test(component+' rejects invalid counts and still reports backlog on an empty batch',async t=>{
  const logs=capture(t);
  let pending=null;
  const service=dependency==='redis'?
   courseChat({},issuer,async([verb])=>verb==='HSCAN'?['31',[]]:pending):
   experimentRewards({query:async sql=>({rows:sql.includes('SKIP LOCKED')?[]:[{pending}]})},
    issuer,async()=>assert.fail('unexpected delivery'));
  await assert.rejects(service.drain());
  pending=42;
  await service.drain();
  assert.deepEqual(logs(),[
   {level:'error',component,event:'unavailable',dependency,code:'unknown'},
   {level:'warn',component,event:'backlog',pending,processed:0,failed:0,
    ...(dependency==='postgres'?{insufficient:0}:{})}
  ]);
 });
 for(const phase of ['scan','count']){
  test(component+' reports '+phase+' outages once for overlapping drains and resumes after recovery',async t=>{
   const logs=capture(t);
   let online=false,calls=0;
   function result(stage,value){
    calls++;
    if(!online&&stage===phase)throw outage;
    return value;
   }
   const service=dependency==='redis'?
    courseChat({},issuer,async([verb])=>verb==='HSCAN'?result('scan',['0',[]]):result('count',0)):
    experimentRewards({query:async sql=>sql.includes('SKIP LOCKED')?
     result('scan',{rows:[]}):result('count',{rows:[{pending:0}]})},issuer,async()=>assert.fail('unexpected delivery'));
   const run=service.drain();
   assert.equal(service.drain(),run);
   await assert.rejects(run,error=>error===outage);
   assert.equal(calls,phase==='scan'?1:2);
   assert.deepEqual(logs(),[{level:'error',component,event:'unavailable',dependency,code:'unknown'}]);
   online=true;
   await service.drain();
   assert.equal(logs().length,2);
   assert.deepEqual(logs()[1],{level:'info',component,event:'recovered',pending:0,processed:0,failed:0,
    ...(dependency==='postgres'?{insufficient:0}:{})});
  });
 }
}
