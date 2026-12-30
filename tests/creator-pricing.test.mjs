import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {validMarkupMultiplier,validServicePolicy} from '../src/service-policy.ts';
import {creatorCharge,splitCreatorCharge,retailPointRates,multiplierForTarget} from '../src/creator-pricing.ts';
import {saveCommissionPolicy} from '../src/settlement-policy.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {marketEntries,openVisitorAccount,completeExternalMarketTurn} from '../src/market-conversations.ts';

const policy={category:'经济学与管理学',pricingMode:'markup',multiplier:'1.1',inputRate:'',outputRate:'',freeCourseIds:[]};
const rates={inputRate:'1',outputRate:'2'};
test('markup charges base plus surcharge, with commission on surcharge only',()=>{
 let s=seedStore();
 const q=creatorCharge(policy,rates,2000,4000);
 assert.deepEqual(q,{basePoints:10,points:11});
 const split=splitCreatorCharge(s,policy,q.points,q.basePoints,'buyer','author');
 assert.equal(split.commission,0.2);assert.equal(split.authorShare,0.8);assert.equal(split.platformRetained,10.2);
 assert.deepEqual(retailPointRates(policy,rates),{inputRate:'1.1',outputRate:'2.2'});
 s=saveCommissionPolicy(s,activeUser(s,'A001'),35);
 assert.equal(splitCreatorCharge(s,policy,11,10,'buyer','author').authorShare,0.65);
 for(const rate of [0,100]){
  const configured={...s,commissionPolicy:{rate,version:'test',updatedAt:''}};
  const result=splitCreatorCharge(configured,policy,11,10,'buyer','author');
  assert.equal(result.authorShare,rate===0?1:0);
  assert.equal(result.authorShare+result.platformRetained,11);
 }
 assert.equal(splitCreatorCharge(s,policy,11,10,'author','author').authorShare,0);
 assert.equal(splitCreatorCharge(s,policy,11,10,'buyer','platform').authorShare,0);
 assert.equal(splitCreatorCharge(s,{...policy,pricingMode:'product'},11,10,'buyer','author').authorShare,7.15);
});
test('validates multiplier and prevents below-base pricing',()=>{
 for(const value of ['1','1.0001','1.1','100'])assert.equal(validMarkupMultiplier(value),true,value);
 for(const value of ['', '0.9','-1','100.1','1.12345','NaN','1e2'])assert.equal(validMarkupMultiplier(value),false,value);
});
test('target calculator finds the smallest supported multiplier and handles limits',()=>{
 const m=multiplierForTarget(10,0.8,20);
 assert.equal(m,'1.1');
 const q=creatorCharge({...policy,multiplier:m},rates,2000,4000);
 assert.equal(splitCreatorCharge(seedStore(),policy,q.points,q.basePoints,'buyer','author').authorShare,0.8);
 assert.equal(multiplierForTarget(10,1,100),undefined);
 assert.equal(multiplierForTarget(0,1,20),undefined);
 assert.equal(multiplierForTarget(1,100,20),undefined);
});
test('small usage applies multiplier before rounding and target uses the same calculation',()=>{
 const tiny={inputRate:'0.001',outputRate:'0.001'};
 const q=creatorCharge({...policy,multiplier:'100'},tiny,1,0);
 assert.deepEqual(q,{basePoints:0.0001,points:0.0001});
 const raw=0.000001;
 assert.equal(multiplierForTarget(raw,0.0001,20),undefined);
 const rates={inputRate:'0.1234',outputRate:'0.4321'};
 const base=(3*0.1234+7*0.4321)/1000;
 const multiplier=multiplierForTarget(base,0.0005,20);
 assert.ok(multiplier);
 const quote=creatorCharge({...policy,multiplier},rates,3,7);
 assert.ok(splitCreatorCharge(seedStore(),policy,quote.points,quote.basePoints,'buyer','author').authorShare>=0.0005);
});
test('published service settles the actual model receipt using the current commission',()=>{
 let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
 const model=s.models.find(m=>m.enabled);
 model.name='test-model';model.connection={kind:'cloud-compatible',endpoint:'https://example.com/v1'};model.pointRates=rates;
 assert.equal(validServicePolicy(s,seller,policy),true);
 assert.equal(validServicePolicy(s,seller,{...policy,multiplier:'0.9'}),false);
 s=saveAvatarProfile(s,seller,{name:'定价测试分身',intro:'学习辅导',visibility:'仅自己'});
 const avatarId=s.personal[seller.id].avatars.at(-1).id;
 s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,seller,{name:'定价测试服务',description:'整理学习提纲',avatarId,skillId:'builtin-outline',price:'',policy});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 s=openVisitorAccount(s,'V001');s=saveCommissionPolicy(s,admin,30);
 const key='service:'+seller.id+':'+id,entry=marketEntries(s,[]).find(e=>e.key===key);
 assert.ok(entry);
 const receipt={text:'学习提纲',inputTokens:2000,outputTokens:4000,model:model.name,pricingModelId:model.id,pointRates:rates};
 const next=completeExternalMarketTurn(s,{visitorId:'V001'},[],entry,'整理提纲',undefined,undefined,receipt);
 const usage=next.serviceUsage[0];
 assert.equal(usage.points,11);assert.equal(usage.basePoints,10);assert.equal(usage.pricingMultiplier,'1.1');
 assert.equal(usage.commission,0.3);assert.equal(usage.authorShare,0.7);assert.equal(usage.platformRetained,10.3);
 assert.equal(usage.commissionRate,30);assert.equal(next.visitorAccounts[0].points,89);
 // The server receipt is independent of the browser's estimate. A visitor
 // may already have spent the last point before a lost result is replayed.
 const settled={...s,visitorAccounts:s.visitorAccounts.map(v=>({...v,points:0}))};
 const posted={...receipt,inputRate:'1.1',outputRate:'2.2',points:11};
 const confirm=(view,r)=>completeExternalMarketTurn(view,{visitorId:'V001'},[],entry,'整理提纲',undefined,undefined,r,'paid-id',undefined,true);
 assert.equal(confirm(settled,receipt),settled);
 assert.equal(confirm(settled,{...posted,points:10}),settled);
 const business=confirm(settled,posted);
 assert.equal(business.serviceUsage[0].id,'paid-id');
 assert.equal(business.serviceUsage[0].points,11);
 assert.equal(business.serviceUsage[0].authorShare,undefined);
 assert.equal(business.visitorAccounts,settled.visitorAccounts);
 assert.equal(business.personal[seller.id],settled.personal[seller.id]);
 assert.equal(confirm(business,posted),business);
 assert.equal(completeExternalMarketTurn(s,{visitorId:'V001'},[],entry,'整理提纲',undefined,undefined,{...receipt,pointRates:{...rates,inputRate:'9'}}),s);
});
