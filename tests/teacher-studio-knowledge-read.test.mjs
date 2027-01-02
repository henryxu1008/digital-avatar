import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {cardDeckFixture,material,text as materialText,hash} from './studio-card-deck-fixture.mjs';
import {teacherStudioId,teacherDraftFields,teacherDraftPayload} from '../shared/teacher-studio.mjs';
import {resourceSchema,teacherStudioKnowledgeSourceSchema} from '../shared/resource-api.ts';
import {teacherStudioKnowledgeId} from '../server/teaching/teacher-studio-knowledge-id.ts';
import {resourceDetail,searchCandidates} from '../server/teaching/resource-read.ts';
import {runAgent} from '../server/teaching/agent-runtime.ts';
import {inTransaction} from '../server/teaching/db.ts';

const pin=({resourceId,revision})=>({resourceId,revision});
const avatar={name:'课程知识分身',intro:'',identity:'',values:'',style:'',boundaries:'',expectedRevision:0};
const library={scope:'personal',name:'已有本人的课程知识库',intro:'',enabled:true,visibility:'internal',entries:[],entities:[],relations:[],expectedRevision:0};
const word='studiooriginproof';
const term=(mode='text',params={})=>'/resources/search?'+new URLSearchParams({q:word,mode,...params});
const entry=(kind,title,patch={})=>({kind,title,text:'',indexed:false,published:false,links:[],expectedRevision:0,...patch});
const missing=(items,receipt)=>assert.ok(!items.some(r=>r.resourceId===receipt.resourceId));

