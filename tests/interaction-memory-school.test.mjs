import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {randomUUID,createHash} from 'node:crypto';
import test from 'node:test';
import {Pool} from 'pg';
import {web} from './deployment-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {pilotRuntime} from './pilot-runtime.mjs';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrate} from '../server/teaching/db.ts';
import {createSchoolSession,endSchoolSession} from '../server/teaching/school-sessions.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {writeRoom,readRoom} from '../server/teaching/conversations.ts';
import {runNextConversation} from '../server/teaching/conversation-tasks.ts';
import {schoolLogin} from '../server/school-login.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {serveSkillGateway} from '../server/chat-stream.mjs';
import {closeShared} from '../server/shared-state.mjs';

test('two school devices: only the original settled private avatar turn; current source, consent, CAS and erase', {timeout:150000},async t=>{
 const cleanup=[];t.after(async()=>{for(const close of cleanup.reverse())await close()});
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot();
 const iss=roster.iss,audience='avatar',realm=JSON.stringify([iss,audience]);
 const base={...web,SKILL_SESSION_ISSUER:iss,SKILL_SESSION_AUDIENCE:audience,TEACHING_DATABASE_URL:connectionString,
  PLATFORM_SHARED_STATE:'postgres',PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'classroom',PILOT_BINDING_KEY:randomUUID(),
  SCHOOL_OIDC_ISSUER:'https://id.invalid/realm',SCHOOL_OIDC_CLIENT_ID:'classroom',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};
 await initializePilotDatabase(base,pool);
 const url=await pilotRuntime(pool,connectionString),runtime=new Pool({connectionString:url});cleanup.push(()=>runtime.end());
 const enroll=id=>Object.assign(roster.accounts.find(a=>a.id===id),{oidcSubject:id,oidcPermissions:['memory:use']});
 enroll('S001');enroll('S002');
 roster.accounts.push({id:'reviewer',role:'管理端',name:'审核员',enabled:true,oidcSubject:'reviewer',oidcPermissions:['memory:manage']});
 const courseIds=await replaceRoster(pool,roster);
 const log=id=>createSchoolSession(pool,iss,id,900);
 const first=await log('S001'),second=await log('S001'),peer=await log('S002'),admin=await log('reviewer');
 const noProvider=async()=>{throw Error('unexpected supplier or model call')};
 async function device(){
  const env={...base,TEACHING_DATABASE_URL:url},gateway=createSkillGateway({env,redis:noProvider,fetcher:noProvider});
  const login=schoolLogin(env,noProvider,async()=>runtime);
  const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))};
  const node=http.createServer(async(req,res)=>{
   try{
    const uri=new URL(req.url,base.PLATFORM_ORIGIN);assert.equal(uri.pathname,'/api/skill-gateway');
    await login.handle(req,res,uri,json,async()=>{
     const chunks=[];for await(const chunk of req)chunks.push(chunk);
     await serveSkillGateway(gateway,{method:req.method,headers:req.headers,body:JSON.parse(Buffer.concat(chunks).toString())},res);
    });
   }catch(e){json(res,e.status??500,{error:e.message})}
  }).listen(0,'127.0.0.1');
  await once(node,'listening');
  cleanup.push(async()=>{await new Promise(resolve=>node.close(resolve));await gateway.close();await login.close();await closeShared(env)});
  return async(session,op,body={})=>{
   const r=await fetch('http://127.0.0.1:'+node.address().port+'/api/skill-gateway',{method:'POST',headers:{origin:base.PLATFORM_ORIGIN,
    'Content-Type':'application/json',cookie:'__Host-school-session='+session.sessionId,
    'x-school-session':createHash('sha256').update('school-page:'+session.sessionId).digest('base64url')},
    body:JSON.stringify({action:'memory',owner:session.actor.sub,role:session.actor.role,op,...body})});
   const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error),{status:r.status});return data;
  };
 }
 const one=await device(),two=await device();
 const list=(session=second)=>two(session,'interaction-list');
 const consent=(enabled,version)=>one(first,'interaction-consent',{enabled,version});
 const fields={name:'物理助手',intro:'',identity:'讲解物理',values:'',style:'',boundaries:'',expectedRevision:0};
 const makeAvatar=async(name)=> (await executeAvatar(runtime,first.actor,randomUUID(),{kind:'create',body:{...fields,name}})).avatarId;
 const avatar=await makeAvatar('物理助手'),other=await makeAvatar('助教');
 const pick=avatarId=>({avatar:{avatarId,avatarRevision:1,mountRevision:0}});
 let invocations=0;
 const config={issuer:iss,interactionRealm:realm,allowed:async()=>true,enabled:true,gateway:{
  async invoke(_a,_b,{begin,verify}){invocations++;const digest='b'.repeat(64);await begin(digest);await verify();return {digest,points:1,text:JSON.stringify({answer:'先画受力图。',citations:[]})}},
  async ack(){},
 }};
 async function turn({avatarId=avatar,text='如何做受力分析？',room={},selection=pick(avatarId),run=true}={}){
  const {conversationId:id}=await writeRoom(runtime,first.actor,randomUUID(),{kind:'create',body:{title:'复习',participants:[],...room}});
  const {taskId}=await writeRoom(runtime,first.actor,randomUUID(),{kind:'send',id,body:{expectedRevision:1,text,generate:{modelId:91,revision:1,selection}}},undefined,true);
  if(run){
   assert.equal(await runNextConversation(runtime,config),true);
   assert.equal((await readRoom(runtime,first.actor,id)).messages.at(-1)?.text,'先画受力图。');
  }
  return {id,taskId};
 }
 assert.equal((await list()).enabledSince,null);
 await turn();
 const pending=await turn({run:false});
 await consent(true,0);await runNextConversation(runtime,config);
 assert.equal((await list()).total,0,'enabling cannot backfill previous or in-flight prompts');
 const {id:room,taskId}=await turn({run:false});
 await writeRoom(runtime,first.actor,randomUUID(),{kind:'send',id:room,body:{expectedRevision:2,text:'另外一条普通消息'}},undefined,true);
 await runNextConversation(runtime,config);
 const {taskId:otherId}=await turn({avatarId:other});
 await turn({text:'请保存验证码'});await turn({selection:{}});
 const courseId=[...courseIds.values()][0];
 await turn({room:{courseId}});
 await turn({room:{courseId,participants:['S002']},selection:{}});
 await assert.rejects(turn({room:{courseId,participants:['S002']}}),e=>e.status===403); // No private avatar in a group.

 const result=await list();assert.equal(result.total,2);
 const row=result.rows.find(r=>r.id===taskId);
 assert.equal(row.participantId,'S001');assert.equal(row.avatarId,avatar);assert.equal(row.sourceRef,room+':4');
 assert.equal(row.sourceTurns[0].answer,'先画受力图。');assert.equal(result.semanticAvailable,false);
 assert.ok(result.rows.find(r=>r.id===otherId&&r.avatarId===other));assert.ok(!result.rows.some(r=>r.id===pending.taskId));
 assert.equal((await list(peer)).total,0);
 const rejected=(op,code)=>assert.rejects(op,e=>e.status===code);
 await rejected(two(peer,'interaction-edit',{id:taskId,version:1,content:'冒领他人'}),409);
 await rejected(one(first,'interaction-list',{participantId:'S002',question:'伪造'}),400);
 await rejected(one(first,'interaction-edit',{id:taskId,version:1,content:'伪造',groupId:room,courseId}),400);
 await rejected(one(first,'interaction-list',{owner:'S002'}),403);

 await rejected(one(first,'interaction-edit',{id:taskId,version:1,content:'password'}),400);
 const edits=await Promise.allSettled([one(first,'interaction-edit',{id:taskId,version:1,content:'本人笔记甲'}),
  two(second,'interaction-edit',{id:taskId,version:1,content:'本人笔记乙'})]);
 assert.equal(edits.filter(r=>r.status==='fulfilled').length,1);assert.equal(edits.find(r=>r.status==='rejected').reason.status,409);
 const edited=(await list()).rows.find(r=>r.id===taskId);assert.match(edited.content,/本人笔记/);assert.equal(edited.version,2);
 assert.equal(edited.sourceTurns[0].answer,'先画受力图。');
 const n=invocations;
 await rejected(two(second,'interaction-retry',{id:taskId,version:2}),400);
 await two(second,'interaction-delete',{id:taskId,version:2});assert.equal((await list()).total,1);
 await rejected(one(first,'interaction-edit',{id:taskId,version:2,content:'不再出现'}),409);
 await executeAvatar(runtime,first.actor,randomUUID(),{kind:'archive',avatarId:other,body:{expectedRevision:1}});
 assert.equal((await list()).total,0);
 await rejected(two(second,'interaction-edit',{id:otherId,version:1,content:'无权'}),409);
 assert.equal(n,invocations);
 await consent(false,1);await rejected(consent(true,1),409);await consent(true,2);assert.equal((await list()).total,0);
 const muted='avatar:'+(parseInt(avatar.replaceAll('-','').slice(-13),16)+1);
 await one(first,'prefs',{read:false,auto:false,disabled:[muted],version:0});
 await turn();assert.equal((await list()).total,0);
 await one(first,'prefs',{read:false,auto:false,disabled:[],version:1});assert.equal((await list()).total,0);
 await turn();assert.equal((await list()).total,1);
 const active=(await list()).rows[0].id;
 const policy=(days,version,auto=true)=>two(admin,'policy',{read:true,auto,limit:3,days,threshold:0.35,daily:100,version});
 // Suspend an actual worker on its final, still-uncommitted insert. A concurrent
 // administrator shortening retention must wait before computing its UPDATE.
 const race=await turn({run:false});
 let inserted,release;
 const staged=new Promise(ok=>{inserted=ok}),barrier=new Promise(ok=>{release=ok});
 const guarded={query:runtime.query.bind(runtime),connect:async()=>{
  const c=await runtime.connect();
  return {release:c.release.bind(c),query:async(sql,...args)=>{
   const result=await c.query(sql,...args);
   if(typeof sql==='string'&&sql.includes('INSERT INTO teaching.interaction_records')){
    inserted(c.processID);await barrier;
   }
   return result;
  }};
 }};
 const completing=runNextConversation(guarded,config);
 const blockedBy=await staged,shortening=policy(1,0);
 try{
  let blocked=false;
  for(let i=0;i<100&&!blocked;i++){
   blocked=(await pool.query('SELECT EXISTS(SELECT FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS ok',[blockedBy])).rows[0].ok;
   if(!blocked)await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.ok(blocked,'policy writer waits for the actual uncommitted capture');
 }finally{release();await Promise.all([completing,shortening])}
 const clamped=(await pool.query('SELECT expires=created+interval \'1 day\' AS ok FROM teaching.interaction_records WHERE task_id=$1',[race.taskId])).rows[0];
 assert.equal(clamped.ok,true);
 await pool.query("UPDATE teaching.interaction_records SET created=created-interval '2 days',expires=expires-interval '2 days' WHERE task_id=$1",[race.taskId]);
 const stored=(await pool.query('SELECT expires FROM teaching.interaction_records WHERE task_id=$1',[active])).rows[0];
 assert.ok(stored.expires);
 await policy(0,1,false);assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.interaction_records WHERE task_id=$1',[race.taskId])).rows[0].n,0,'extension cannot resurrect the expired raced capture');assert.equal((await list()).policyEnabled,false);assert.equal((await list()).total,0);
 await turn();await policy(0,2);assert.equal((await list()).total,1);
 assert.equal((await pool.query('SELECT expires FROM teaching.interaction_records WHERE task_id=$1',[active])).rows[0].expires.getTime(),stored.expires.getTime());
 // Let a policy write authenticate, then revoke its school session while
 // it waits for the shared writer lock; it must not change any setting.
 const lock=await pool.connect();await lock.query('BEGIN');
 await lock.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['memory:'+realm]);
 const denied=policy(1,3).then(()=>false,e=>[401,403].includes(e.status));
 try{
  let waiting=false;
  for(let i=0;i<120&&!waiting;i++){
   waiting=(await pool.query('SELECT EXISTS(SELECT FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS ok',[lock.processID])).rows[0].ok;
   if(!waiting)await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.ok(waiting);await endSchoolSession(pool,iss,admin.sessionId);
 }finally{await lock.query('ROLLBACK');lock.release()}
 assert.ok(await denied,'cancelled administrator must not change retention after waiting');
 assert.equal((await pool.query("SELECT (value::jsonb->>'days')::int AS days FROM teaching.memory_settings WHERE realm=$1 AND k='policy'",[realm])).rows[0].days,0);
 await one(first,'clear');assert.equal((await list()).enabledSince,null);assert.equal((await list()).total,0);
 await endSchoolSession(pool,iss,first.sessionId);await rejected(one(first,'interaction-list'),401);
});
