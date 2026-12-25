import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {createServiceLead,publicServiceConsultation,recordServiceVisit} from '../src/service-consultation.ts';
import {ownLeads,followLead} from '../src/consultation.ts';
import {businessOverview} from '../src/business-overview.ts';

function setup(){
 let s=legacySeedStore();const seller=activeUser(s,'S001'),other=activeUser(s,'S002'),admin=activeUser(s,'A001');
 const avatar=s.personal[seller.id].avatars[0].id;
 s=bindSkill(s,seller,'builtin-outline',avatar,true);
 s=saveTrainingProduct(s,seller,{name:'提纲服务',description:'交付提纲',avatarId:avatar,skillId:'builtin-outline',price:'1',consultationEnabled:true,policy:{category:'经济学与管理学',inputRate:'1',outputRate:'1',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');
 const pending=s;
 s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 return {s,pending,seller,other,id};
}
const input={requestId:'request-1',name:'测试访客',contactType:'电子邮箱',contact:'test@example.com',need:'需要提纲',consent:true};
test('only published services accept consented consultations and deduplicate submissions',()=>{
 const {s,pending,seller,other,id}=setup();
 assert.equal(publicServiceConsultation(pending,seller.id,id),undefined);
 assert.ok(publicServiceConsultation(s,seller.id,id));
 assert.ok(createServiceLead(s,seller.id,id,{...input,consent:false}).error);
 assert.ok(createServiceLead(s,seller.id,id,input,undefined,{id:'L-test',time:new Date().toISOString(),version:'stale'}).error);
 assert.ok(createServiceLead(s,seller.id,id,input,seller.id).error);
 const created=createServiceLead(s,seller.id,id,input);
 assert.ok(created.id);
 assert.equal(ownLeads(created.store,seller)[0].productId,id);
 assert.equal(ownLeads(created.store,other).length,0);
 assert.equal(createServiceLead(created.store,seller.id,id,input).store,created.store);
 assert.equal(ownLeads(created.store,seller)[0].id,created.id);
 const followed=followLead(created.store,seller,created.id,'跟进中','已联系');
 assert.equal(ownLeads(followed,seller)[0].status,'跟进中');
 assert.equal(followLead(followed,seller,created.id,'待成交','无需下单'),followed);
 const completed=followLead(followed,seller,created.id,'已完成','已解答');
 assert.equal(ownLeads(completed,seller)[0].status,'已完成');
 const reopened=followLead(completed,seller,created.id,'跟进中','客户补充问题');
 assert.equal(ownLeads(reopened,seller)[0].status,'跟进中');
 assert.equal(followLead(reopened,other,created.id,'已完成','无权限'),reopened);
});
test('disabled or withdrawn services reject stale submissions',()=>{
 const {s,seller,id}=setup();
 const disabled={...s,personal:{...s.personal,[seller.id]:{...s.personal[seller.id],trainingProducts:productsFor(s,seller).map(p=>p.id===id?{...p,consultationEnabled:false}:p)}}};
 assert.ok(createServiceLead(disabled,seller.id,id,input).error);
 const withdrawn=changeTrainingProduct(s,seller,id,'unpublish');
 assert.ok(createServiceLead(withdrawn,seller.id,id,input).error);
});
test('service visits are scoped, deduplicated and grouped by published service',()=>{
 const {s,seller,other,id}=setup();
 assert.equal(recordServiceVisit(s,seller.id,id,'self',seller.id),s);
 const visited=recordServiceVisit(s,seller.id,id,'visit-1');
 assert.equal(recordServiceVisit(visited,seller.id,id,'visit-1'),visited);
 const stats=businessOverview(visited,seller);
 assert.equal(stats.visits.length,1);assert.equal(stats.rows.find(r=>r.product.id===id).product.name,'提纲服务');
 assert.equal(businessOverview(visited,other).visits.length,0);
 const withdrawn=changeTrainingProduct(s,seller,id,'unpublish');
 assert.equal(recordServiceVisit(withdrawn,seller.id,id,'visit-2'),withdrawn);
});

test('shared link inquiries retain their source and duplicate submissions preserve it',()=>{
 const {s,seller,id}=setup();
 const result=createServiceLead(s,seller.id,id,input,undefined,{id:'L-share',time:new Date().toISOString(),source:'分享链接'});
 assert.equal(ownLeads(result.store,seller)[0].source,'分享链接');
 assert.equal(createServiceLead(result.store,seller.id,id,input).store,result.store);
});
