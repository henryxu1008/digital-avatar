import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {GenericContainer,Wait} from 'testcontainers';
import {Pool} from 'pg';
import {web} from './deployment-fixture.mjs';
import {env,request} from './managed-skill-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {openMemory} from '../server/memory-service.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {executeLibrary} from '../server/teaching/library-graph.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {beginResourceFile,completeResourceFile,putResourcePart} from '../server/teaching/resource-uploads.ts';
import {readRoom,writeRoom} from '../server/teaching/conversations.ts';
import {readTask,runNextConversation} from '../server/teaching/conversation-tasks.ts';
import {sendMessageSchema} from '../shared/conversation-api.ts';

test('private avatar knowledge-only: verified excerpts, explicit no-model outcome, no raw deltas, current grants and original settlement', {timeout:180000},async t=>{
 const cleanup=[];t.after(async()=>{for(const close of cleanup.reverse())await close()});
 const {pool,connectionString}=await teachingDatabase(t);await migrate(pool);
 const iss=env.SKILL_SESSION_ISSUER,realm=JSON.stringify([iss,env.SKILL_SESSION_AUDIENCE]);
 await initializePilotDatabase({...web,SKILL_SESSION_ISSUER:iss,PILOT_SCHOOL_ID:'campus',PILOT_ISOLATION:'true',PILOT_BINDING_KEY:randomUUID()},pool);
 const rt=new Pool({connectionString:await pilotRuntime(pool,connectionString)});cleanup.push(()=>rt.end());
 const roster={...experimentSnapshot(),iss};
 Object.assign(roster.accounts.find(a=>a.id==='S001'),{oidcSubject:'student',oidcPermissions:['memory:use']});
 Object.assign(roster.accounts.find(a=>a.id==='S002'),{oidcSubject:'peer',oidcPermissions:['memory:use']});
 await replaceRoster(pool,roster);
 const {actor:a}=await createSchoolSession(rt,iss,'student',600);
 const {actor:otherDevice}=await createSchoolSession(rt,iss,'student',600),{actor:peer}=await createSchoolSession(rt,iss,'peer',600);
 const mem=openMemory(undefined,iss,env.SKILL_SESSION_AUDIENCE,rt,true);
 const op=(actor,op,body={})=>mem(actor,{op,owner:actor.sub,role:actor.role,...body},()=>assert.fail('no additional model'),true);
 await op(a,'interaction-consent',{enabled:true,version:0});
 const pointers=(reader=otherDevice)=>op(reader,'interaction-list');
 const m={iss,sub:'A001',role:'管理端',permissions:['knowledge:manage'],courseIds:[]};
 const libraryBody={scope:'official',name:'物理知识库',intro:'',enabled:true,visibility:'public',entries:[],entities:[],relations:[],expectedRevision:0};
 const {libraryId}=await executeLibrary(rt,m,randomUUID(),{kind:'create',body:libraryBody});
 const original='光合作用通过叶绿素吸收光能产生有机物。',bytes=Buffer.from(original),sha256=createHash('sha256').update(bytes).digest('hex');
 const {fileId}=await beginResourceFile(rt,m,randomUUID(),{size:bytes.length,name:'知识.txt',purpose:'knowledge',sha256});
 await putResourcePart(rt,m,fileId,0,sha256,bytes);await completeResourceFile(rt,m,fileId);
 const {resourceId,revision}=await executeResource(rt,m,randomUUID(),{kind:'resource',body:{kind:'knowledge',title:'鸟类与松鼠',
   text:'',fileId,indexed:true,published:true,library:{libraryId,revision:1},links:[],expectedRevision:0}});
 const {avatarId}=await executeAvatar(rt,a,randomUUID(),{kind:'create',body:{name:'同学',identity:'学习伙伴',intro:'',style:'',values:'',boundaries:'',expectedRevision:0}});
 async function mount(n,links){await executeResource(rt,a,randomUUID(),{kind:'mount',avatarId,body:{avatarRevision:1,expectedRevision:n,links}})}
 const pick=n=>({avatar:{avatarId,avatarRevision:1,mountRevision:n},knowledgeOnly:true});
 const redisHost=await new GenericContainer('redis:7-alpine').withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 cleanup.push(()=>redisHost.stop());
 async function redis(cmd){
  const {exitCode,output}=await redisHost.exec(['redis-cli','--json',...cmd.map(String)]);
  assert.equal(exitCode,0);return JSON.parse(output);
 }
 let calls=0,malformed=false,drop=false,during;
 const gateway=createSkillGateway({env:{...env,TEACHING_DATABASE_URL:connectionString},teachingPool:()=>rt,redis,fetcher:async (_url,opts)=>{
  ++calls;const body=JSON.parse(opts.body);const input=JSON.parse(body.messages.at(-1).content);
  const strict=input.knowledgeOnly;
  if(strict){assert.ok(!('history' in input));assert.deepEqual(input.sources.map(s=>s.text),[original]);}
  await during?.();
  const text=JSON.stringify({answer:strict?(malformed?'网上说别的事情':original):'一般回复',insufficient:false,basis:strict?'materials':'general',citations:strict?['D1']:[]});
  const frame=data=>'data: '+JSON.stringify({id:'chatcmpl-isolated',model:'gpt-5.4-mini-2026-03-17',...data})+'\n\n';
  return new Response([frame({choices:[{index:0,delta:{content:text},finish_reason:null}]}),frame({choices:[{index:0,delta:{},finish_reason:'stop'}]}),frame({choices:[],usage:{prompt_tokens:1000,completion_tokens:500,total_tokens:1500}}),'data: [DONE]\n\n'].join(''),{headers:{'Content-Type':'text/event-stream'}});
 }});
 cleanup.push(()=>gateway.close());
 const admin=body=>gateway(request('管理端','A001',body,['models:manage']));
 assert.equal((await admin({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'local-fixture'})).status,200);
 assert.equal((await admin({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',name:'gpt-5.4-mini-2026-03-17',inputRate:'2',outputRate:'4'}]})).status,200);
 await redis(['SET','wallet:units:S001',500000]);
 const cfg={issuer:iss,interactionRealm:realm,enabled:true,allowed:async()=>true,gateway:{...gateway.conversation,
  async invoke(...args){const saved=await gateway.conversation.invoke(...args);if(drop){drop=false;throw Error('lost delivery after settlement')}return saved;}}};
 const turn=async (text,selection)=>{
  const {conversationId:id}=await writeRoom(rt,a,randomUUID(),{kind:'create',body:{title:'问答',participants:[]}});
  const key=randomUUID(),cmd={kind:'send',id,body:sendMessageSchema.parse({expectedRevision:1,text,generate:{modelId:17,revision:1,selection}})};
  const receipt=await writeRoom(rt,a,key,cmd,undefined,true);
  assert.deepEqual(await writeRoom(rt,a,key,cmd,undefined,true),receipt);
  return {id,taskId:receipt.taskId,next:()=>runNextConversation(rt,cfg),status:()=>readTask(rt,a,receipt.taskId,0),history:()=>readRoom(rt,a,id)};
 };
 const stored=async j=>(await rt.query('SELECT * FROM teaching.conversation_tasks WHERE id=$1',[j.taskId])).rows[0];
 const funds=()=>redis(['GET','wallet:units:S001']);
 const empty=await turn('光合作用',pick(0));await empty.next();
 assert.equal((await empty.status()).outcome,'no_knowledge');assert.equal((await empty.status()).points,undefined);
 const refused=await stored(empty);assert.equal(refused.status,'completed');assert.equal(refused.request_digest,null);assert.equal(refused.dispatched_at,null);assert.equal(refused.delivery_pending,false);
 assert.match((await empty.history()).messages[1].text,/未调用模型/);
 await mount(0,[{resourceId,revision}]);
 for(const q of ['松鼠','光合作用和松鼠是什么','这个是什么？']){
  const j=await turn(q,pick(1));await j.next();assert.equal((await j.status()).outcome,'no_knowledge');
 }
 assert.equal(calls,0);assert.equal(await funds(),'500000');assert.equal((await pointers()).total,0);
 const good=await turn('光合作用是什么？',pick(1));drop=true;await good.next();
 assert.equal((await good.status()).status,'uncertain');const paid=await funds();assert.notEqual(paid,'500000');
 await pool.query("UPDATE teaching.conversation_tasks SET lease_until=now()-interval '1 minute' WHERE id=$1",[good.taskId]);
 await good.next();assert.equal(calls,1);assert.equal(await funds(),paid);
 const state=await good.status();assert.equal(state.status,'completed');assert.equal(state.events.some(e=>e.kind==='delta'),false);
 const msg=(await good.history()).messages[1];assert.equal(msg.text,original);assert.equal(msg.citations.length,1);
 const {rows:[pointer],total}=await pointers();
 assert.equal(total,1);assert.equal(pointer.id,good.taskId);assert.equal(pointer.sourceOnly,true);
 assert.deepEqual(pointer.sourceTurns,[]);assert.equal(pointer.sourceRef,good.id+':3');assert.ok(!JSON.stringify(pointer).includes('光合作用'));
 const pointerRow=(await rt.query('SELECT to_jsonb(e) AS row FROM teaching.interaction_records e WHERE task_id=$1',[good.taskId])).rows[0].row;
 assert.equal(pointerRow.edited,null);assert.ok(!JSON.stringify(pointerRow).includes('光合作用'));assert.equal((await pointers(peer)).total,0);
 await assert.rejects(op(otherDevice,'interaction-edit',{id:good.taskId,version:1,content:'不复制原文'}),{status:400});
 const bad=await turn('光合作用',pick(1));malformed=true;await bad.next();malformed=false;
 assert.equal((await bad.status()).status,'failed');assert.equal((await bad.status()).points,0);
 assert.ok(!(await bad.status()).events.some(e=>e.kind==='delta'||e.text.includes('别的事情')));assert.equal((await bad.history()).messages.length,1);assert.equal(await funds(),paid);
 const generic=await turn('太阳',{});await generic.next();assert.equal((await generic.history()).messages[1].text,'一般回复');
 const old=await turn('光合作用',pick(1));
 // Use the actual mount removal, stopping it after INSERT but before COMMIT.
 // Old history and new task admission now race that normal owner's change.
 const staged=Promise.withResolvers(),release=Promise.withResolvers();
 const writerPool={connect:async()=>{
  const client=await rt.connect();
  return {query:async (sql,...params)=>{
   if(sql==='COMMIT'){staged.resolve();await release.promise;}
   return client.query(sql,...params);
  },release:discard=>client.release(discard)};
 }};
 const dropping=executeResource(writerPool,a,randomUUID(),{kind:'mount',avatarId,body:{avatarRevision:1,expectedRevision:1,links:[]}});
 await Promise.race([staged.promise,dropping.then(()=>assert.fail('mount must be staged before commit'))]);
 const waitingRead=good.history();
 const waitingSend=turn('光合作用',pick(1)).then(()=>null,e=>e.status);
 try{
  let queued=false;
  for(let i=0;i<200&&!queued;i++){
   queued=(await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%teaching.avatars%'")).rows[0].n>=2;
   if(!queued)await new Promise(r=>setTimeout(r,20));
  }
  assert.ok(queued,'original-room read and new request are both waiting on the mount writer');
 }finally{release.resolve()}
 await dropping;assert.equal((await waitingRead).messages[1].redacted,true);
 assert.equal(await waitingSend,409,'old pin cannot accept a new question after an unmount commits');await old.next();
 assert.equal((await stored(old)).status,'revoked');assert.equal(calls,3);assert.equal((await good.history()).messages[1].redacted,true);
 assert.equal((await pointers()).total,0);
 await assert.rejects(op(otherDevice,'interaction-delete',{id:good.taskId,version:1}),{status:409});
 await mount(2,[{resourceId,revision}]);
 const latest=await turn('光合作用',pick(3));await latest.next();
 assert.deepEqual((await pointers()).rows.map(r=>r.id),[latest.taskId]);
 await op(otherDevice,'interaction-delete',{id:latest.taskId,version:1});assert.equal((await pointers()).total,0);
 const last=await turn('光合作用',pick(3));await last.next();assert.equal((await pointers()).total,1);
 const inFlight=await turn('光合作用',pick(3)),beforeWithdrawal=await funds();
 during=()=>executeLibrary(rt,m,randomUUID(),{kind:'save',libraryId,body:{...libraryBody,expectedRevision:1,enabled:false}});
 await inFlight.next();during=undefined;
 assert.equal((await stored(inFlight)).status,'revoked');assert.equal(await funds(),beforeWithdrawal);
 assert.equal((await inFlight.history()).messages.length,1);
 assert.equal((await pointers()).total,0,'library grant revoked without a mount revision change');
 await assert.rejects(op(a,'interaction-delete',{id:last.taskId,version:1}),{status:409});
 assert.equal(await runNextConversation(rt,cfg),false);
});
