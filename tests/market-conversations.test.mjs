import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {createAvatarShare,avatarShares,revokeAvatarShare} from '../src/personal-avatar.ts';
import {resolveMarketEntry,ticketMarketKey} from '../src/market-conversations.ts';
import {settleMarketOrder} from '../src/market-conversations.ts';
import {setAvatarConsultation} from '../src/personal-avatar.ts';
import {createLead,ownLeads} from '../src/consultation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {setAvatarRestriction} from '../src/avatar-moderation.ts';
import {marketEntries,openVisitorAccount,appendMarketMessage,confirmMarketOffer,cancelMarketOffer,marketSessions} from '../src/market-conversations.ts';

function setup(role='S001',courseId){
 let s=seedStore();const seller=activeUser(s,role),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,seller,{name:'服务分身',intro:'协助整理',visibility:'仅自己'});
 const avatarId=s.personal[seller.id].avatars.at(-1).id;
 s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 const policy={category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[],courseId};
 s=saveTrainingProduct(s,seller,{name:'提纲服务',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');
 if(courseId===undefined)s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 s=openVisitorAccount(s,'V001');s=openVisitorAccount(s,'V002');
 return {s,seller,admin,avatarId,id,key:(courseId===undefined?'service:':'course-service:')+seller.id+':'+id};
}
for(const role of ['S001','T001'])test(role+' published products use token metering and private sessions',()=>{
 let {s,seller,admin,avatarId,id,key}=setup(role);const visitor={visitorId:'V001'};
 assert.ok(marketEntries(s,[]).some(e=>e.key===key&&e.name==='提纲服务'));
 assert.equal(marketEntries(s,[]).some(e=>e.key==='avatar:'+seller.id+':'+avatarId),false);
 const before=s.personal[seller.id].points;
 const next=appendMarketMessage(s,visitor,[],key,'请整理提纲');
 const usage=next.serviceUsage[0];
 assert.ok(usage.points>0);assert.equal(next.visitorAccounts.find(v=>v.id==='V001').points,Math.round((100-usage.points)*10000)/10000);
 assert.equal(next.personal[seller.id].points,Math.round((before+usage.authorShare)*10000)/10000);
 assert.equal(Math.round((usage.authorShare+usage.platformRetained)*10000),Math.round(usage.points*10000));
 assert.equal(marketSessions(next,{visitorId:'V002'}).length,0);
 assert.equal(marketSessions(next,visitor)[0].id,usage.sessionId);
 const blocked=setAvatarRestriction(next,admin,seller.id,avatarId,true,'暂停');
 assert.equal(appendMarketMessage(blocked,visitor,[],key,'继续'),blocked);
 assert.equal(marketEntries(blocked,[]).some(e=>e.key===key),false);
});
test('draft and unreviewed products are not public',()=>{
 let {s,seller,id,key}=setup();s=changeTrainingProduct(s,seller,id,'unpublish');
 assert.equal(marketEntries(s,[]).some(e=>e.key===key),false);
});
test('metered products retain their configuration after delisting',()=>{
 let {s,seller,id,key}=setup();
 s=appendMarketMessage(s,{visitorId:'V001'},[],key,'学习问题');
 s=changeTrainingProduct(s,seller,id,'unpublish');
 assert.equal(changeTrainingProduct(s,seller,id,'remove'),s);
 assert.equal(productsFor(s,seller)[0].status,'已下架');
});
test('review rejection permits correction and current safety rules hide published services',async()=>{
 const {saveSafetyRule,removeSafetyRule}=await import('../src/content-safety.ts');
 let {s,seller,admin,id,key}=setup();
 s=saveSafetyRule(s,admin,{term:'整理提纲',scope:'公开发布',enabled:true});
 assert.equal(marketEntries(s,[]).some(e=>e.key===key),false);
 s=changeTrainingProduct(s,seller,id,'unpublish');
 assert.equal(changeTrainingProduct(s,seller,id,'submit'),s);
 const p=productsFor(s,seller)[0];
 s=saveTrainingProduct(s,seller,{...p,description:'公开学习服务'});
 s=changeTrainingProduct(s,seller,id,'submit');
 s=reviewTrainingProduct(s,admin,seller.id,id,false,'请补充说明');
 assert.equal(productsFor(s,seller)[0].status,'审核未通过');
 s=saveTrainingProduct(s,seller,{...productsFor(s,seller)[0],description:'补充后的学习服务'});
 assert.equal(productsFor(s,seller)[0].status,'草稿');
 s=removeSafetyRule(s,admin,s.safetyRules[0].id);
});
test('product appeals bind the owner and rejected version and cannot be duplicated',async()=>{
 const {submitFeedback,feedbackFor}=await import('../src/feedback-cases.ts');
 let {s,seller,admin,id}=setup();
 s=changeTrainingProduct(s,seller,id,'unpublish');
 s=changeTrainingProduct(s,seller,id,'submit');
 s=reviewTrainingProduct(s,admin,seller.id,id,false,'请补充说明');
 const product=productsFor(s,seller)[0],input={id:'appeal-1',kind:'申诉',subject:'审核申诉',content:'请复核',productId:id,productVersion:product.updatedAt};
 assert.equal(submitFeedback(s,activeUser(s,'S002'),input),s);
 const submitted=submitFeedback(s,seller,input);
 assert.equal(feedbackFor(submitted,seller)[0].productVersion,product.updatedAt);
 assert.equal(submitFeedback(submitted,seller,{...input,id:'appeal-2'}),submitted);
 const edited=saveTrainingProduct(submitted,seller,{...product,description:'补充说明'});
 assert.equal(feedbackFor(edited,seller)[0].productId,id);
});
test('a course cannot have two active service configurations',()=>{
 let {s,seller,id}=setup('T001',1);
 const p=productsFor(s,seller)[0];
 s=saveTrainingProduct(s,seller,{...p,id:undefined,name:'第二个课程服务'});
 const second=productsFor(s,seller).find(x=>x.id!==id);
 assert.equal(changeTrainingProduct(s,seller,second.id,'submit'),s);
 s=changeTrainingProduct(s,seller,id,'unpublish');
 const next=changeTrainingProduct(s,seller,second.id,'submit');
 assert.equal(productsFor(next,seller).find(x=>x.id===second.id).status,'已发布');
});
test('course service is private, metered and restricted to enrolled students',async()=>{
 const {courseServiceEntry}=await import('../src/market-conversations.ts');
 let {s,key}=setup('T001',1);const enrolled=activeUser(s,'S001'),other=activeUser(s,'S002');
 assert.equal(marketEntries(s,[]).length,0);
 assert.equal(courseServiceEntry(s,enrolled,1)?.key,key);
 const next=appendMarketMessage(s,{userId:enrolled.id},[],key,'解释概念');
 const usage=next.serviceUsage[0];assert.ok(usage.points>0);assert.equal(usage.courseId,1);
 assert.equal(next.personal[enrolled.id].points,Math.round((s.personal[enrolled.id].points-usage.points)*10000)/10000);
 assert.equal(courseServiceEntry(s,other,1),undefined);
 const revoked={...s,classes:s.classes.map(c=>({...c,studentIds:c.studentIds.filter(id=>id!==enrolled.id)}))};
 assert.equal(appendMarketMessage(revoked,{userId:enrolled.id},[],key,'继续'),revoked);
});
test('teacher consultation is opt-in and private to owner',()=>{
 let {s,seller,avatarId}=setup('T001'); s={...s,personal:{...s.personal,[seller.id]:{...s.personal[seller.id],avatars:s.personal[seller.id].avatars.map(a=>a.id===avatarId?{...a,visibility:'公开'}:a)}}};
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
 assert.equal(chatted,s);assert.equal(marketSessions(chatted,{userId:visitor.id}).length,0);
 const revoked=revokeAvatarShare(chatted,owner,avatarId,ticket.id);
 assert.equal(appendMarketMessage(revoked,{userId:visitor.id},[],key,'继续'),revoked);
});
