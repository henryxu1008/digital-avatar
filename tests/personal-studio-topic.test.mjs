import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {teachingTestServer} from './teaching-test-server.mjs';
import {personalSpec} from '../shared/personal-studio.ts';
import {personalInput,readPersonalOutput} from '../shared/personal-studio-format.mjs';

const topic='比较正比例与反比例的图像并举生活例子';
const spec={kind:'知识卡片与学习笔记',count:1,content:topic};
test('personal work has one explicit topic, no course, valid card counts, actual source provenance',()=>{
 for(const kind of ['思维导图','课件PPT','知识信息图','知识卡片与学习笔记','记忆闪卡']){
  const s={...spec,kind,count:kind==='记忆闪卡'?4:1};
  assert.deepEqual(personalInput(s).sources.map(r=>r.text),[topic]);
  const cards=Array.from({length:4},(_,i)=>({heading:'主题'+i,text:'要点'+i,source:'D1',evidence:topic.slice(0,7),...(kind==='思维导图'?{parent:i?0:null}:{})}));
  assert.equal(readPersonalOutput(s,JSON.stringify({cards})).cards[0].source,'个人输入');
  assert.equal(readPersonalOutput(s,JSON.stringify({cards:cards.map(c=>({...c,evidence:'不存在的引用'}))})),undefined);
 }
 for(const quizType of ['单选题','多选题','判断题']){
  const s={...spec,kind:'自测题',quizType};const q={question:'哪一个变化正确？',options:quizType==='判断题'?['正确','错误']:['正比例','反比例','无变化','无法比较'],...(quizType==='多选题'?{correctAnswers:[0,1]}:{correct:0}),source:'D1',evidence:topic.slice(0,8),explanation:'由两者定义比较。'};
  const out=readPersonalOutput(s,JSON.stringify({questions:[q]}));assert.equal(out.quiz.length,1);assert.equal(out.quiz[0].correctAnswers.length,quizType==='多选题'?2:1);
  assert.equal(readPersonalOutput(s,JSON.stringify({questions:[{...q,source:'D2'}]})),undefined);
 }
 assert.equal(personalSpec.safeParse({...spec,content:'x'.repeat(12001)}).success,false);
 assert.equal(personalSpec.safeParse({...spec,courseId:1}).success,false);
 assert.equal(personalSpec.safeParse({...spec,kind:'自测题',quizType:'判断题',count:20}).success,true);
 assert.equal(personalSpec.safeParse({...spec,kind:'自测题',count:1}).success,false);
});
test('student with no selected/enrolled course creates private resources, replays original receipt and reads from another session', {timeout:180000},async t=>{
 const {env,restart,request,pool}=await teachingTestServer(t,{browser:false,experiments:true});
 env.P3_TEST_MODEL='true';await restart();
 const post={spec,modelId:91,revision:1},key=randomUUID(),opts={overrides:{courseIds:[]}};
 async function call(sub,path,status,extra={}){const r=await request(sub,path,{...opts,...extra});assert.equal(r.status,status,path+' '+JSON.stringify(r.data).slice(0,350));return r.data}
 const path='/personal-studio';
 await call('A001',path,403,{body:post});await call('S001',path,400,{body:{...post,spec:{...spec,courseId:5}}});
 const create=await call('S001',path,200,{body:post,key});
 assert.ok(create.taskId);assert.deepEqual(await call('S001',path,200,{body:post,key}),create);
 await call('S001',path,409,{body:{...post,spec:{...spec,content:topic+'不同'}},key});
 const receipt=await call('S001','/conversations/receipts/'+key,200);assert.equal(receipt.taskId,create.taskId);
 const item=path+'/'+create.taskId;await call('S002',item,404);await call('S002',item+'/remove',404,{body:{}});
 const chat=await call('S001','/conversations',200);assert.ok(!chat.items.some(r=>r.conversationId===create.conversationId));
 await call('S001','/conversations/'+create.conversationId,404);
 let row;for(let i=0;i<120;i++){row=await call('S001',item,200);if(!['queued','running'].includes(row.status))break;await delay(100)}
 assert.equal(row.status,'completed');assert.equal(row.output.cards.length,4);assert.equal(row.output.cards[0].source,'个人输入');assert.equal(row.points,0.01);
 await restart();assert.equal((await call('S001',path,200)).items[0].id,create.taskId);assert.deepEqual((await call('S001',item,200)).output,row.output);
 await call('S001',item+'/remove',200,{body:{}});await call('S001',item,404);assert.equal((await call('S001',path,200)).items.length,0);
 assert.deepEqual(await call('S001',path,200,{body:post,key}),create);
 const {rows:[r]}=await pool.query('SELECT count(*)::int AS n,count(course_id)::int AS courses,sum(points)::float AS points FROM teaching.conversation_tasks WHERE id=$1',[create.taskId]);assert.deepEqual(r,{n:1,courses:0,points:0.01});

 // A teacher uses the same service as herself without any course membership;
 // ownership is always (issuer, account, role), not a room or tab supplied by the client.
 assert.ok((await call('T001',path+'/models',200)).items.some(m=>m.modelId===91&&m.revision===1));
 const teacherKey=randomUUID(),teacher=await call('T001',path,200,{body:post,key:teacherKey});
 assert.notEqual(teacher.taskId,create.taskId);
 assert.deepEqual(await call('T001',path,200,{body:post,key:teacherKey}),teacher);
 const privateId=path+'/'+teacher.taskId;
 for(const peer of ['T002','S001']){
  await call(peer,privateId,404);await call(peer,privateId+'/remove',404,{body:{}});
  await call(peer,'/conversations/receipts/'+teacherKey,404);
 }
 let teacherResult;
 for(let i=0;i<100;i++){teacherResult=await call('T001',privateId,200);if(!['queued','running'].includes(teacherResult.status))break;await delay(100)}
 assert.equal(teacherResult.status,'completed');assert.equal(teacherResult.output.cards[0].source,'个人输入');
 assert.equal(teacherResult.points,0.01);await restart();
 assert.equal((await call('T001',path,200)).items[0].id,teacher.taskId);
 assert.deepEqual((await call('T001',privateId,200)).output,teacherResult.output);
 assert.equal((await call('T001','/conversations/receipts/'+teacherKey,200)).taskId,teacher.taskId);
 const {rows:[owner]}=await pool.query('SELECT author_id,author_role,course_id,points::float FROM teaching.conversation_tasks WHERE id=$1',[teacher.taskId]);
 assert.deepEqual(owner,{author_id:'T001',author_role:'教师端',course_id:null,points:0.01});
 await call('T001',privateId+'/remove',200,{body:{}});await call('T001',privateId,404);
 assert.equal((await call('T001',path,200)).items.length,0);
 assert.deepEqual(await call('T001',path,200,{body:post,key:teacherKey}),teacher);
 // Browser B has a new local intent after the original device lost a
 // provider response. One active purchase per owner + exact topic/spec.
 env.PERSONAL_TEST_LOST_RESULT='1';await restart();
 const unresolvedBody={...post,spec:{...spec,content:'学'.repeat(12000)}},original=randomUUID();
 const live=await call('S001',path,200,{body:unresolvedBody,key:original});
 let status;for(let i=0;i<50;i++){status=(await call('S001',path+'/'+live.taskId,200)).status;if(status==='uncertain')break;await delay(75)}
 assert.equal(status,'uncertain');
 await call('S001',path,409,{body:{...unresolvedBody,revision:2},key:randomUUID()});assert.deepEqual(await call('S001',path,200,{body:unresolvedBody,key:original}),live);
 assert.equal((await call('S001',path,200)).items.length,1);await call('S001',path+'/'+live.taskId+'/remove',409,{body:{}});
});
