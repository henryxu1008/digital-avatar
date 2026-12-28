import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {assignmentReview} from '../server/teaching/assignment-requests.ts';
import {TeachingError} from '../server/teaching/context.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {assignmentReviewItems} from '../shared/assignment-review.mjs';
import {teachingReceiptQuery} from '../src/teaching-turn-recovery.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {contend} from './teaching-postgres.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

test('registered assignment reviews follow the current teacher, submission and paper across devices',async t=>{
 const {courseId,otherCourseId,pool,request,restart}=await teachingTestServer(t,{browser:false});
 const teacher='T001',colleague='T002',student='S001';
 const actor={iss:teachingSnapshot().iss,sub:teacher,role:'教师端',courseIds:[courseId]};
 async function expect(status,user,path,options){
  const response=await request(user,path,options);
  assert.equal(response.status,status,user+' '+path+' '+JSON.stringify(response.data).slice(0,180));
  assert.equal(response.cache,'no-store');
  return response.data;
 }
 await expect(200,teacher,'/assignment-batches',{body:{
  title:'批阅测试',targets:[{courseId,rosterVersion:1,bankVersion:1}],
  questions:[{question:'',max:40,sourceQuestion:{id:'q1',version:1}},
   {type:'简答题',question:'请解释验证方法',max:60,referenceAnswer:'仅教师可读的参考答案'}],
 }});
 const list=await expect(200,student,'/courses/'+courseId+'/works');
 const workId=list.items[0].id,path='/works/'+workId,endpoint=path+'/review-requests';
 const initial=await expect(200,student,path);
 await expect(409,teacher,endpoint);
 await expect(200,student,path+'/submissions',{body:{
  expectedRevision:initial.revision,answers:{[initial.items[0].id]:'独立测试集',
   [initial.items[1].id]:'学生甲 S001 的作答。使用留出验证。'},
 }});
 const work=await expect(200,teacher,path);
 const items=assignmentReviewItems(work),question=JSON.stringify({items});
 assert.doesNotMatch(question,/学生甲|S001/);
 const body={courseId,assignmentId:work.assignmentId,expectedRevision:work.revision,
  modelId:4500000000,revision:4,question};
 const post=(key,fields=body)=>request(teacher,endpoint,{key,body:fields});
 const register=(fields,key=randomUUID())=>expect(200,teacher,endpoint,{key,body:fields});
 const records=async()=>(await expect(200,teacher,endpoint)).items;
 const lock={text:'SELECT id FROM teaching.works WHERE id=$1 FOR NO KEY UPDATE',values:[workId]};
 const rejected=(status,target,who=actor)=>assert.rejects(assignmentReview(pool,who,target),
  e=>e instanceof TeachingError&&e.status===status);
 const verify=(record,fields=body)=>({workId,...fields,id:record.id,digest:record.digest});

 await t.test('only the teacher can request an ordered, masked subset of the current paper',async()=>{
  await expect(403,student,endpoint);
  await expect(403,student,endpoint,{body});
  await expect(403,teacher,endpoint,{body,overrides:{courseIds:[]}});
  await expect(403,teacher,endpoint,{body,headers:{'x-teaching-actor':'stale'}});
  await expect(400,teacher,endpoint,{body,key:'invalid'});
  for(const patch of [{courseId:otherCourseId},{assignmentId:randomUUID()},{expectedRevision:1}])
   await expect(409,teacher,endpoint,{body:{...body,...patch}});
  for(const forged of [[...items].reverse(),[items[0],items[0]],[{...items[0],itemId:randomUUID()}],
   [{...items[1],answer:work.items[1].answer}],[{...items[0],max:99}],[{...items[1],answer:'其他答卷内容'}]]){
   await expect(400,teacher,endpoint,{body:{...body,question:JSON.stringify({items:forged})}});
  }
  for(const invalid of ['x'.repeat(12001),' '+question,question.replace('"items":','"items":[],"items":')])
   await expect(400,teacher,endpoint,{body:{...body,question:invalid}});
  assert.deepEqual(await records(),[]);
 });

 const keys=[randomUUID(),randomUUID()];
 const copies=await contend(pool,lock,keys.map(key=>()=>post(key)));
 const original=copies[0].data;
 const target=verify(original);
 await t.test('concurrent registrations share a durable lookup key and no second copy of the answers',async()=>{
  assert.deepEqual(copies.map(r=>r.status),[200,200]);
  assert.deepEqual(copies[1].data,original);
  assert.ok(keys.includes(original.id));
  const query=await teachingReceiptQuery({...body,id:original.id,prompt:question,hits:[],mode:'批阅'});
  assert.equal(original.digest,query.digest);
  assert.deepEqual(original.itemIds,work.items.map(q=>q.id));
  assert.equal(original.expired,false);
  const {rows}=await pool.query('SELECT * FROM teaching.assignment_review_requests');
  assert.equal(rows.length,1);
  assert.doesNotMatch(JSON.stringify(rows),/学生甲|S001|独立测试集|留出验证|参考答案/);
  await restart();
  assert.deepEqual(await records(),[original]);
  assert.deepEqual(await register(body),original);
  assert.deepEqual(await register(body,original.id),original);
  assert.deepEqual((await expect(200,colleague,endpoint)).items,[]);
  await assignmentReview(pool,actor,target);
  await assignmentReview(pool,actor,{...target,question:undefined});
  await rejected(404,target,{...actor,sub:colleague});
  await rejected(403,target,{...actor,courseIds:[]});
  await rejected(403,target,{...actor,role:'学生端',sub:student});
  await rejected(409,{...target,revision:5});
  await rejected(409,{...target,modelId:1});
  await rejected(409,{...target,digest:'0'.repeat(64)});
  await rejected(409,{...target,question:JSON.stringify({items:[items[0]]})});
  await rejected(400,{...target,question:'{}'});
 });

 const subset={...body,question:JSON.stringify({items:[{...items[1],answer:'[已隐去]使用留出验证。'}]})};
 await t.test('changed groups or model revisions have independent keys and cannot replace another input',async()=>{
  await expect(409,teacher,endpoint,{body:subset,key:original.id});
  await expect(409,teacher,endpoint,{body:{...subset,replaceId:original.id}});
  const part=await register(subset);
  assert.deepEqual(part.itemIds,[items[1].itemId]);
  await assignmentReview(pool,actor,verify(part,subset));
  const changed=await register({...body,revision:5});
  assert.deepEqual(await records(),[changed,part,original]);
  const newer=await register({...subset,replaceId:part.id});
  assert.notEqual(newer.id,part.id);
  await rejected(404,verify(part,subset));
  await assignmentReview(pool,actor,verify(newer,subset));
 });

 let active=target;
 await t.test('expiry blocks reuse until one explicit replacement wins, even when both devices act',async()=>{
  await pool.query("UPDATE teaching.assignment_review_requests SET created_at=now()-interval '25 hours' WHERE request_id=$1",[original.id]);
  assert.equal((await records()).find(item=>item.id===original.id).expired,true);
  const expired=await register(body);
  assert.equal(expired.id,original.id);
  assert.equal(expired.expired,true);
  await rejected(409,target);
  const replacement={...body,replaceId:original.id};
  const contenders=await contend(pool,lock,[randomUUID(),randomUUID()].map(id=>()=>post(id,replacement)));
  assert.deepEqual(contenders.map(r=>r.status).sort(),[200,409]);
  const next=contenders.find(r=>r.status===200).data;
  assert.notEqual(next.id,original.id);
  assert.deepEqual(await register(replacement,next.id),next);
  assert.deepEqual(await register(body),next);
  await expect(409,teacher,endpoint,{key:original.id,body});
  await rejected(404,target);
  active=verify(next);
  await assignmentReview(pool,actor,active);
  assert.equal((await records()).some(item=>item.id===original.id),false);
 });

 await t.test('revalidate roster, paper and final teacher grade on every new lookup',async()=>{
  const removed=teachingSnapshot(2);
  removed.courses[0].teacherIds=[colleague];
  await replaceRoster(pool,removed);
  await expect(404,teacher,endpoint);
  await expect(404,teacher,endpoint,{body});
  await rejected(404,active);
  await replaceRoster(pool,teachingSnapshot(3));
  await assignmentReview(pool,actor,active);
  await pool.query('UPDATE teaching.assignments SET paper_version=paper_version+1 WHERE id=$1',[work.assignmentId]);
  await rejected(404,active);
  assert.deepEqual(await records(),[]);
  const fresh=await register(body);
  assert.notEqual(fresh.id,active.id);
  const grades=Object.fromEntries(work.items.map(q=>[q.id,{awarded:q.max,comment:'',releaseAnswer:false}]));
  // A request that wins the work lock first may be registered, but a
  // concurrent final grade must always stop any later use of its key.
  const [registered,graded]=await contend(pool,lock,[
   ()=>post(randomUUID(),subset),
   ()=>request(colleague,path+'/grades',{body:{expectedRevision:work.revision,grades,comment:'教师确认'}}),
  ]);
  assert.equal(graded.status,200);
  if(registered.status===200)await rejected(409,verify(registered.data,subset));
  else assert.equal(registered.status,409);
  await expect(409,teacher,endpoint);
  await expect(409,teacher,endpoint,{body,key:fresh.id});
  await rejected(409,verify(fresh));
 });
});
