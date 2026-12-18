import {createAvatarShare,avatarShares,revokeAvatarShare} from '../src/personal-avatar.ts';
import {resolveMarketEntry,ticketMarketKey} from '../src/market-conversations.ts';
import {settleMarketOrder} from '../src/market-conversations.ts';
import {setAvatarConsultation} from '../src/personal-avatar.ts';
import {createLead,ownLeads} from '../src/consultation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {setAvatarRestriction} from '../src/avatar-moderation.ts';
import {marketEntries,openVisitorAccount,appendMarketMessage,confirmMarketOffer,cancelMarketOffer,marketSessions} from '../src/market-conversations.ts';

function setup(role='S001'){
 let s=seedStore();const seller=activeUser(s,role),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,seller,{name:'公开助手',intro:'协助整理',visibility:'公开'});
 const avatarId=s.personal[seller.id].avatars.at(-1).id;
 s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,seller,{name:'提纲服务',description:'生成提纲',avatarId,skillId:'builtin-outline',price:'10.25'});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');
 s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 s=openVisitorAccount(s,'V001');s=openVisitorAccount(s,'V002');
 return {s,seller,admin,avatarId,id,key:'avatar:'+seller.id+':'+avatarId};
}

for(const role of ['S001','T001'])test(role+' public service uses private visitor conversations and linked settlement',()=>{
 let {s,seller,admin,avatarId,id,key}=setup(role);
 const visitor={visitorId:'V001'},other={visitorId:'V002'},platform=[];
 assert.ok(marketEntries(s,platform).find(e=>e.key===key)?.products.some(p=>p.id===id));
 const initial=s.personal[seller.id].points;
 s=appendMarketMessage(s,visitor,platform,key,'请整理提纲',id);
 const c=marketSessions(s,visitor)[0],offer=c.messages.at(-1);
 assert.equal(marketSessions(s,other).length,0);
 assert.equal(confirmMarketOffer(s,other,platform,c.id,offer.id),s);
 const cancelled=cancelMarketOffer(s,visitor,c.id,offer.id);
 assert.equal(confirmMarketOffer(cancelled,visitor,platform,c.id,offer.id),cancelled);
 const next=confirmMarketOffer(s,visitor,platform,c.id,offer.id);
 assert.equal(next.visitorAccounts.find(v=>v.id==='V001').points,89.75);
 assert.equal(next.personal[seller.id].points,initial+10.25);
 assert.equal(next.trainingTransactions[0].sourceSessionId,c.id);
 assert.equal(next.trainingTransactions[0].sourceAvatarId,avatarId);
 assert.equal(confirmMarketOffer(next,visitor,platform,c.id,offer.id),next);
 const blocked=setAvatarRestriction(s,admin,seller.id,avatarId,true,'暂停');
 assert.equal(marketEntries(blocked,platform).some(e=>e.key===key),false);
 assert.equal(confirmMarketOffer(blocked,visitor,platform,c.id,offer.id),blocked);
});

test('private resources and self-purchase are unavailable',()=>{
 let {s,seller,id,key}=setup();
 assert.equal(appendMarketMessage(s,{userId:seller.id},[],key,'服务',id),s);
 const other=activeUser(s,'S002');
 s=appendMarketMessage(s,{userId:other.id},[],key,'服务',id);
 const c=marketSessions(s,{userId:other.id})[0];
 assert.ok(c);
 assert.equal(marketSessions(s,{userId:seller.id}).length,0);
});

test('failed execution refunds once and preserves original debit',()=>{
 let {s,key,id}=setup();const p={visitorId:'V001'};
 s=appendMarketMessage(s,p,[],key,'生成提纲',id);
 const c=marketSessions(s,p)[0],m=c.messages.at(-1);
 const completed=confirmMarketOffer(s,p,[],c.id,m.id);
 const order=completed.trainingTransactions[0];
 const pending={...completed,personal:s.personal,trainingTransactions:[{...order,status:'待执行',result:undefined}]};
 const next=settleMarketOrder(pending,order.id,{ok:false,error:'执行失败'});
 assert.equal(next.trainingTransactions[0].status,'已退款');
 assert.equal(next.visitorAccounts.find(v=>v.id==='V001').points,100);
 assert.equal(next.visitorAccounts.find(v=>v.id==='V001').ledger.length,2);
 assert.equal(settleMarketOrder(next,order.id,{ok:false,error:'重试'}),next);
});

