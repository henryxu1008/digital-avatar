import test from 'node:test';
import assert from 'node:assert/strict';
import {studioStep,studioRequest,studioPlanInput,isDocumentPlan,isCardDeckPlan,cardDeckOutput} from '../shared/studio-batch.mjs';
import {teacherStudioId,teacherStudioKinds,teacherStudioContinuation,teacherDraftFields} from '../shared/teacher-studio.mjs';
import {checkStudioRecord} from '../src/studio-record.ts';
import {cardDeckFixture,fixtureCards} from './studio-card-deck-fixture.mjs';

const actor={iss:'test-school',sub:'T001',role:'教师端'};
const base={courseId:1,kind:'知识卡片与学习笔记',teacherConversation:{instructions:'控制在六张以内'},modelId:9,revision:1,deckMode:'课前预习',sources:[{id:'D1',material:'教材',section:'片段1',text:'教材片段用于验证原件。'}],sourceRefs:[{material:'教材',edition:'v1',revision:1,fileId:'9f41e11f-5616-4d35-82fd-03d75cd8b1b8'}],count:1,goal:'',avoidQuestion:''};
test('five optional teacher-instruction formats use one original grounded step and distinct versioned teacher intent',async()=>{
 for(const kind of teacherStudioKinds){
  const p={...base,kind},id=await teacherStudioId(actor,p);p.id=id;
  assert.ok(isCardDeckPlan(p));assert.equal(isDocumentPlan(p),false);
  assert.match(studioStep(p,[]).question,/控制在六张以内/);assert.ok(studioPlanInput(p).includes('控制在六张以内'));
  const cards=Array.from({length:kind==='记忆闪卡'?6:4},(_,i)=>({heading:'问题'+i,text:'原件',source:'D1',evidence:'教材片段',...(kind==='思维导图'?{parent:i?0:null}:{})}));
  const output=cardDeckOutput(p,JSON.stringify({cards}));assert.equal(output?.cards.length,cards.length);
  if(kind==='思维导图')assert.equal(output.cards[1].parent,0);
  const previous=teacherStudioContinuation(p,'a'.repeat(64),output);
  const continued={...p,teacherConversation:{instructions:'继续修改',continuation:previous}};continued.id=await teacherStudioId(actor,continued);
  const step=studioStep(continued,[]);assert.deepEqual(step.previousStudio.cards,previous.cards);
  if(kind==='思维导图')assert.equal(step.previousStudio.cards[1].parent,0);
  for(const modified of [{courseId:2},{kind:'自测题'},{modelId:10},{revision:2},{teacherConversation:{instructions:''}},{sourceRefs:[{...base.sourceRefs[0],revision:2}]}])assert.notEqual(id,await teacherStudioId(actor,{...p,...modified}));
  assert.notEqual(id,await teacherStudioId({...actor,sub:'T002'},p));assert.notEqual(id,await teacherStudioId({...actor,iss:'another'},p));
 }
});
test('teacher original edition → once → restore → save → source; student, revocation and another instruction remain isolated',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t),ownerId='T001',courseId=f.courseId,who={iss:f.env.SKILL_SESSION_ISSUER,sub:ownerId,role:'教师端'};
 await f.redis(['SET','wallet:units:'+ownerId,1000000]);
 const p=f.make('知识信息图',{teacherConversation:{instructions:'给新生的四点总结'}});p.id=await teacherStudioId(who,p);
 const send=async(body,user=ownerId)=>f.send(body,user);
 const req=(op,extra={})=>({action:'course-ai-studio-batch',op,courseId,ownerId,...extra});
 const submit={...f.op(p),ownerId};delete submit.context;
 assert.equal((await send({...submit,ownerId:'S001'},'S001')).status,403);
 assert.equal((await send({...submit,plan:{...p,teacherConversation:{instructions:'不同说明'}}})).status,400);
 const first=await send(submit);assert.equal(first.status,200,JSON.stringify(first));
 assert.equal((await send(submit)).status,200);
 let r;for(let i=0;i<150;i++){
  r=await send(req('restore',{id:p.id}));assert.equal(r.status,200,JSON.stringify(r));if(r.data.state==='completed')break;
  assert.notEqual(r.data.state,'failed',JSON.stringify(r));await new Promise(res=>setTimeout(res,150));
 }
 assert.ok((await checkStudioRecord(r.data,p.id,courseId)).artifact);
 assert.equal(f.calls.length,1);assert.match(f.calls[0].question,/给新生的四点总结/);
 assert.equal((await send(req('teacher-list',{saved:true}))).data.rows.length,0);
 const original=structuredClone(r.data);
 const draft=teacherDraftFields('新生教学成果（教师整理）',r.data.artifact.output);
 draft.cards[0].heading='教师修改的第一张标题';draft.cards[0].text='教师补充的要点。';
 const save=req('teacher-save',{id:p.id,digest:r.data.digest,expectedRevision:0,draft});
 const bad=await send({...save,draft:{...draft,cards:draft.cards.slice(1)}});assert.equal(bad.status,400);
 assert.equal((await send({...save,draft:{...draft,cards:[{...draft.cards[0],source:'other'},...draft.cards.slice(1)]}})).status,400);
 const wrote=await send(save);assert.equal(wrote.status,200,JSON.stringify(wrote));assert.equal(wrote.data.draft.revision,1);
 assert.deepEqual((await send(save)).data,wrote.data);
 assert.equal((await send({...save,draft:{...draft,title:'迟到的旧改动'}})).status,409);
 assert.deepEqual((await send(req('teacher-list',{saved:true}))).data.rows.map(v=>v.id),[p.id]);
 assert.equal((await send(req('teacher-list',{saved:true}))).data.rows[0].teacherDraftTitle,draft.title);
 assert.ok(!(await send(req('list'))).data.rows.some(v=>v.id===p.id));
 assert.equal((await send({...save,ownerId:'S001'},'S001')).status,403);
 assert.equal((await send({...save,ownerId:'T002'},'T002')).status,404);
 assert.equal((await send({...req('restore',{id:p.id}),ownerId:'T002'},'T002')).status,404);
 assert.equal((await send({...req('teacher-list',{saved:true}),ownerId:'T002'},'T002')).data.rows.length,0);
 const after=(await send(req('restore',{id:p.id}))).data;
 assert.equal(after.teacherDraft.revision,1);assert.equal(after.teacherDraft.cards[0].heading,draft.cards[0].heading);
 assert.deepEqual(after.artifact,original.artifact);assert.deepEqual(after.steps,original.steps);assert.deepEqual(after.plan,original.plan);
 const nextDraft={...draft,title:'教师再次确认的第二版'};
 const write2=await send({...save,expectedRevision:1,draft:nextDraft});assert.equal(write2.status,200);assert.equal(write2.data.draft.revision,2);
 assert.equal((await send(save)).status,409);
 assert.deepEqual((await send({...save,expectedRevision:1,draft:nextDraft})).data,write2.data);
 assert.equal((await send(submit)).status,200);assert.equal(f.calls.length,1);
 assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),998000);
 const continuation=teacherStudioContinuation(original.plan,original.digest,original.artifact.output);
 const follow=f.make('知识信息图',{teacherConversation:{instructions:'再整理为课堂复习卡',continuation}});follow.id=await teacherStudioId(who,follow);
 const makeFollow=async(overrides,actor=who)=>{
  const next={...follow,...overrides};next.id=await teacherStudioId(actor,next);const b={...f.op(next),ownerId:actor.sub};delete b.context;return b;
 };
 const wrong=await makeFollow({teacherConversation:{instructions:'换个上下文',continuation:{...continuation,cards:[{...continuation.cards[0],text:'伪造'},...continuation.cards.slice(1)]}}});
 assert.equal((await send(wrong)).status,409);
 assert.equal((await send(await makeFollow({}, {...who,sub:'T002'}),'T002')).status,404);
 const followBody=await makeFollow({});
 assert.equal((await send(followBody)).status,200);assert.equal((await send(followBody)).status,200);
 let continued;for(let i=0;i<150;i++){
  continued=await send(req('restore',{id:follow.id}));assert.equal(continued.status,200,JSON.stringify(continued));
  if(continued.data.state==='completed')break;
  assert.notEqual(continued.data.state,'failed',JSON.stringify(continued));await new Promise(res=>setTimeout(res,150));
 }
 assert.ok((await checkStudioRecord(continued.data,follow.id,courseId)).artifact);
 assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1].previousStudio.cards,continuation.cards);assert.match(f.calls[1].question,/再整理为课堂复习卡/);
 assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),996000);
 await f.revise(1,true);
 assert.equal((await send(req('restore',{id:p.id}))).status,404);
 assert.equal((await send(save)).status,404);assert.equal((await send(await makeFollow({teacherConversation:{instructions:'不同下一步',continuation}}))).status,404);
 assert.equal((await send(req('teacher-list',{saved:true}))).data.rows.length,0);assert.equal(f.calls.length,2);
});

