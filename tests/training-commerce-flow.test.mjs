import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import * as commerce from '../src/training-commerce.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,grantPoints} from '../src/identity.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,publishedProducts,createTrainingOrder,actTrainingOrder,refundStalledTrainingOrder,productsFor,ordersFor} from '../src/training-commerce.ts';

function setup(){
 let s=seedStore();const seller=activeUser(s,'S001'),buyer=activeUser(s,'S002'),admin=activeUser(s,'A001');
 const avatar=s.personal[seller.id].avatars[0].id;
 s=bindSkill(s,seller,'builtin-outline',avatar,true);
 s=saveTrainingProduct(s,seller,{name:'提纲服务',description:'交付提纲',avatarId:avatar,skillId:'builtin-outline',price:'10.25',policy:{category:'经济学与管理学',inputRate:'10.25',outputRate:'10.25',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');
 s=reviewTrainingProduct(s,admin,seller.id,id,true,'内容合规');
 return {s,seller,buyer,admin,id};
}
test('new fixed-price orders are blocked and historical paid orders can settle once',()=>{
 let {s,seller,buyer,admin,id}=setup();
 const initialBuyer=s.personal[buyer.id].points,initialSeller=s.personal[seller.id].points;
 assert.equal(createTrainingOrder(s,buyer,seller.id,id,'生成提纲','new-order'),s);
 const {postPoints}=commerce;
 const historical={id:'old-order',productId:id,productName:'提纲服务',price:'10.25',status:'待执行',createdAt:new Date().toISOString(),buyerId:buyer.id,sellerId:seller.id,productVersion:productsFor(s,seller)[0].updatedAt,input:'生成提纲'};
 s={...s,trainingTransactions:[historical]};assert.equal(actTrainingOrder(s,seller,'old-order','deliver'),s);
 assert.equal(refundStalledTrainingOrder(s,admin,'old-order','无扣款'),s);
 s=postPoints(s,buyer.id,-10.25,'模拟订单扣款 · old-order');
 assert.equal(actTrainingOrder(s,buyer,'old-order','deliver'),s);
 const delivered=actTrainingOrder(s,seller,'old-order','deliver');
 assert.equal(delivered.personal[buyer.id].points,initialBuyer-10.25);assert.equal(delivered.personal[seller.id].points,initialSeller+10.25);
 assert.equal(actTrainingOrder(delivered,seller,'old-order','fail'),delivered);
 assert.equal(refundStalledTrainingOrder(delivered,admin,'old-order','重复'),delivered);
 const pending={...historical,id:'old-pending',status:'待确认'};
 const withPending={...delivered,trainingTransactions:[pending,...delivered.trainingTransactions]};
 assert.equal(actTrainingOrder(withPending,buyer,'old-pending','confirm'),withPending);
 assert.equal(actTrainingOrder(withPending,buyer,'old-pending','cancel').trainingTransactions[0].status,'已取消');
});

test('historical refund requires an actual debit and is idempotent',()=>{
 let {s,seller,buyer,admin,id}=setup();const amount=10.25,before=s.personal[buyer.id].points;
 const o={id:'refund-order',productId:id,productName:'提纲',price:String(amount),status:'待执行',createdAt:new Date().toISOString(),buyerId:buyer.id,sellerId:seller.id};
 s={...s,trainingTransactions:[o]};
 assert.equal(refundStalledTrainingOrder(s,admin,o.id,'异常'),s);
 s=commerce.postPoints(s,buyer.id,-amount,'模拟订单扣款 · '+o.id);
 assert.equal(refundStalledTrainingOrder(s,buyer,o.id,'异常'),s);
 const next=refundStalledTrainingOrder(s,admin,o.id,'无法履约');
 assert.equal(next.personal[buyer.id].points,before);assert.equal(next.trainingTransactions[0].status,'已退款');
 assert.equal(refundStalledTrainingOrder(next,admin,o.id,'重复'),next);
});

test('course-reserved points cannot pay for a marketplace order',()=>{
 let {s,seller,buyer,id}=setup();const teacher=activeUser(s,'T002');
 s=grantPoints(s,teacher,'C02',100,2,'reserved-grant');
 const p=s.personal[buyer.id],time=Math.max(Date.now(),...p.ledger.map(l=>l.id))+1;
 s={...s,personal:{...s.personal,[buyer.id]:{...p,points:p.points-95,ledger:[{id:time,amount:-95,reason:'共享支出'},...p.ledger]}}};
 s=createTrainingOrder(s,buyer,seller.id,id,'任务','reserved-order');
 assert.equal(actTrainingOrder(s,buyer,'reserved-order','confirm'),s);
});
