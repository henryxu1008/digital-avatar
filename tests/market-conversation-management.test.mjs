import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {openVisitorAccount,updateMarketConversation,marketSessions} from '../src/market-conversations.ts';

test('会话重命名和归档仅允许本人，保留消息与计费关联',()=>{
 let store=openVisitorAccount(legacySeedStore(),'V001');
 const conversation={id:'session-1',principalId:'visitor:V001',agentKey:'service:test',updatedAt:'2026-12-01T00:00:00Z',messages:[{id:'m1',role:'分身',text:'回答',usageId:'usage-1'}]};
 store={...store,marketConversations:[conversation]};
 assert.equal(updateMarketConversation(store,{userId:'S001'},'session-1',{title:'越权'}),store);
 assert.equal(updateMarketConversation(store,{visitorId:'V001'},'session-1',{title:'   '}),store);
 let next=updateMarketConversation(store,{visitorId:'V001'},'session-1',{title:'  复习  ',archived:true});
 assert.equal(next.marketConversations[0].title,'复习');
 assert.ok(next.marketConversations[0].archivedAt);
 assert.deepEqual(next.marketConversations[0].messages,conversation.messages);
 assert.equal(marketSessions(next,{visitorId:'V001'}).length,1);
 next=updateMarketConversation(next,{visitorId:'V001'},'session-1',{archived:false});
 assert.equal(next.marketConversations[0].archivedAt,undefined);
});

import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {activeUser} from '../src/identity.ts';
import {startMarketConversation,appendMarketMessage,completeExternalMarketTurn,resolveMarketEntry} from '../src/market-conversations.ts';

test('归档后拒绝发送及外部回复结算，恢复后保留名称和记录',()=>{
 let s=legacySeedStore();
 const seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,seller,{name:'提纲分身',intro:'整理提纲',visibility:'公开'});
 const avatarId=s.personal[seller.id].avatars.at(-1).id;
 s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,seller,{name:'提纲商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 s=openVisitorAccount(s,'V001');
 const p={visitorId:'V001'},key='service:'+seller.id+':'+id;
 const started=startMarketConversation(s,p,[],key);assert.ok(started.id);s=started.store;
 const entry=resolveMarketEntry(s,[],key,p);assert.ok(entry);
 s=updateMarketConversation(s,p,started.id,{title:'复习',archived:true});
 assert.equal(appendMarketMessage(s,p,[],key,'问题',undefined,started.id),s);
 assert.equal(completeExternalMarketTurn(s,p,[],entry,'问题',started.id,undefined,{text:'回答',inputTokens:1,outputTokens:1}),s);
 s=updateMarketConversation(s,p,started.id,{archived:false});
 const next=appendMarketMessage(s,p,[],key,'问题',undefined,started.id);
 assert.notEqual(next,s);
 const row=next.marketConversations.find(c=>c.id===started.id);
 assert.equal(row.title,'复习');assert.equal(row.messages.length,2);
});