test('each teacher output traverses the formal queue and the original material receipt with exactly one model operation',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t,{produce:input=>{
  const {cards}=fixtureCards(input.sources[0]);
  if(input.kind==='记忆闪卡')cards.push(...cards.slice(0,2).map((c,i)=>({...c,heading:'课堂复习'+i})));
  if(input.kind==='思维导图')cards.forEach((c,i)=>c.parent=i?0:null);
  return {cards};
 }});
 const ownerId='T001',actor={iss:f.env.SKILL_SESSION_ISSUER,sub:ownerId,role:'教师端'};
 await f.redis(['SET','wallet:units:T001',1000000]);
 for(const kind of teacherStudioKinds){
  const p=f.make(kind,{teacherConversation:{instructions:'仅使用已选课堂材料。'}});p.id=await teacherStudioId(actor,p);
  const submit={...f.op(p),ownerId};delete submit.context;
  const first=await f.send(submit,ownerId);assert.equal(first.status,200,JSON.stringify(first));
  let r;for(let i=0;i<180;i++){
   r=await f.send({action:'course-ai-studio-batch',op:'restore',courseId:f.courseId,ownerId,id:p.id},ownerId);
   assert.equal(r.status,200,JSON.stringify(r));
   if(r.data.state==='completed')break;
   assert.notEqual(r.data.state,'failed',JSON.stringify(r.data));await new Promise(v=>setTimeout(v,120));
  }
  const checked=await checkStudioRecord(r.data,p.id,f.courseId);assert.equal(checked.artifact?.output.kind,kind);
  assert.equal(checked.steps.length,1);assert.equal(checked.plan.sourceRefs[0].fileId,f.fileId);
  if(kind==='思维导图')assert.equal(checked.artifact.output.cards[1].parent,0);
  const draft=teacherDraftFields('教师整理 · '+kind,checked.artifact.output);draft.cards[0].text='教师整理的新版正文';
  const saved=await f.send({action:'course-ai-studio-batch',op:'teacher-save',ownerId,courseId:f.courseId,id:p.id,digest:checked.digest,expectedRevision:0,draft},ownerId);
  assert.equal(saved.status,200,JSON.stringify(saved));
  const restored=await f.send({action:'course-ai-studio-batch',op:'restore',courseId:f.courseId,ownerId,id:p.id},ownerId);
  assert.deepEqual(restored.data.artifact,checked.artifact);assert.deepEqual(restored.data.steps,checked.steps);
  assert.equal(restored.data.teacherDraft.cards[0].text,draft.cards[0].text);
 }
 assert.equal(f.calls.length,5);assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),990000);
});

