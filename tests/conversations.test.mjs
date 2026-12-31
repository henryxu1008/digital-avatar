import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {setTimeout as delay} from 'node:timers/promises';
import {teachingTestServer} from './teaching-test-server.mjs';
import {contend,installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {migrate} from '../server/teaching/db.ts';
import {createSchoolSession,endSchoolSession} from '../server/teaching/school-sessions.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {writeRoom,readRoom} from '../server/teaching/conversations.ts';
import {runNextConversation,conversationService} from '../server/teaching/conversation-tasks.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const base='/conversations',user='S001',peer='S002';
const task=id=>'/conversation-tasks/'+id;
const generate={modelId:91,revision:1,selection:{}};

test('040 upgrade retains P2 inputs, rechecks original session while queued and drains lost acknowledgements without new charges',async t=>{
 const {pool}=await teachingDatabase(t);
 await installTeachingRelease(t,pool,40);
 const roster=teachingSnapshot();
 roster.accounts.find(a=>a.id===user).oidcSubject='student';
 await replaceRoster(pool,roster);
 const login=()=>createSchoolSession(pool,roster.iss,'student',900);
 const first=await login();
 const note=await executeResource(pool,first.actor,randomUUID(),{kind:'resource',body:{
  kind:'note',title:'跨版本',text:'光谱分析',links:[],expectedRevision:0,indexed:true,published:false}});
 await migrate(pool);await migrate(pool);
 const other=await login();
 const {conversationId:id}=await writeRoom(pool,first.actor,randomUUID(),{kind:'create',body:{title:'会话',participants:[]}});
 const send=(actor,expectedRevision)=>writeRoom(pool,actor,randomUUID(),{kind:'send',id,body:{
  expectedRevision,text:'光谱分析',generate:{...generate,selection:{memory:true,
   resources:[{resourceId:note.resourceId,revision:1}]}}}},undefined,true);
 const queued=await send(first.actor,1);
 await endSchoolSession(pool,roster.iss,first.sessionId);
 let calls=0,acks=0;
 const config={issuer:roster.iss,enabled:true,allowed:async()=>true,gateway:{
  async invoke(a,b,{begin,verify}){
   calls++;
   assert.match(b.input,/跨版本/);
   const digest='f'.repeat(64);
   await begin(digest);
   await verify();
   return {digest,text:JSON.stringify({answer:'回复',citations:[]}),points:1};
  },
  async ack(){if(++acks===1)throw Error('Redis connection reset')}
 }};
 assert.equal(await runNextConversation(pool,config),true);
 const state=async id=>(await pool.query('SELECT * FROM teaching.conversation_tasks WHERE id=$1',[id])).rows[0];
 assert.equal((await state(queued.taskId)).status,'revoked');
 assert.equal(calls,0);
 const fresh=await send(other.actor,2);
 await runNextConversation(pool,config);
 assert.equal(calls,1);
 assert.equal((await state(fresh.taskId)).delivery_pending,true);
 const service=conversationService(pool,{...config,enabled:false},undefined,new AbortController().signal);
 service.kick();await service.idle();
 assert.equal(acks,2);
 assert.equal((await state(fresh.taskId)).delivery_pending,false);
 const result=(await readRoom(pool,other.actor,id)).messages.at(-1);
 assert.deepEqual(result.citations,[]); // candidate excerpts were not cited
 assert.equal(result.text,'回复');
 assert.equal(calls,1);
});
async function setup(t){
 const server=await teachingTestServer(t,{browser:false});
 const {request,env,restart}=server;
 env.P3_TEST_MODEL='true';
 await restart();
 async function expect(status,sub,url,body,key=randomUUID()){
  const response=await request(sub,url,{body,key});
  assert.equal(response.status,status,url+' '+JSON.stringify(response.data).slice(0,300));
  assert.equal(response.cache,'no-store');
  return response.data;
 }
 async function wait(sub,id,fn){
  for(let i=0;i<150;i++){
   const value=await expect(200,sub,task(id));
   if(fn(value))return value;
   await delay(60);
  }
  assert.fail('task timeout');
 }
 return {...server,expect,wait};
}

test('group members, concurrent writers, receipts, historical discussion scope and removal after a reconnect',async t=>{
 const {expect,courseId,pool,request,restart}=await setup(t);
 await expect(404,user,base,{title:'跨班',courseId,participants:['S003']});
 const create={title:'并行讨论',courseId,participants:[peer]},key=randomUUID();
 const receipt=await expect(200,user,base,create,key);
 const path=base+'/'+receipt.conversationId;
 assert.deepEqual(await expect(200,user,base,create,key),receipt);
 assert.equal((await expect(200,peer,base)).items[0].conversationId,receipt.conversationId);
 await expect(404,'T001',path);
 const pref=path+'/preferences',change={favorite:true,title:'本人备注',archived:true,expectedRevision:1};
 const prefKey=randomUUID(),saved=await expect(200,peer,pref,change,prefKey);
 assert.equal(saved.revision,2);
 assert.deepEqual(await expect(200,peer,pref,change,prefKey),saved);
 await expect(409,peer,pref,{favorite:false,expectedRevision:1});
 const mine=(await expect(200,peer,path)).room,theirs=(await expect(200,user,path)).room;
 assert.equal(mine.favorite,true);
 assert.equal(mine.title,'本人备注');
 assert.ok(mine.archivedAt);
 assert.equal(theirs.favorite,false);
 assert.equal(theirs.title,create.title);
 assert.equal(theirs.archivedAt,undefined);
 assert.equal(theirs.revision,1);
 const simultaneous=await Promise.all([true,false].map(archived=>request(peer,pref,{body:{archived,expectedRevision:2},key:randomUUID()})));
 assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409]);
 const options=[user,peer].map((sub,i)=>({sub,key:randomUUID(),body:{expectedRevision:1,text:'草稿'+i}}));
 const responses=await contend(pool,'LOCK TABLE teaching.conversations IN SHARE MODE',options.map(({sub,...o})=>
  ()=>request(sub,path+'/messages',o)));
 assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);
 const i=responses.findIndex(r=>r.status===200),loser=options[1-i],winner=options[i];
 await expect(404,loser.sub,base+'/receipts/'+loser.key);
 await restart();
 assert.deepEqual(await expect(200,winner.sub,path+'/messages',winner.body,winner.key),responses[i].data);
 await expect(409,winner.sub,path+'/messages',{...winner.body,text:'换内容'},winner.key);
 assert.equal((await expect(200,peer,path)).messages[0].text,winner.body.text);
 await expect(403,peer,path+'/participants',{participants:[],expectedRevision:2});
 assert.equal((await expect(200,peer,path)).room.preferenceRevision,3);
 assert.match((await expect(200,peer,path)).room.groupCapabilityNotice,/不支持调用付费市场商品/);
 const taskCount=async()=>Number((await pool.query('SELECT count(*) AS n FROM teaching.conversation_tasks')).rows[0].n);
 const before=await taskCount();
 await expect(403,user,path+'/messages',{expectedRevision:2,text:'私人附件',attachments:[{resourceId:randomUUID(),revision:1}]});
 await expect(403,user,path+'/messages',{expectedRevision:2,text:'记忆',generate:{...generate,selection:{memory:true}}});
 await expect(400,user,path+'/messages',{expectedRevision:2,text:'代扣组员',generate:{...generate,payerId:peer,productId:'personal-'+randomUUID()}});
 assert.equal(await taskCount(),before);
 const sent=await expect(200,peer,path+'/messages',{text:'同组问题',generate,expectedRevision:2});
 await expect(200,user,path+'/participants',{participants:[],expectedRevision:3});
 await expect(404,peer,pref,change,prefKey);
 await expect(404,peer,pref,{favorite:false,expectedRevision:3});
 for(const url of [path,task(sent.taskId),base+'/receipts/'+sent.requestId])await expect(404,peer,url);
 assert.equal((await expect(200,peer,base)).items.length,0);
 const id=randomUUID();
 await pool.query(`INSERT INTO teaching.discussions(id,course_id,student_id,question,normalized,answer,answered_at,gateway_request_id)
  VALUES ($1,$2,'S001','初稿','初稿','答复',now(),'private-reference')`,[id,courseId]);
 const reference={title:'课程记录',participants:[],courseId,discussionId:id};
 await expect(404,'T001',base,reference);
 await expect(404,peer,base,reference);
 const linked=await expect(200,user,base,reference);
 assert.equal((await expect(200,user,base+'/'+linked.conversationId)).discussion.answer,'答复');
 const next=teachingSnapshot(2);
 next.accounts.find(a=>a.id===user).enabled=false;
 await replaceRoster(pool,next);
 await expect(404,user,path);
 await expect(404,user,base+'/receipts/'+key);
});