test('blocked output refunds campus buyer and restores shared allocation',()=>{
 let {s,key,id}=setup();const buyer=activeUser(s,'S002'),p={userId:buyer.id};
 s=appendMarketMessage(s,p,[],key,'生成提纲',id);
 const c=marketSessions(s,p)[0],m=c.messages.at(-1),completed=confirmMarketOffer(s,p,[],c.id,m.id);
 const order=completed.trainingTransactions[0];
 const pending={...completed,personal:{...completed.personal,[order.sellerId]:s.personal[order.sellerId]},trainingTransactions:[{...order,status:'待执行'}],safetyRules:[{id:'r',term:'禁止',scope:'对话输出',enabled:true,updatedAt:new Date().toISOString()}]};
 const next=settleMarketOrder(pending,order.id,{ok:true,result:'禁止内容'});
 assert.equal(next.trainingTransactions[0].status,'已退款');
 assert.equal(next.personal[buyer.id].points,s.personal[buyer.id].points);
 assert.equal(settleMarketOrder(next,order.id,{ok:true,result:'完成'}),next);
});

test('teacher consultation is opt-in and private to owner',()=>{
 let {s,seller,avatarId}=setup('T001');
 s=setAvatarConsultation(s,seller,avatarId,true);
 const route={ownerId:seller.id,avatarId},input={requestId:'lead-1',name:'测试',contactType:'电子邮箱',contact:'test@example.com',need:'咨询服务',consent:false};
 assert.ok(createLead(s,route,input,'对话引导').error);
 const result=createLead(s,route,{...input,consent:true},'对话引导');
 assert.ok(result.id);assert.equal(ownLeads(result.store,seller).length,1);
 assert.equal(ownLeads(result.store,activeUser(s,'S001')).length,0);
 assert.equal(createLead(result.store,route,{...input,consent:true},'对话引导').id,result.id);
});

test('ticket conversations require current dialogue permission and stop on revocation',()=>{
 let s=seedStore();const owner=activeUser(s,'S001'),visitor=activeUser(s,'S002');
 const avatarId=s.personal[owner.id].avatars[0].id;
 s=saveAvatarProfile(s,owner,{id:avatarId,name:'授权助手',intro:'私有说明',visibility:'授权访问'});
 const expiry=new Date(Date.now()+86400000).toISOString();
 s=createAvatarShare(s,owner,avatarId,{expiresAt:expiry,limit:2,permission:'浏览'});
 const browse=avatarShares(s,owner,avatarId)[0];
 assert.equal(resolveMarketEntry(s,[],ticketMarketKey(owner.id,avatarId,browse.id),{userId:visitor.id}),undefined);
 s=createAvatarShare(s,owner,avatarId,{expiresAt:expiry,limit:2,permission:'浏览与对话'});
 const ticket=avatarShares(s,owner,avatarId)[0],key=ticketMarketKey(owner.id,avatarId,ticket.id);
 assert.ok(resolveMarketEntry(s,[],key,{userId:visitor.id}));
 assert.equal(resolveMarketEntry(s,[],key,{visitorId:'V001'}),undefined);
 const chatted=appendMarketMessage(s,{userId:visitor.id},[],key,'你好');
 assert.equal(marketSessions(chatted,{userId:visitor.id}).length,1);
 const revoked=revokeAvatarShare(chatted,owner,avatarId,ticket.id);
 assert.equal(appendMarketMessage(revoked,{userId:visitor.id},[],key,'继续'),revoked);
});