test('teacher flashcard counts pin one original operation and six retains the historical id and receipt digest',async()=>{
 const old={...base,kind:'记忆闪卡'},six={...old,teacherConversation:{...old.teacherConversation,cardCount:6}};
 assert.equal(await teacherStudioId(actor,six),await teacherStudioId(actor,old));
 assert.equal(studioPlanInput(six),studioPlanInput(old));assert.deepEqual(studioStep(six,[]),studioStep(old,[]));
 const cards=n=>JSON.stringify({cards:Array.from({length:n},(_,i)=>({heading:'知识点'+(i+1),text:'答案',source:'D1',evidence:'教材片段'}))});
 for(const n of [1,6,7,20]){
  const plan={...old,teacherConversation:{...old.teacherConversation,cardCount:n}};
  if(n!==6){
   assert.notEqual(await teacherStudioId(actor,plan),await teacherStudioId(actor,old));
   assert.notEqual(studioPlanInput(plan),studioPlanInput(old));
   assert.equal(JSON.parse(studioRequest(plan,[]).input).cardCount,n);
  }
  assert.equal(plan.count,1);
  assert.equal(cardDeckOutput(plan,cards(n))?.cards.length,n);
  assert.equal(cardDeckOutput(plan,cards(n===6?7:6)),undefined);
 }
 for(const cardCount of [0,21,7.5])assert.throws(()=>studioPlanInput({...old,teacherConversation:{instructions:'',cardCount}}));
 assert.throws(()=>studioPlanInput({...six,kind:'课件PPT'}));
});

