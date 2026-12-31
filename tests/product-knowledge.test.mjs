import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveAvatarCapabilities} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveKnowledge,knowledgeFor,addKnowledgeEntry,setKnowledgeEntryEnabled,updateKnowledgeText} from '../src/personal-knowledge.ts';
import {productKnowledgeOptions,productMountedKnowledge,productPublicReleaseOptions,productKnowledgeIssue,productKnowledgeMatches} from '../src/product-knowledge.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor,trainingPublishIssue} from '../src/training-commerce.ts';
import {marketEntries,serviceTurnEstimate,openVisitorAccount,startMarketConversation,appendMarketMessage} from '../src/market-conversations.ts';
import {readServiceRetrieval} from '../src/service-retrieval.ts';
import {grsaiMarketMessages} from '../src/grsai-market.ts';

function setup(){
 let s=seedStore();const owner=activeUser(s,'T001'),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,owner,{name:'知识分身',intro:'教学',visibility:'仅自己'});
 const avatarId=s.personal[owner.id].avatars.at(-1).id;
 s=bindSkill(s,owner,'builtin-outline',avatarId,true);
 s=saveKnowledge(s,owner,{name:'公共经济学',intro:''});
 const base=knowledgeFor(s,owner)[0];
 s=addKnowledgeEntry(s,owner,base.id,{sourceType:'手工文本',title:'税收原则',content:'税收原则包括公平原则和效率原则。'});
 const entry=knowledgeFor(s,owner)[0].entries[0];
 s=saveAvatarCapabilities(s,owner,avatarId,[base.id],[]);
 const grant={baseId:base.id,entryId:entry.id,updatedAt:entry.updatedAt};
 const product={name:'税收辅导',description:'解释税收原则',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}};
 return {s,owner,admin,base,entry,grant,product};
}

test('knowledge is private until explicitly granted, mounted and current',()=>{
 let {s,owner,base,entry,grant,product}=setup();
 assert.deepEqual(productKnowledgeMatches(s,owner.id,product,'税收原则'),[]);
 assert.equal(productKnowledgeOptions(s,activeUser(s,'S001'),product).length,0);
 const selected={...product,knowledgeGrants:[grant]};
 assert.equal(productKnowledgeIssue(s,owner,selected),undefined);
 assert.ok(productKnowledgeMatches(s,owner.id,selected,'税收原则')[0].text.includes('公平'));
 assert.ok(productKnowledgeIssue(s,owner,{...selected,knowledgeGrants:[grant,grant]}));
 const changed=updateKnowledgeText(s,owner,base.id,entry.id,{title:entry.title,content:'更新后的税收原则',updatedAt:entry.updatedAt});
 assert.ok(productKnowledgeIssue(changed,owner,selected));
 assert.deepEqual(productKnowledgeMatches(changed,owner.id,selected,'税收原则'),[]);
 const disabled=setKnowledgeEntryEnabled(s,owner,base.id,entry.id,false);
 assert.deepEqual(productKnowledgeMatches(disabled,owner.id,selected,'税收原则'),[]);
 const unmounted=saveAvatarCapabilities(s,owner,product.avatarId,[],[]);
 assert.deepEqual(productKnowledgeMatches(unmounted,owner.id,selected,'税收原则'),[]);
});

test('mounted libraries remain visible when no entries are eligible for the service',()=>{
 const {s,owner,base,product}=setup();
 assert.deepEqual(productMountedKnowledge(s,owner,product),[{id:base.id,name:base.name,count:1,reason:''}]);
 const disabled={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],knowledgeBases:s.personal[owner.id].knowledgeBases.map(b=>b.id===base.id?{...b,entries:b.entries.map(e=>({...e,enabled:false}))}:b)}}};
 assert.deepEqual(productMountedKnowledge(disabled,owner,product),[{id:base.id,name:base.name,count:0,reason:'资料均已停用'}]);
});