test('teacher Studio-derived knowledge shares the official resource read, fragment, retrieval and mount authority; source withdrawal closes every path',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t),owner='T001',courseId=f.courseId,actor={iss:f.env.SKILL_SESSION_ISSUER,sub:owner,role:'教师端',courseIds:[courseId,f.otherCourseId]};
 await f.redis(['SET','wallet:units:'+owner,1000000]);
 async function call(path,{sub=owner,body,key=randomUUID()}={}){
  const role=sub.startsWith('T')?'教师端':'学生端';
  const response=await fetch(f.base+'/api/teaching/v1'+path,{method:body===undefined?'GET':'POST',
   headers:{authorization:f.authorization(sub),origin:f.env.PLATFORM_ORIGIN,'x-teaching-actor':encodeURIComponent(JSON.stringify([actor.iss,sub,role])),
    ...(body===undefined?{}:{'content-type':'application/json','idempotency-key':key})},
   body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,data:await response.json()};
 }
 async function expect(status,path,opts={}){
  const r=await call(path,opts);assert.equal(r.status,status,path+' '+JSON.stringify(r.data).slice(0,280));return r.data;
 }
 async function denied(path,body){
  const r=await call(path,{body});assert.ok([400,403,404,409].includes(r.status),path+' unexpectedly accepted: '+JSON.stringify(r));
 }
 const p=f.make('知识卡片与学习笔记',{teacherConversation:{instructions:'教师本人整理课程原件'}});p.id=await teacherStudioId(actor,p);
 const submit={...f.op(p),ownerId:owner};delete submit.context;
 const submitted=await f.send(submit,owner);assert.equal(submitted.status,200,JSON.stringify(submitted));
 let record;
 for(let i=0;i<180;i++){
  const r=await f.send({action:'course-ai-studio-batch',op:'restore',id:p.id,ownerId:owner,courseId},owner);
  assert.equal(r.status,200,JSON.stringify(r));record=r.data;
  if(record.state==='completed')break;assert.notEqual(record.state,'failed');await new Promise(r=>setTimeout(r,100));
 }
 assert.equal(record?.state,'completed');assert.equal(f.calls.length,1);
 const draft=teacherDraftFields('课程研修 · 私人整理稿',record.artifact.output);draft.cards[0].text=word+' 教师手工整理，仅本人课程可见。';
 const save={action:'course-ai-studio-batch',op:'teacher-save',id:p.id,ownerId:owner,courseId,digest:record.digest,expectedRevision:0,draft};
 const saved=await f.send(save,owner);assert.equal(saved.status,200,JSON.stringify(saved));assert.equal(saved.data.draft.revision,1);
 const {libraryId}=await expect(200,'/library-graphs',{body:library});
 const {avatarId}=await expect(200,'/avatars',{body:avatar});
 const mountPath='/avatars/'+avatarId+'/resources';
 const ordinary=await expect(200,'/resources',{body:entry('knowledge','已有原件条目',{fileId:f.fileId,library:{libraryId,revision:1},indexed:true})});
 await expect(200,mountPath,{body:{avatarRevision:1,expectedRevision:0,links:[pin(ordinary)]}});
 const input={courseId,taskId:p.id,digest:record.digest,draftRevision:1,draft,avatarId,avatarRevision:1,mountRevision:1,library:{libraryId,revision:1}};
 const key=randomUUID();
 const knowledge=await expect(200,'/resources/teacher-studio-knowledge',{body:input,key});
 assert.equal(knowledge.resourceId,teacherStudioKnowledgeId(actor,p.id,libraryId));assert.equal(knowledge.revision,1);
 assert.deepEqual(await expect(200,'/resources/receipts/'+key),knowledge);
 const path='/resources/'+knowledge.resourceId;
 const detail=resourceSchema.parse(await expect(200,path+'?revision=1'));
 assert.equal(detail.kind,'knowledge');assert.equal(detail.available,true);assert.equal(detail.indexed,true);assert.ok(detail.fragmentCount>0);
 assert.equal(detail.fileId,undefined);assert.equal(detail.file,undefined);assert.equal(detail.published,false);assert.equal(detail.title,draft.title);
 assert.match(detail.text,new RegExp(word));assert.ok(detail.text.includes(material));assert.equal(detail.privateMeta.source,'学习产物');
 assert.equal(detail.privateMeta.sourceId,p.id);assert.equal(detail.privateMeta.courseId,courseId);
 const provenance=teacherStudioKnowledgeSourceSchema.parse(detail.privateMeta.teacherStudio);
 assert.equal(provenance.draftRevision,1);assert.equal(provenance.taskId,p.id);assert.equal(provenance.digest,record.digest);
 assert.equal(provenance.draftHash,hash(teacherDraftPayload(draft)));
 const list=await expect(200,'/resources?kind=knowledge&q='+encodeURIComponent(draft.title));
 assert.equal(list.total,1);assert.equal(list.items[0].text,'');assert.deepEqual(list.items[0].privateMeta.teacherStudio,provenance);
 const fragments=await expect(200,path+'/fragments?revision=1');
 assert.ok(fragments.items.some(fr=>fr.text.includes(word)));assert.equal(fragments.total,detail.fragmentCount);
 await expect(404,path+'?revision=2');await expect(404,path+'/fragments?revision=2');await expect(404,path+'/content?revision=1');
 const linked=await expect(200,mountPath);assert.equal(linked.revision,2);assert.equal(linked.unavailable,0);assert.deepEqual(linked.links,[pin(ordinary),pin(knowledge)]);
 for(const mode of ['text','vector','hybrid'])for(const scope of [{},{libraryId},{avatarId}]){
  const {items}=await expect(200,term(mode,scope));
  assert.ok(items.some(r=>r.resourceId===knowledge.resourceId&&r.revision===1&&r.text.includes(word)),mode+JSON.stringify(scope));
 }
 const agent={avatar:{avatarId,avatarRevision:1,mountRevision:2}};
 const context=await runAgent(f.pool,actor,agent,word);
 assert.ok(context.citations.some(r=>r.resourceId===knowledge.resourceId&&r.revision===1&&r.text.includes(word)));
 for(const sub of ['T002','S001']){
  for(const url of [path,path+'/fragments?revision=1',path+'/content?revision=1',mountPath,'/resources/receipts/'+key])await expect(404,url,{sub});
  missing((await expect(200,'/resources?kind=knowledge',{sub})).items,knowledge);
  missing((await expect(200,term('text'),{sub})).items,knowledge);
 }
 // A browser may neither create arbitrary provenance nor detach the existing
 // source using the ordinary resource editor, even with a valid owned file.
 await denied('/resources',entry('knowledge','伪造出处',{fileId:f.fileId,library:input.library,indexed:true,privateMeta:detail.privateMeta}));
 await denied('/resources',entry('knowledge','无标记的学习产物',{fileId:f.fileId,library:input.library,indexed:true,privateMeta:{kind:'knowledge',courseId,source:'学习产物',sourceId:p.id,enabled:true}}));
 await denied('/resources',entry('knowledge','摘除来源',{resourceId:knowledge.resourceId,expectedRevision:1,fileId:f.fileId,library:input.library,indexed:true,privateMeta:{kind:'knowledge',source:'手工文本',enabled:true}}));
 const note=await expect(200,'/resources/studio-note',{body:{courseId,taskId:p.id,digest:record.digest,draft}});
 const savedNote=await expect(200,'/resources/'+note.resourceId);
 assert.equal(savedNote.privateMeta.studio.taskId,p.id);
 await denied('/resources',entry('knowledge','复制来源受限笔记',{fileId:f.fileId,library:input.library,indexed:true,privateMeta:{kind:'knowledge',courseId,source:'学习笔记',sourceId:note.resourceId,enabled:true}}));
 // A later editable main draft cannot silently change the exported snapshot.
 const changed={...draft,title:'已整理的新主稿',cards:draft.cards.map((c,i)=>i===0?{...c,text:'另一个正文'}:c)};
 const newDraft=await f.send({...save,expectedRevision:1,draft:changed},owner);assert.equal(newDraft.status,200);assert.equal(newDraft.data.draft.revision,2);
 assert.deepEqual((await expect(200,path)).privateMeta.teacherStudio,provenance);assert.match((await expect(200,path)).text,new RegExp(word));
 const cached=await resourceDetail(f.pool,actor,knowledge.resourceId,undefined,1);
 // Disable the selected private library first; owner list, fragments, agent
 // retrieval and original exact mount no longer expose the derived body.
 await expect(200,'/library-graphs/'+libraryId,{body:{...library,expectedRevision:1,enabled:false,privateAction:'archive'}});
 for(const url of [path,path+'/fragments?revision=1'])await expect(404,url);
 missing((await expect(200,'/resources?kind=knowledge')).items,knowledge);
 missing((await expect(200,term())).items,knowledge);
 assert.equal((await expect(200,mountPath)).unavailable,2);
 await assert.rejects(inTransaction(f.pool,c=>searchCandidates(c,actor,[cached])),e=>e?.status===404);
 await assert.rejects(runAgent(f.pool,actor,agent,word),e=>[403,404,409].includes(e?.status));
 await expect(200,'/library-graphs/'+libraryId,{body:{...library,expectedRevision:2}});
 // A newly confirmed owner may still see the old private record for repair,
 // but its retired library generation never revives the exact old pin.
 const retired=await expect(200,path);assert.equal(retired.available,false);
 missing((await expect(200,term())).items,knowledge);assert.equal((await expect(200,mountPath)).unavailable,2);
 // Withdrawal of the original exact course material hides the derived note
 // and derived knowledge in every API, regardless of later library repairs.
 await f.revise(1,true);
 for(const url of [path,path+'/fragments?revision=1',path+'/content?revision=1','/resources/'+note.resourceId])await expect(404,url);
 missing((await expect(200,'/resources?kind=knowledge')).items,knowledge);
 for(const scope of [{},{libraryId},{avatarId}])missing((await expect(200,term('text',scope))).items,knowledge);
 await assert.rejects(inTransaction(f.pool,c=>searchCandidates(c,actor,[cached])),e=>e?.status===404);
 await assert.rejects(runAgent(f.pool,actor,agent,word),e=>[403,404,409].includes(e?.status));
 const me=await expect(200,'/me?workspace=upstream');
 const {rosterVersion,bankVersion}=me.courses.find(c=>c.id===courseId);
 await expect(200,'/courses/'+courseId+'/editions',{body:{id:'teacher-'+randomUUID(),expected:0,remove:false,
  targets:[{courseId,rosterVersion,bankVersion}],content:{kind:'material',name:material,book:'',chapter:'',fileId:f.fileId,text:materialText}}});
 await expect(404,path);missing((await expect(200,term())).items,knowledge);
 assert.equal(f.calls.length,1);assert.equal(Number(await f.redis(['GET','wallet:units:'+owner])),998000);
});
