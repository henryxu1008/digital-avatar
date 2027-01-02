import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {schoolVisionFixture} from './school-vision-fixture.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

export async function faqTurn(f){
 const me=await f.call('S001','/me'),courseId=me.courses[0].id,discussionId=randomUUID();
 await f.call('S001','/courses/'+courseId+'/questions',200,{questionId:discussionId,question:'什么是泛化能力？',publishedOnly:true});
 return {courseId,discussionId,path:'/resources/course-note/'+courseId+'/'+discussionId};
}
test('formal student course reply edited privately: exact source, runtime ACL, second device, replay, withdrawal and no paid call',{timeout:240000},async t=>{
 const f=await schoolVisionFixture(t);
 try{
  const {courseId,discussionId,path}=await faqTurn(f),before=await f.funds('S001');
  const original=await f.call('S001',path);
  assert.equal(original.source.discussionId,discussionId);
  assert.match(original.answer,/模型对新数据保持预测能力的表现/);
  assert.equal(original.note,undefined);
  await f.call('S002',path,404);await f.call('T001',path,404);
  const body={source:original.source,expectedRevision:0,content:'本人修订后的泛化笔记'},key=randomUUID();
  await f.call('S001',path,409,{...body,source:{...body.source,digest:'0'.repeat(64)}});
  const first=await f.call('S001',path,200,body,key);
  const view=await f.call('S001b',path);
  assert.equal(view.answer,original.answer);
  assert.equal(view.note.resourceId,first.resourceId);
  assert.equal(view.note.text,body.content);
  assert.equal(view.note.privateMeta.courseDiscussion.digest,original.source.digest);
  const second=await f.call('S001b',path,200,{...body,expectedRevision:first.revision,content:'第二台设备修订'});
  assert.equal(second.resourceId,first.resourceId);
  assert.equal(second.revision,first.revision+1);
  assert.deepEqual(await f.call('S001',path,200,body,key),first);
  await f.call('S001',path,409,{...body,content:'旧版本不同内容'});
  const read=await f.call('S001','/resources/'+first.resourceId);
  assert.equal(read.text,'第二台设备修订');
  assert.equal((await f.call('S001','/resources?kind=note')).items.filter(r=>r.resourceId===first.resourceId).length,1);
  await f.call('S002','/resources/'+first.resourceId,404);
  await f.call('S001','/resources',400,{kind:'note',title:'冒用原始课程来源',text:'假记录',indexed:false,published:false,
   links:[],expectedRevision:0,privateMeta:{kind:'note',courseId,courseDiscussion:original.source}});
  const library=await f.call('S001','/library-graphs',200,{scope:'personal',name:'私人测试知识库',intro:'',enabled:true,visibility:'internal',entries:[],entities:[],relations:[],expectedRevision:0});
  const rejected=await f.call('S001','/resources',403,{kind:'knowledge',title:'转存受限笔记',text:read.text,indexed:false,published:false,
   links:[],expectedRevision:0,fileId:randomUUID(),library:{libraryId:library.libraryId,revision:library.revision},privateMeta:{kind:'knowledge',source:'学习笔记',sourceId:read.resourceId,enabled:false}});
  assert.equal(rejected.error,'课程答疑笔记来源受限，不能直接添加到知识库。');
  const archive=await f.call('S001','/resources/'+first.resourceId+'/archive',200,{expectedRevision:second.revision});
  await f.call('S001',path,409,body,key);
  assert.equal((await f.call('S001',path)).note.archived,true);
  const restored=await f.call('S001',path,200,{...body,expectedRevision:archive.revision,content:'明确恢复并修改'});
  assert.equal(restored.resourceId,first.resourceId);
  assert.equal((await f.call('S001b',path)).note.text,'明确恢复并修改');
  const current=(await f.call('S001',path)).note;
  await f.call('S001','/resources',409,{kind:'note',title:current.title,text:'修改来源',resourceId:current.resourceId,indexed:true,
   published:false,links:[],expectedRevision:current.revision,privateMeta:{kind:'note',courseId}});
  const next={...teachingSnapshot(2),iss:f.api.env.SKILL_SESSION_ISSUER};
  for(const acct of next.accounts)if(['S001','S002','T001'].includes(acct.id)){acct.oidcSubject=acct.id;acct.oidcPermissions=['memory:use']}
  next.classes[0].studentIds=next.classes[0].studentIds.filter(id=>id!=='S001');
  next.classes[1].studentIds.push('S001');
  await replaceRoster(f.api.pool,next);
  await f.call('S001b',path,404);
  await f.call('S001','/resources/'+first.resourceId,404);
  await f.call('S001',path,404,body,key);
  assert.equal((await f.call('S001','/resources?kind=note')).items.some(r=>r.resourceId===first.resourceId),false);
  assert.equal(f.state.calls,0);assert.equal(await f.funds('S001'),before);
 }finally{await f.close()}
});
