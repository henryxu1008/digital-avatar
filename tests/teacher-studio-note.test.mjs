import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {teacherStudioKinds,teacherStudioId,teacherDraftFields} from '../shared/teacher-studio.mjs';
import {cardDeckFixture,fixtureCards} from './studio-card-deck-fixture.mjs';

test('teacher Studio edited copies become private durable notes without changing generated results or charges',{timeout:240000},async t=>{
 const f=await cardDeckFixture(t,{produce:input=>{
  const {cards}=fixtureCards(input.sources[0]);
  if(input.kind==='记忆闪卡')cards.push(...cards.slice(0,2).map((c,i)=>({...c,heading:'课堂复习'+i})));
  if(input.kind==='思维导图')cards.forEach((c,i)=>c.parent=i?0:null);
  return {cards};
 }});
 const owner='T001',courseId=f.courseId,actor={iss:f.env.SKILL_SESSION_ISSUER,sub:owner,role:'教师端'};
 await f.redis(['SET','wallet:units:'+owner,1000000]);
 const save=(body,key=randomUUID(),who=owner)=>f.request(who,'/resources/studio-note',{body,key});
 const read=(id,who=owner)=>f.request(who,'/resources/'+id);
 const list=(who=owner)=>f.request(who,'/resources?kind=note');
 const req=(op,body)=>({action:'course-ai-studio-batch',op,courseId,ownerId:owner,...body});
 const saved=[];
 for(const kind of teacherStudioKinds){
  const p=f.make(kind,{teacherConversation:{instructions:'只整理本课程原件'}});p.id=await teacherStudioId(actor,p);
  const submit={...f.op(p),ownerId:owner};delete submit.context;
  const accepted=await f.send(submit,owner);assert.equal(accepted.status,200,JSON.stringify(accepted.data));
  let original;for(let i=0;i<150;i++){
   const response=await f.send(req('restore',{id:p.id}),owner);
   assert.equal(response.status,200,JSON.stringify(response.data));original=response.data;
   if(original.state==='completed')break;
   assert.notEqual(original.state,'failed',JSON.stringify(original));await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(original.state,'completed');
  const balance=await f.redis(['GET','wallet:units:'+owner]),usage=await f.redis(['LLEN','skill:usage:'+owner]),calls=f.calls.length;
  const draft=teacherDraftFields('教师整理 · '+kind,original.artifact.output);draft.cards[0].heading='教师自拟标题';draft.cards[0].text='教师补充，不是原模型生成的证据。';
  const body={courseId,taskId:p.id,digest:original.digest,draft};
  if(!saved.length){
   assert.ok([403,404].includes((await save(body,randomUUID(),'S001')).status));
   assert.equal((await save(body,randomUUID(),'T002')).status,404);
   assert.equal((await save({...body,digest:'0'.repeat(64)})).status,409);
   assert.equal((await save({...body,draft:{...draft,cards:draft.cards.slice(1)}})).status,400);
   assert.equal((await save({...body,draft:{...draft,cards:[{...draft.cards[0],source:'伪造'},...draft.cards.slice(1)]}})).status,400);
  }
  const key=randomUUID(),writes=await Promise.all([save(body,key),save(body,key),save(body)]);
  for(const response of writes)assert.equal(response.status,200,JSON.stringify(response.data));
  assert.deepEqual(writes[0].data,writes[1].data);
  assert.equal(new Set(writes.map(w=>w.data.resourceId)).size,1);
  const id=writes[0].data.resourceId,note=await read(id);
  assert.equal(note.status,200);assert.equal(note.data.title,draft.title);
  assert.equal(note.data.revision,1);assert.equal(note.data.published,false);assert.equal(note.data.indexed,false);
  assert.match(note.data.text,/教师自拟标题\n教师补充，不是原模型生成的证据。\n原生成引用（教师已整理）：/);
  assert.equal(note.data.privateMeta.studio.taskId,p.id);assert.equal(note.data.privateMeta.studio.digest,original.digest);
  assert.equal(note.data.privateMeta.studio.sources[0].fileId,f.fileId);
  assert.match(note.data.privateMeta.studio.teacherDraftHash,/^[a-f0-9]{64}$/);
  const current=(await f.send(req('restore',{id:p.id}),owner)).data;
  assert.deepEqual(current.artifact,original.artifact);assert.deepEqual(current.steps,original.steps);
  assert.equal(current.teacherDraft,undefined);
  assert.equal(await f.redis(['GET','wallet:units:'+owner]),balance);
  assert.equal(await f.redis(['LLEN','skill:usage:'+owner]),usage);assert.equal(f.calls.length,calls);
  // A saved main draft may change later. The original note's copy is stable.
  const next={...draft,title:draft.title+' 第二版',cards:[{...draft.cards[0],text:'后续修改，与第一版正文不同。'},...draft.cards.slice(1)]};
  const update=await f.send(req('teacher-save',{id:p.id,digest:original.digest,expectedRevision:0,draft:next}),owner);
  assert.equal(update.status,200,JSON.stringify(update.data));
  assert.deepEqual((await read(id)).data,note.data);
  if(!saved.length){
   const copy=await save({...body,draft:next});assert.equal(copy.status,200,JSON.stringify(copy.data));
   assert.notEqual(copy.data.resourceId,id);
   assert.match((await read(copy.data.resourceId)).data.text,/后续修改，与第一版正文不同/);
   assert.notEqual((await read(copy.data.resourceId)).data.privateMeta.studio.teacherDraftHash,note.data.privateMeta.studio.teacherDraftHash);
   const manual={kind:'note',title:'自己再补充',text:note.data.text+'\n笔记层补充',resourceId:id,expectedRevision:1,indexed:false,published:false,links:[]};
   assert.equal((await f.request(owner,'/resources',{body:{...manual,privateMeta:note.data.privateMeta}})).status,400,'browser cannot set original provenance');
   assert.equal((await f.request(owner,'/resources',{body:{...manual,privateMeta:{kind:'note'}}})).status,409,'cannot detach the original course');
   const edited=await f.request(owner,'/resources',{body:{...manual,privateMeta:{kind:'note',courseId,material:note.data.privateMeta.material}}});
   assert.equal(edited.status,200,JSON.stringify(edited.data));
   assert.deepEqual((await read(id)).data.privateMeta.studio,note.data.privateMeta.studio);
   assert.equal((await save(body)).data.revision,2);
   assert.equal((await read(id)).data.text,manual.text,'replayed export must not overwrite a separately edited note');
   saved.push(copy.data.resourceId);
  }
  saved.push(id);
  assert.equal((await read(id,'S001')).status,404);assert.equal((await read(id,'T002')).status,404);
  assert.equal(await f.redis(['GET','wallet:units:'+owner]),balance);
  assert.equal(await f.redis(['LLEN','skill:usage:'+owner]),usage);assert.equal(f.calls.length,calls);
 }
 // Reopen the authoritative resource API in a fresh HTTP process. The real
 // Studio queue/fixture gateway is a separate service, not the read process.
 delete f.env.STUDIO_BATCH_ENABLED;
 await f.restart();
 const rows=(await list()).data.items;
 assert.ok(saved.every(id=>rows.some(n=>n.resourceId===id)));
 assert.ok(!(await list('S001')).data.items.some(n=>saved.includes(n.resourceId)));
 assert.ok(!(await list('T002')).data.items.some(n=>saved.includes(n.resourceId)));
 for(const id of saved)assert.equal((await read(id)).status,200);
 await f.revise(1,true);
 for(const id of saved)assert.equal((await read(id)).status,404);
 assert.ok(!(await list()).data.items.some(n=>saved.includes(n.resourceId)));
 assert.equal(f.calls.length,teacherStudioKinds.length);
 assert.equal(Number(await f.redis(['GET','wallet:units:'+owner])),1000000-2000*teacherStudioKinds.length);
});
