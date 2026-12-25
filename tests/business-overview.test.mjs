import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {businessOverview,weekRange} from '../src/business-overview.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {recordProductVisit,recordSharedServiceVisit,serviceShareHash,parseServiceShare} from '../src/product-attribution.ts';
import {createLead} from '../src/consultation.ts';

function fixture(){
 let s=seedStore();const u=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,u,{name:'分析分身',intro:'分析案例',visibility:'仅自己'});
 const avatarId=s.personal[u.id].avatars.at(-1).id;
 s=bindSkill(s,u,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,u,{name:'分析服务',description:'分析案例',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,u).at(-1).id;
 s=changeTrainingProduct(s,u,id,'submit');s=reviewTrainingProduct(s,admin,u.id,id,true,'通过');
 assert.equal(productsFor(s,u).find(p=>p.id===id).status,'已发布');
 return {s,u,id,avatarId};
}

test('product visits require a published public product and exclude owners and duplicate events',()=>{
 const {s,u,id,avatarId}=fixture();
 assert.equal(recordProductVisit(s,u.id,id,avatarId,'self',u.id),s);
 assert.equal(recordProductVisit(s,u.id,'missing',avatarId,'bad','T001'),s);
 assert.equal(recordProductVisit(s,u.id,id,avatarId+1,'bad','T001'),s);
 const next=recordProductVisit(s,u.id,id,avatarId,'visit','T001');
 assert.equal(recordProductVisit(next,u.id,id,avatarId,'visit','T001'),next);
 assert.equal(businessOverview(next,u).visits.length,1);
});

test('statistics separate products, owners, courses, dates and unlinked history',()=>{
 const {s,u,id,avatarId}=fixture(),start=new Date('2026-12-14T00:00:00Z'),end=new Date('2026-12-21T00:00:00Z'),time=start.toISOString();
 const p=productsFor(s,u).find(p=>p.id===id);
 s.personal[u.id].trainingProducts.push({...p,id:'other',name:'另一商品'},{...p,id:'draft',status:'草稿'},{...p,id:'course',policy:{...p.policy,courseId:1}});
 s.pageVisits=[{id:'a',ownerId:u.id,avatarId,productId:id,time},{id:'b',ownerId:u.id,avatarId,productId:'other',time},{id:'legacy',ownerId:u.id,avatarId,time},{id:'end',ownerId:u.id,avatarId,productId:id,time:end.toISOString()}];
 s.serviceUsage=[{id:'1',ownerId:u.id,productId:id,buyerId:'T001',authorShare:1.25,time},{id:'2',ownerId:u.id,productId:'other',buyerId:'T001',authorShare:2,time},{id:'3',ownerId:u.id,productId:id,buyerId:'S002',courseId:1,authorShare:9,time},{id:'4',ownerId:'S002',productId:id,buyerId:'T001',authorShare:9,time},{id:'5',ownerId:u.id,productId:'draft',buyerId:'T001',authorShare:9,time},{id:'6',ownerId:u.id,productId:id,buyerId:'S002',authorShare:9,time:end.toISOString()}];
 const stats=businessOverview(s,u,start,end);
 assert.equal(stats.visits.length,2);assert.equal(stats.usage.length,2);assert.equal(stats.users,1);assert.equal(stats.revenue,3.25);
 assert.equal(stats.rows.find(r=>r.product.id===id).revenue,1.25);
 assert.equal(stats.products.some(p=>p.id==='draft'||p.id==='course'),false);
 assert.equal(businessOverview(s,activeUser(s,'A001'),start,end).usage.length,0);
});

test('weekly range uses Monday and exclusive next Monday',()=>{
 const {start,end}=weekRange(0,new Date(2026,11,20,12));
 assert.equal(start.getDay(),1);assert.equal(start.getDate(),14);assert.equal(end.getDate(),21);
});

test('legacy avatar consultation cannot create product attribution',()=>{
 const {s,u,id,avatarId}=fixture(),route={ownerId:u.id,avatarId};
 s.personal[u.id].avatars=s.personal[u.id].avatars.map(a=>a.id===avatarId?{...a,visibility:'公开',consultation:true}:a);
 const input={requestId:'r1',name:'测试',contactType:'电子邮箱',contact:'test@example.com',need:'咨询',consent:true};
 assert.ok(createLead(s,route,input,'对话引导',id).error);
 assert.equal(businessOverview(s,u).leads.length,0);
});

test('shared service links count real opens once and exclude owners and unavailable products',()=>{
 const {s,u,id,avatarId}=fixture();
 const key='service:'+u.id+':'+id;
 const entry={key,ownerId:u.id,avatarId,products:[{id}]};
 assert.equal(parseServiceShare(serviceShareHash(key)),key);
 assert.equal(parseServiceShare('#/service/%ZZ'),null);
 assert.equal(recordSharedServiceVisit(s,entry,'self',u.id),s);
 assert.equal(recordSharedServiceVisit(s,{...entry,avatarId:avatarId+1},'bad','T001'),s);
 const next=recordSharedServiceVisit(s,entry,'shared','T001');
 assert.equal(recordSharedServiceVisit(next,entry,'shared','T001'),next);
 assert.equal(businessOverview(next,u).visits[0].source,'分享链接');
});
