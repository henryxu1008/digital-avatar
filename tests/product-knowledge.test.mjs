import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveAvatarCapabilities} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveKnowledge,knowledgeFor,addKnowledgeEntry,setKnowledgeEntryEnabled,updateKnowledgeText} from '../src/personal-knowledge.ts';
import {productKnowledgeOptions,productKnowledgeIssue,productKnowledgeMatches} from '../src/product-knowledge.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor,trainingPublishIssue} from '../src/training-commerce.ts';
import {marketEntries,serviceTurnEstimate,openVisitorAccount,startMarketConversation,appendMarketMessage} from '../src/market-conversations.ts';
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

test('approved product uses only granted text in model prompt and metered visitor conversation',()=>{
 let {s,owner,admin,grant,product}=setup();
 s=saveTrainingProduct(s,owner,{...product,knowledgeGrants:[grant]});
 const id=productsFor(s,owner)[0].id;
 s=changeTrainingProduct(s,owner,id,'submit');
 s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 const entry=marketEntries(s,[]).find(e=>e.key==='service:'+owner.id+':'+id);
 assert.ok(entry);
 assert.ok(grsaiMarketMessages(s,entry,'visitor:V001','解释税收原则','课堂答疑')[0].content.includes('公平原则'));
 const model=s.models[0];
 const pricedStore={...s,models:s.models.map(m=>m.id===model.id?{...m,pointRates:{inputRate:'1',outputRate:'2'}}:m)};
 const pricedEntry={...entry,products:entry.products.map(p=>({...p,policy:{...p.policy,pricingMode:'model'}}))};
 assert.equal(serviceTurnEstimate(pricedStore,pricedEntry,'visitor:V001','解释税收原则',undefined,'课堂答疑',undefined,model.id)?.source?.kind,'知识库');
 const pricedPrompt=grsaiMarketMessages(pricedStore,pricedEntry,'visitor:V001','解释税收原则','课堂答疑',undefined,undefined,undefined,model.id)[0].content;
 assert.ok(pricedPrompt.includes('公平原则'),pricedPrompt);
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

test('course-derived entries cannot be granted to public or unrelated course products',()=>{
 let {s,owner,base,entry,grant,product}=setup();
 s={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],knowledgeBases:knowledgeFor(s,owner).map(b=>b.id===base.id?{...b,entries:b.entries.map(e=>e.id===entry.id?{...e,courseId:1,courseName:'课程'}:e)}:b)}}};
 const selected={...product,knowledgeGrants:[grant]};
 assert.ok(productKnowledgeIssue(s,owner,selected));
 assert.deepEqual(productKnowledgeMatches(s,owner.id,selected,'税收原则'),[]);
 assert.ok(productKnowledgeIssue(s,owner,{...selected,policy:{...product.policy,courseId:2}}));
 assert.equal(productKnowledgeIssue(s,owner,{...selected,policy:{...product.policy,courseId:1}}),undefined);
});
