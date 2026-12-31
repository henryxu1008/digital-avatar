import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {teachingDatabase} from './teaching-postgres.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {inTransaction,migrate,snapshot} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {executeLibrary} from '../server/teaching/library-graph.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {beginResourceFile,completeResourceFile,putResourcePart} from '../server/teaching/resource-uploads.ts';
import {agentOrder} from '../server/teaching/agent-plan.ts';
import {authorizeAgent,runAgent} from '../server/teaching/agent-runtime.ts';
import {agentEventSchema,agentCitationSchema,agentInputSchema} from '../shared/agent-api.ts';
import {makeSkillPackage,exportSkillPackage} from '../src/skill-package.ts';

test('delegation is bounded before calling tools, with cycles and missing parents rejected',()=>{
 const plan=[{key:'tool',parent:'sub'},{key:'main'},{key:'sub',parent:'main'}];
 assert.deepEqual(agentOrder(plan).map(step=>step.key),['main','sub','tool']);
 assert.throws(()=>agentOrder([...plan,{key:'main'}]),{status:409});
 assert.throws(()=>agentOrder([{key:'tool',parent:'unknown'}]),{status:409});
 assert.throws(()=>agentOrder([{key:'a',parent:'b'},{key:'b',parent:'a'}]),/循环/);
 assert.throws(()=>agentOrder([...plan,{key:'too-deep',parent:'tool'}]),{status:413});
 assert.throws(()=>agentOrder(plan,2),{status:413});
 assert.throws(()=>agentOrder(Array.from({length:25},(_,i)=>({key:String(i)})),100),{status:413});
 assert.equal(agentInputSchema.safeParse({persona:'client-provided override'}).success,false);
});