test('removing an attachment hides its quoted question, response and resumable task across devices',async t=>{
 const {expect,wait,pool,env,courseId}=await setup(t);
 const actor={sub:user,role:'学生端',iss:env.SKILL_SESSION_ISSUER,courseIds:[courseId]};
 const bytes=Buffer.from('private archive'),sha256=createHash('sha256').update(bytes).digest('hex');
 const {fileId}=await beginResourceFile(pool,actor,randomUUID(),{name:'test.txt',purpose:'workspace',size:bytes.length,sha256});
 await putResourcePart(pool,actor,fileId,0,sha256,bytes);
 await completeResourceFile(pool,actor,fileId);
 const {resourceId,revision}=await expect(200,user,'/resources',{kind:'workspace',fileId,title:'讨论附件',text:'',
  links:[],indexed:false,published:false,expectedRevision:0});
 const {conversationId}=await expect(200,user,base,{title:'附件',participants:[]});
 const path=base+'/'+conversationId;
 const {taskId}=await expect(200,user,path+'/messages',{text:'private archive',generate,
  attachments:[{resourceId,revision}],expectedRevision:1});
 await wait(user,taskId,x=>x.status==='completed');
 assert.equal((await expect(200,user,path)).messages[0].attachments[0].resourceId,resourceId);
 await expect(200,user,'/resources/'+resourceId+'/archive',{expectedRevision:revision});
 await expect(404,user,task(taskId));
 const {messages}=await expect(200,user,path);
 assert.equal(messages.length,2);
 assert.ok(messages.every(m=>m.redacted&&!m.text&&!m.attachments.length&&!m.taskId));
});