test('submission retains mounted library names for review without granting empty libraries',()=>{
 let {s,owner,base,product}=setup();
 s={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],knowledgeBases:s.personal[owner.id].knowledgeBases.map(b=>b.id===base.id?{...b,entries:[]}:b)}}};
 s=saveTrainingProduct(s,owner,product);
 const id=productsFor(s,owner)[0].id;
 s=changeTrainingProduct(s,owner,id,'submit');
 const submitted=productsFor(s,owner)[0];
 assert.equal(submitted.status,'待审核');
 assert.deepEqual(submitted.knowledgeMountSnapshot,[{id:base.id,name:base.name}]);
 assert.deepEqual(productKnowledgeMatches(s,owner.id,submitted,'公共经济学'),[]);
});

test('approved product uses only granted text in model prompt and metered visitor conversation',()=>{
 let {s,owner,admin,grant,product}=setup();
 s=saveTrainingProduct(s,owner,{...product,knowledgeGrants:[grant]});
 const id=productsFor(s,owner)[0].id;
 s=changeTrainingProduct(s,owner,id,'submit');
 s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 const entry=marketEntries(s,[]).find(e=>e.key==='service:'+owner.id+':'+id);
 assert.ok(entry);
 assert.ok(grsaiMarketMessages(s,entry,'visitor:V001','解释税收原则','课堂答疑')[0].content.includes('公平原则'));
 const quote=serviceTurnEstimate(s,entry,'visitor:V001','解释税收原则');
 assert.equal(quote.source.kind,'知识库');assert.ok(quote.points>0);
 s=openVisitorAccount(s,'V001');const principal={visitorId:'V001'};
 const started=startMarketConversation(s,principal,[],entry.key);assert.ok(started.id);
 const next=appendMarketMessage(started.store,principal,[],entry.key,'解释税收原则',undefined,started.id);
 const messages=next.marketConversations.find(c=>c.id===started.id).messages;
 assert.equal(messages.at(-1).courseSource.kind,'知识库');
 assert.ok(messages.at(-1).text.includes('公平原则'));
 assert.ok(next.serviceUsage[0].points>0);
});

test('group-expanded prompts keep the original question for product knowledge lookup',async()=>{
 let {s,owner,admin,grant,product}=setup();
 s=saveTrainingProduct(s,owner,{...product,knowledgeGrants:[grant]});
 const id=productsFor(s,owner)[0].id;s=changeTrainingProduct(s,owner,id,'submit');s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 const entry=marketEntries(s,[]).find(e=>e.key==='service:'+owner.id+':'+id),question='解释税收原则的公平和效率含义',input='你是小组讨论智能体。讨论记录：成员：税制有什么作用？\n\n当前提问：@知识分身 '+question;
 const refs=await readServiceRetrieval(s,entry,'visitor:V001',question,undefined,undefined,input);
 assert.equal(refs.groupQuestion,question);assert.equal(refs.input,input);
 const messages=grsaiMarketMessages(s,entry,'visitor:V001',input,'课堂答疑',undefined,undefined,undefined,undefined,refs);
 assert.match(messages[0].content,/本轮命中知识库是本服务的回答依据/);
 assert.match(messages[0].content,/税收原则包括公平原则和效率原则/);
 const quote=serviceTurnEstimate(s,entry,'visitor:V001',input,undefined,'课堂答疑',undefined,undefined,undefined,false,refs);
 assert.equal(quote.source.kind,'知识库');assert.match(quote.knowledgeExcerpt,/公平原则/);
});

test('course-derived entries cannot be granted to public or unrelated course products',()=>{
 let {s,owner,base,entry,grant,product}=setup();
 s={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],knowledgeBases:knowledgeFor(s,owner).map(b=>b.id===base.id?{...b,entries:b.entries.map(e=>e.id===entry.id?{...e,courseId:1,courseName:'课程'}:e)}:b)}}};
 const selected={...product,knowledgeGrants:[grant]};
 assert.ok(productKnowledgeIssue(s,owner,selected));
 assert.deepEqual(productKnowledgeMatches(s,owner.id,selected,'税收原则'),[]);
 assert.ok(productKnowledgeIssue(s,owner,{...selected,policy:{...product.policy,courseId:2}}));
 assert.equal(productKnowledgeIssue(s,owner,{...selected,policy:{...product.policy,courseId:1}}),undefined);
});