test('P2 agent tools use real authorized versions and fresh consent around each delegated task',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const roster=experimentSnapshot();
 await replaceRoster(pool,roster);
 const actor={iss:roster.iss,sub:'S001',role:'学生端',courseIds:[]};
 const peer={...actor,sub:'S002'};
 const manager={...actor,sub:'A001',role:'管理端',permissions:['knowledge:manage']};
 const pin=({resourceId,revision})=>({resourceId,revision});
 const libraryBody={scope:'official',name:'数学课',intro:'',enabled:true,visibility:'public',entries:[],
  entities:[],relations:[],expectedRevision:0};
 const {libraryId}=await executeLibrary(pool,manager,randomUUID(),{kind:'create',body:libraryBody});
 const library={libraryId,revision:1};
 async function file(user,purpose,name,bytes){
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const {fileId}=await beginResourceFile(pool,user,randomUUID(),{size:bytes.length,name,purpose,sha256});
  await putResourcePart(pool,user,fileId,0,sha256,Buffer.from(bytes));
  await completeResourceFile(pool,user,fileId);
  return fileId;
 }
 async function create(user,kind,title,fields){
  return pin(await executeResource(pool,user,randomUUID(),{kind:'resource',body:{
   kind,title,text:'',indexed:false,published:false,expectedRevision:0,links:[],...fields}}));
 }
 const note=await create(actor,'note','个人',{text:'微积分 私人错题',indexed:true});
 const secret=await create(actor,'note','未授权',{text:'微积分 机密内容'});
 const voice=await create(actor,'voice','音色',{text:'speaker.personal'});
 const zip=exportSkillPackage(makeSkillPackage('tutor','问答','每次提问后给出一条类比。',[
  {path:'scripts/demo.js',encoding:'utf8',content:'throw Error("DO_NOT_RUN")'},
 ]));
 const skill=await create(manager,'skill','教学技能',{library,published:true,
  fileId:await file(manager,'skill','tutor.zip',zip)});
 const source=await create(manager,'knowledge','学习资料',{library,published:true,indexed:true,
  fileId:await file(manager,'knowledge','calculus.txt',Buffer.from('第一课\n微积分 的导数法则'))});
 const officialAvatar=await create(manager,'officialAvatar','辅导员',{text:'教学伙伴',published:true,library,links:[skill,source]});
 const {avatarId}=await executeAvatar(pool,actor,randomUUID(),{kind:'create',body:{
  name:'小助教',identity:'代数教师',intro:'',style:'耐心',values:'',boundaries:'',expectedRevision:0}});
 const mount=async(expectedRevision,links)=>executeResource(pool,actor,randomUUID(),
  {kind:'mount',avatarId,body:{avatarRevision:1,expectedRevision,links}});
 await mount(0,[skill,source,note,secret,voice]);
 const avatar={avatarId,avatarRevision:1,mountRevision:1};
 const selection={avatar,voice,memory:true,resources:[skill]};
 const run=(input,options)=>runAgent(pool,actor,input,'微积分',options);
 await t.test('delegated retrieval, filtered note, skill main, persona and explicitly selected voice',async()=>{
  const events=[];
  const result=await run(selection,{emit:async e=>{events.push(agentEventSchema.parse(e))}});
  assert.match(result.context,/每次提问后给出一条类比/);
  assert.match(result.context,/代数教师/);
  assert.match(result.context,/微积分 的导数法则/);
  assert.match(result.context,/私人错题/);
  assert.doesNotMatch(result.context,/机密内容|DO_NOT_RUN|speaker.personal/);
  assert.deepEqual(result.voice,{...voice,alias:'speaker.personal'});
  assert.equal(events.filter(e=>e.tool==='读取 SKILL.md'&&e.phase==='done').length,1);
  assert.equal(events.length,result.steps*2);
  for(let i=0;i<events.length;i+=2){
   assert.equal(events[i].step,i/2+1);
   assert.deepEqual(events[i+1],{...events[i],phase:'done'});
  }
  assert.doesNotMatch(JSON.stringify(events),/私人错题|代数教师|微积分|speaker.personal|DO_NOT_RUN/);
  assert.deepEqual(result.citations.map(c=>agentCitationSchema.parse(c).resourceId).sort(),[note.resourceId,source.resourceId].sort());
  assert.equal(result.citations.find(c=>c.resourceId===source.resourceId).location,'第 2 行');
  const limited=await run({avatar});
  assert.equal(limited.voice,undefined);
  assert.doesNotMatch(limited.context,/私人错题|机密内容/);
  assert.deepEqual(await run({}),{context:'',citations:[],steps:0});
  await snapshot(pool,client=>authorizeAgent(client,actor,selection,undefined,false));
 });
 await t.test('references cannot elevate permissions or silently follow a new revision',async()=>{
  await assert.rejects(runAgent(pool,peer,selection,'微积分'),{status:404});
  await assert.rejects(runAgent(pool,peer,{resources:[note],memory:true},'微积分'),{status:404});
  await assert.rejects(run({resources:[note]}),{status:403});
  await assert.rejects(run({resources:[secret],memory:true}),{status:403});
  await assert.rejects(run({resources:[voice]}),{status:400});
  await assert.rejects(run({voice:skill}),{status:400});
  await assert.rejects(run({avatar,resources:[{...skill,revision:2}]}),{status:409});
  await assert.rejects(run({avatar:{...avatar,avatarRevision:2}}),{status:409});
  await assert.rejects(run({avatar,officialAvatar}),{status:400});
  const result=await runAgent(pool,peer,{officialAvatar},'微积分');
  assert.match(result.context,/教学伙伴/);
  assert.match(result.context,/每次提问后给出一条类比/);
  assert.equal(result.citations[0].resourceId,source.resourceId);
 });
 await t.test('budget exhaustion and cancellation stop before generating any model input',async()=>{
  let emitted=0;
  await assert.rejects(run(selection,{maxSteps:3,emit:async()=>{emitted++}}),{status:413});
  assert.equal(emitted,0);
  await assert.rejects(run(selection,{maxChars:1}),{status:413});
  const controller=new AbortController();
  await assert.rejects(run(selection,{signal:controller.signal,emit:async()=>{controller.abort()}}),{name:'AbortError'});
 });
 await t.test('mount removal during delegated work invalidates output and replay, and roster policy is live',async()=>{
  let revoked=false;
  await assert.rejects(run(selection,{emit:async e=>{
   if(!revoked&&e.phase==='done'&&e.kind==='tool'){await mount(1,[]);revoked=true}
  }}),{status:409});
  assert.equal(revoked,true);
  await assert.rejects(inTransaction(pool,c=>authorizeAgent(c,actor,selection)),{status:409});
  await executeLibrary(pool,manager,randomUUID(),{kind:'save',libraryId,body:{...libraryBody,enabled:false,expectedRevision:1}});
  await assert.rejects(run({officialAvatar}),{status:404});
  await assert.rejects(run({resources:[skill]}),{status:404});
  const disabled=experimentSnapshot(2);
  disabled.accounts.find(a=>a.id===actor.sub).enabled=false;
  await replaceRoster(pool,disabled);
  await assert.rejects(run({}),{status:404});
 });
});
