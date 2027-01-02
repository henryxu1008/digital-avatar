import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {cardDeckFixture,fixtureCards,material,text,hash} from './studio-card-deck-fixture.mjs';
import {teacherStudioId,teacherDraftFields} from '../shared/teacher-studio.mjs';
import {zipSync,strToU8} from 'fflate';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {schoolFlashcardWeb} from './school-flashcard-web-fixture.mjs';
import {teacherFlashcardsPath,sharedFlashcardsPath} from '../shared/flashcard-publication.ts';

test('course flashcards require exact owner, shared original versions and target class; edits, lost acknowledgements and withdrawals do not rewrite receipts',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t),iss=f.env.SKILL_SESSION_ISSUER,actor={iss,sub:'T001',role:'教师端'};
 await f.redis(['SET','wallet:units:T001',1000000]);
 const p=f.make('记忆闪卡',{teacherConversation:{instructions:'课堂训练闪卡',cardCount:4}});p.id=await teacherStudioId(actor,p);
 const submit={...f.op(p),ownerId:'T001'};delete submit.context;
 assert.equal((await f.send(submit,'T001')).status,200);
 const restore=()=>f.send({action:'course-ai-studio-batch',op:'restore',id:p.id,ownerId:'T001',courseId:f.courseId},'T001');
 let r;for(let i=0;i<150;i++){r=await restore();assert.equal(r.status,200,JSON.stringify(r));if(r.data.state==='completed')break;assert.notEqual(r.data.state,'failed',JSON.stringify(r));await new Promise(res=>setTimeout(res,150))}
 assert.equal(r.data.state,'completed');const original=structuredClone(r.data);
 const source={kind:'course',courseId:f.courseId,digest:r.data.digest},url=teacherFlashcardsPath+'/'+p.id,query='?courseId='+f.courseId+'&digest='+r.data.digest;
 const runtime=await schoolFlashcardWeb(t,f);
 const call=async(user,path,status,opts={})=>{const res=await runtime.request(user,path,opts);assert.equal(res.status,status,path+' '+JSON.stringify(res));return res.data};
 const state=()=>call('T001',url+query,200),list=async(user)=>(await call(user,sharedFlashcardsPath,200)).items;
 const first=await state();assert.equal(first.revision,0);
 assert.deepEqual(first.targets.map(x=>x.courseId),[f.courseId],'same course group alone does not authorize the original document in another class');
 const draft=teacherDraftFields('教师审核闪卡第一版',r.data.artifact.output);draft.cards[0].text='作者修订的第一版答案。';
 const edit={source,expectedRevision:0,draft};
 // The only course draft writer remains the established Studio queue.
 // The web role may read settled tasks but may not alter original batch JSON.
 await call('T001',url+'/draft',403,{body:edit});
 await call('S001',url+'/draft',403,{body:edit});
 const save=async(who,expectedRevision,draft,status=200)=>{const r=await f.send({action:'course-ai-studio-batch',op:'teacher-save',id:p.id,digest:source.digest,ownerId:who,courseId:f.courseId,expectedRevision,draft},who);assert.equal(r.status,status,JSON.stringify(r));return r.data};
 await save('T002',0,draft,404);await save('S001',0,draft,403);await save('T001',0,{...draft,cards:draft.cards.slice(1)},400);
 assert.equal((await save('T001',0,draft)).draft.revision,1);
 assert.equal((await save('T001',0,draft)).draft.revision,1);
 const target=first.targets[0],targetPin={courseId:target.courseId,rosterVersion:target.rosterVersion};
 const pub={action:'publish',source,expectedVersion:0,draftRevision:1,targets:[targetPin]};
 await call('T001',url+'/publication',409,{body:{...pub,targets:[{...targetPin,courseId:f.otherCourseId}]}});
 assert.deepEqual(await list('S001'),[]);
 const key=randomUUID(),a=await call('T001',url+'/publication',200,{body:pub,key});
 assert.deepEqual(await call('T001',url+'/publication',200,{body:pub,key}),a);
 await call('T001',url+'/publication',409,{body:pub});
 await assert.rejects(f.pool.query('UPDATE teaching.flashcard_publications SET output=output'),{code:'55000'});
 await assert.rejects(f.pool.query('DELETE FROM teaching.flashcard_publications'),{code:'55000'});
 assert.equal((await list('S001')).length,1);assert.equal((await list('S002')).length,1);assert.equal((await list('S003')).length,0);
 assert.deepEqual((await call('S001',sharedFlashcardsPath+'/'+p.id+'?version=1',200)).cards[0],{heading:draft.cards[0].heading,text:draft.cards[0].text,source:material,label:'教师已核对 · '+original.artifact.output.cards[0].label});
 await call('S003',sharedFlashcardsPath+'/'+p.id+'?version=1',404);
 await call('T002',sharedFlashcardsPath+'/'+p.id+'?version=1',403);
 const second={...draft,title:'教师审核闪卡第二版',cards:draft.cards.map((c,i)=>i?c:{...c,text:'第二版答案'})};
 await save('T001',1,second);
 assert.equal((await list('S001'))[0].title,draft.title,'draft editing does not change released version');
 const pub2={...pub,expectedVersion:1,draftRevision:2};
 const secondKey=randomUUID();
 const [replayed,duplicate]=await Promise.all([call('T001',url+'/publication',200,{body:pub2,key:secondKey}),call('T001',url+'/publication',200,{body:pub2,key:secondKey})]);
 assert.deepEqual(replayed,duplicate);
 assert.equal((await list('S001'))[0].title,second.title);await call('S001',sharedFlashcardsPath+'/'+p.id+'?version=1',404);
 // Source teacher is no longer assigned to the origin course: students must
 // not inherit access via their own course membership or another instructor.
 const revoked=teachingSnapshot(2);revoked.iss=iss;revoked.courses[0].teacherIds=['T002'];
 await replaceRoster(f.pool,revoked);assert.equal((await list('S001')).length,0);
 await call('S001',sharedFlashcardsPath+'/'+p.id+'?version=2',404);
 const reinstated=teachingSnapshot(3);reinstated.iss=iss;
 await replaceRoster(f.pool,reinstated);assert.equal((await list('S001')).length,0,'teacher regrant does not silently re-publish an earlier class snapshot');
 const third=await state(),pub3={...pub2,expectedVersion:2,targets:[{courseId:f.courseId,rosterVersion:third.targets[0].rosterVersion}]};
 assert.equal((await call('T001',url+'/publication',200,{body:pub3})).version,3);
 assert.ok((await list('S001')).length);
 const departed=teachingSnapshot(4);departed.iss=iss;departed.classes[0].studentIds=['S002'];
 await replaceRoster(f.pool,departed);assert.equal((await list('S001')).length,0);assert.equal((await list('S002')).length,0,'changed class pin needs explicit republish');
 const roster=teachingSnapshot(5);roster.iss=iss;await replaceRoster(f.pool,roster);
 const fourth=await state(),pub4={...pub3,expectedVersion:3,targets:[{courseId:f.courseId,rosterVersion:fourth.targets[0].rosterVersion}]};
 assert.equal((await call('T001',url+'/publication',200,{body:pub4})).version,4);
 const withdrawal={action:'withdraw',expectedVersion:4},withdrawKey=randomUUID();
 const withdrew=await call('T001',url+'/publication',200,{body:withdrawal,key:withdrawKey});
 assert.deepEqual(await call('T001',url+'/publication',200,{body:withdrawal,key:withdrawKey}),withdrew);
 assert.equal((await list('S001')).length,0);await call('S001',sharedFlashcardsPath+'/'+p.id+'?version=4',404);
 const restored=await state();
 assert.equal((await call('T001',url+'/publication',200,{body:{...pub4,expectedVersion:5,targets:[{courseId:f.courseId,rosterVersion:restored.targets[0].rosterVersion}]}})).version,6);
 const stored=await restore();assert.deepEqual(stored.data.artifact,original.artifact);assert.deepEqual(stored.data.steps,original.steps);
 assert.equal(f.calls.length,1);assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),998000);
 // Same name, newer original edition does not validate the old cards.
 await f.revise(1);assert.equal((await list('S001')).length,0);
 await call('T001',url+query,404);
 await call('S001',sharedFlashcardsPath+'/'+p.id+'?version=6',404);
 const changedText=text+'这是重新上传的同名新文件。';
 const bytes=Buffer.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+changedText+'</w:t></w:r></w:p></w:body></w:document>')}));
 const teacherActor={...actor,courseIds:[f.courseId]};
 const {fileId}=await beginResourceFile(f.pool,teacherActor,randomUUID(),{name:material,purpose:'knowledge',size:bytes.length,sha256:hash(bytes)});
 await putResourcePart(f.pool,teacherActor,fileId,0,hash(bytes),bytes);await completeResourceFile(f.pool,teacherActor,fileId);assert.notEqual(fileId,f.fileId);
 const profile=await f.request('T001','/me?workspace=upstream'),section=profile.data.courses.find(c=>c.id===f.courseId);
 const uploaded=await f.request('T001','/courses/'+f.courseId+'/editions',{body:{id:f.edition,expected:2,remove:false,targets:[{courseId:f.courseId,rosterVersion:section.rosterVersion,bankVersion:section.bankVersion}],
 content:{kind:'material',name:material,book:'',chapter:'',fileId,text:changedText}}});
 assert.equal(uploaded.status,200,JSON.stringify(uploaded));assert.equal((await list('S001')).length,0);
 await call('S001',sharedFlashcardsPath+'/'+p.id+'?version=6',404);await runtime.close();
});
