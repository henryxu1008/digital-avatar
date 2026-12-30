import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {schoolChanges} from '../server/school-changes.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';

test('a single listener wakes only the committed school, course and teacher scopes and reconnects',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot();
 const ids=await replaceRoster(pool,roster);
 const course=ids.get(roster.courses[0].externalId);
 const stream=schoolChanges(3000);
 const connections=[];
 const source={options:pool.options,async connect(){
  const db=await pool.connect();
  connections.push(db);
  return db;
 }};
 const watch=(role='学生端',id=course)=>{
  const res=new EventEmitter();
  const ready=Promise.withResolvers();
  const result=stream.wait(source,res,'device',async()=>{
   ready.resolve();
   return {sub:role==='教师端'?'T001':'S001',role,exp:Math.floor(Date.now()/1000)+60,iss:roster.iss,courseIds:[id]};
  });
  return {res,ready:ready.promise,result};
 };
 try{
  const teacher=watch('教师端'),student=watch(),other=watch('教师端',course+1);
  await Promise.all([teacher.ready,student.ready,other.ready]);
  assert.equal(connections.length,1);
  const remove=kind=>pool.query("INSERT INTO teaching.graph_revocations VALUES ($1,$2,'grant',1)",[course,kind]);
  await pool.query("BEGIN; INSERT INTO teaching.graph_revocations VALUES ("+course+",'material','rollback',1); ROLLBACK");
  await remove('teacher');
  assert.equal(await teacher.result,true);
  assert.equal(student.res.listenerCount('close'),1);
  await remove('material');
  assert.equal(await student.result,true);
  other.res.emit('close');
  assert.equal(await other.result,false);
  const failed=watch();
  await failed.ready;
  const rejection=assert.rejects(failed.result);
  connections[0].emit('error',Error('test listener outage'));
  await rejection;
  const restored=watch();
  await restored.ready;
  assert.equal(connections.length,2);
  await pool.query("INSERT INTO teaching.school_audit(iss,occurred_at,actor,action,account_id) VALUES ($1,now(),current_user,'identity.changed','S001')",[roster.iss]);
  assert.equal(await restored.result,true);
 }finally{stream.close()}
});

test('commits in the middle of authentication are not lost and unchanged pages time out silently',async()=>{
 const db=Object.assign(new EventEmitter(),{release(){},async query(){}});
 const source={options:{max:2},async connect(){return db}};
 const stream=schoolChanges(20);
 const actor={role:'学生端',exp:Math.floor(Date.now()/1000)+60,iss:'school',sub:'account',courseIds:[]};
 const res=new EventEmitter();
 try{
  const {createHash}=await import('node:crypto');
  const payload=createHash('sha256').update('account:account\nschool').digest('hex');
  assert.equal(await stream.wait(source,res,'device',async()=>{
   db.emit('notification',{channel:'teaching_scope_changed',payload});
   return actor;
  }),true);
  assert.equal(await stream.wait(source,res,'device',async()=>actor),false);
  assert.equal(res.listenerCount('close'),0);
 }finally{stream.close()}
});