test('event cursors survive disconnect and replay, independent clients never redispatch a paid turn',async t=>{
 const {expect,wait,restart,pool}=await setup(t);
 const {conversationId}=await expect(200,user,base,{title:'普通会话',participants:[]});
 const path=base+'/'+conversationId;
 const body={text:'分段回答',generate,expectedRevision:1},key=randomUUID();
 const sent=await expect(200,user,path+'/messages',body,key);
 const {taskId}=sent;
 const first=await wait(user,taskId,x=>x.events.some(e=>e.kind==='delta'));
 await expect(404,peer,task(taskId));
 await expect(409,user,path+'/messages',{...body,expectedRevision:2});
 const full=await wait(user,taskId,x=>x.status==='completed');
 const rest=await expect(200,user,task(taskId)+'?after='+first.lastSeq);
 assert.deepEqual([...first.events,...rest.events],full.events);
 assert.equal(full.events.filter(e=>e.kind==='delta').map(e=>e.text).join(''),'第一段第二段已完成');
 await restart();
 assert.deepEqual(await expect(200,user,path+'/messages',body,key),sent);
 assert.deepEqual(await expect(200,user,base+'/receipts/'+key),sent);
 assert.deepEqual(await expect(200,user,task(taskId)),full);
 assert.equal((await expect(200,user,path)).messages[1].text,'第一段第二段已完成');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.conversation_tasks WHERE dispatched_at IS NOT NULL')).rows[0].n,1);
 // A concurrent append after reading the newest page cannot shift older cursors.
 for(let i=0;i<50;i++)await expect(200,user,path+'/messages',{text:'后续 '+i,expectedRevision:i+3});
 const latest=await expect(200,user,path);
 assert.equal(latest.messages.length,50);
 await expect(200,user,path+'/messages',{text:'新消息',expectedRevision:53});
 const older=await expect(200,user,path+'?before='+latest.previousBefore);
 assert.equal(older.messages.length,2);
 assert.equal(older.messages[1].taskId,taskId);
 assert.equal(older.previousBefore,undefined);
 assert.deepEqual([...older.messages,...latest.messages].map(m=>m.seq),Array.from({length:52},(_,i)=>i+2));
});