test('teacher selects 20 flashcards: HTTP admission, one model call, duplicate submit, saved draft, second-device read and continuation',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t,{produce:input=>({cards:Array.from({length:input.cardCount??6},(_,i)=>({heading:'知识点'+(i+1),text:'局部课堂验证',source:'D1',evidence:input.sources[0].text.slice(0,10)}))})});
 const ownerId='T001',who={iss:f.env.SKILL_SESSION_ISSUER,role:'教师端',sub:ownerId},op=(op,extra)=>({action:'course-ai-studio-batch',op,courseId:f.courseId,ownerId,...extra});
 await f.redis(['SET','wallet:units:'+ownerId,1000000]);
 const plan=f.make('记忆闪卡',{teacherConversation:{instructions:'每张检查一个概念',cardCount:20}});plan.id=await teacherStudioId(who,plan);
 const submit={...f.op(plan),ownerId};delete submit.context;
 for(const [kind,n] of [['记忆闪卡',0],['记忆闪卡',21],['课件PPT',20]]){
  const result=await f.send({...submit,plan:{...plan,kind,teacherConversation:{...plan.teacherConversation,cardCount:n}}},ownerId);
  assert.equal(result.status,400,JSON.stringify(result));
 }
 assert.equal((await f.send(submit,ownerId)).status,200);
 assert.equal((await f.send(submit,ownerId)).status,200);
 async function restore(p){for(let i=0;i<150;i++){
  const r=await f.send(op('restore',{id:p.id}),ownerId);assert.equal(r.status,200,JSON.stringify(r));
  if(r.data.state==='completed')return await checkStudioRecord(r.data,p.id,f.courseId);
  assert.notEqual(r.data.state,'failed',JSON.stringify(r));await new Promise(res=>setTimeout(res,150));
 }assert.fail('teacher job did not complete')}
 const record=await restore(plan);assert.equal(record.artifact.output.cards.length,20);
 assert.equal(record.steps.length,1);assert.deepEqual(f.calls.map(input=>input.cardCount),[20]);
 const save=op('teacher-save',{id:record.id,digest:record.digest,expectedRevision:0,draft:teacherDraftFields('20张卡片',record.artifact.output)});
 assert.equal((await f.send(save,ownerId)).status,200);assert.equal((await restore(plan)).teacherDraft.cards.length,20);
 const next=f.make('记忆闪卡',{teacherConversation:{instructions:'按原件复核',cardCount:20,continuation:teacherStudioContinuation(record.plan,record.digest,record.artifact.output)}});
 next.id=await teacherStudioId(who,next);const follow={...f.op(next),ownerId};delete follow.context;
 assert.equal((await f.send(follow,ownerId)).status,200);
 const second=await restore(next);assert.equal(second.artifact.output.cards.length,20);assert.equal(f.calls.length,2);assert.equal(f.calls[1].previousStudio.cards.length,20);
});