test('a teacher can explicitly request public review of a current course document',()=>{
 let {s,owner,base,entry,grant,product}=setup();
 const course=s.courses.find(c=>c.id===1),material=course.materials[0],asset=course.materialAssets[material];
 s={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],knowledgeBases:knowledgeFor(s,owner).map(b=>b.id===base.id?{...b,entries:b.entries.map(e=>e.id===entry.id?{...e,sourceType:'课程资料',courseId:1,courseName:course.name,sourceMaterials:[material],sourceVersions:{[material]:asset.id}}:e)}:b)}}};
 assert.equal(productPublicReleaseOptions(s,owner,product).length,1);
 assert.ok(productKnowledgeIssue(s,owner,{...product,knowledgeGrants:[grant]}));
 const released={...product,knowledgeGrants:[{...grant,publicReleaseConfirmedAt:new Date().toISOString()}]};
 assert.equal(productKnowledgeIssue(s,owner,released),undefined);
 assert.ok(productKnowledgeMatches(s,owner.id,released,'税收原则').length);
 const revoked={...s,courses:s.courses.map(c=>c.id===1?{...c,materialAssets:{}}:c)};
 assert.ok(productKnowledgeIssue(revoked,owner,released));
 assert.equal(productPublicReleaseOptions(s,activeUser(s,'S001'),product).length,0);
});

test('a group turn keeps the same original lookup and citation for quote, validation, generation and settlement',async()=>{
 const {createRoom,roomsFor,sendRoomMessage}=await import('../src/discussion-rooms.ts');
 const {sendRoomServiceMessage}=await import('../src/room-service.ts');
 const {serviceSendIssue}=await import('../src/market-conversations.ts');
 const {readServiceRetrieval}=await import('../src/service-retrieval.ts');
 let {s,owner,admin,grant,product}=setup();
 const buyer=activeUser(s,'S001'),peer=activeUser(s,'S003');
 s=saveTrainingProduct(s,owner,{...product,knowledgeGrants:[grant]});
 const id=productsFor(s,owner)[0].id;
 s=changeTrainingProduct(s,owner,id,'submit');
 s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 const entry=marketEntries(s,[]).find(e=>e.key==='service:'+owner.id+':'+id);
 const room=createRoom(s,buyer,[],{name:'讨论',studentIds:[peer.id],agentIds:[]});
 const question='税收原则',text='@税收辅导 '+question;
 const prompt='讨论记录：上次讨论的是高等数学的偏微分方程，不要复述历史。当前问题：'+question;
 const retrieval=await readServiceRetrieval(s,entry,buyer.id,question,undefined,undefined,prompt);
 assert.equal(retrieval.groupQuestion,question);
 assert.equal(retrieval.input,prompt);
 assert.deepEqual(retrieval.memories,[]);
 const quote=serviceTurnEstimate(s,entry,buyer.id,prompt,undefined,'课堂答疑',undefined,undefined,undefined,false,retrieval);
 assert.equal(quote.source.kind,'知识库');
 assert.equal(serviceSendIssue(s,{userId:buyer.id},[],entry.key,prompt,undefined,'课堂答疑',undefined,undefined,false,retrieval),undefined);
 const model=grsaiMarketMessages(s,entry,buyer.id,prompt,'课堂答疑',undefined,undefined,undefined,undefined,retrieval);
 assert.match(model[0].content,/公平原则/);
 assert.equal(model.at(-1).content,prompt);
 const sent=sendRoomMessage(room.store,buyer,[],room.id,text);
 const message=roomsFor(sent,buyer,[]).find(r=>r.id===room.id).messages.at(-1);
 const commit=state=>sendRoomServiceMessage(state,buyer,[],room.id,text,entry.key,undefined,undefined,[],prompt,message.id,undefined,undefined,retrieval);
 const saved=commit(sent);
 assert.deepEqual(roomsFor(saved,buyer,[]).find(r=>r.id===room.id).messages.at(-1).serviceReply.courseSource,quote.source);
 assert.equal(commit(saved),saved);
 assert.equal(serviceTurnEstimate(s,entry,buyer.id,prompt+'旧记录',undefined,'课堂答疑',undefined,undefined,undefined,false,retrieval),undefined);
});
