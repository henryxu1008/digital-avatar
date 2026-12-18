import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,grantPoints} from '../src/identity.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,publishedProducts,createTrainingOrder,actTrainingOrder,refundStalledTrainingOrder,productsFor,ordersFor} from '../src/training-commerce.ts';

function setup(){
 let s=seedStore();const seller=activeUser(s,'S001'),buyer=activeUser(s,'S002'),admin=activeUser(s,'A001');
 const avatar=s.personal[seller.id].avatars[0].id;
 s=bindSkill(s,seller,'builtin-outline',avatar,true);
 s=saveTrainingProduct(s,seller,{name:'提纲服务',description:'交付提纲',avatarId:avatar,skillId:'builtin-outline',price:'10.25'});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');
 s=reviewTrainingProduct(s,admin,seller.id,id,true,'内容合规');
 return {s,seller,buyer,admin,id};
}
test('review, purchase, settlement and refund are authorized and idempotent',()=>{
 let {s,seller,buyer,admin,id}=setup();
 assert.equal(publishedProducts(s,buyer).length,1);assert.equal(publishedProducts(s,seller).length,0);
 const initialBuyer=s.personal[buyer.id].points,initialSeller=s.personal[seller.id].points;
 s=createTrainingOrder(s,buyer,seller.id,id,'生成提纲','order-one');
 assert.equal(createTrainingOrder(s,buyer,seller.id,id,'生成提纲','order-one'),s);
 assert.equal(actTrainingOrder(s,seller,'order-one','confirm'),s);
 s=actTrainingOrder(s,buyer,'order-one','confirm');
 assert.equal(actTrainingOrder(s,buyer,'order-one','confirm'),s);
 s=actTrainingOrder(s,seller,'order-one','deliver');
 assert.equal(s.personal[buyer.id].points,initialBuyer-10.25);assert.equal(s.personal[seller.id].points,initialSeller+10.25);
 assert.equal(actTrainingOrder(s,seller,'order-one','fail'),s);
 s=createTrainingOrder(s,buyer,seller.id,id,'另一任务','order-two');s=actTrainingOrder(s,buyer,'order-two','confirm');
 assert.equal(refundStalledTrainingOrder(s,buyer,'order-two','测试'),s);
 s=refundStalledTrainingOrder(s,admin,'order-two','卖方无法履约');
 assert.equal(s.personal[buyer.id].points,initialBuyer-10.25);assert.equal(refundStalledTrainingOrder(s,admin,'order-two','重复'),s);
 assert.equal(ordersFor(s,buyer).length,2);assert.equal(ordersFor(s,seller).length,2);
});
test('delisted capability blocks confirmation and can be cancelled',()=>{
 let {s,seller,buyer,id}=setup();
 s=createTrainingOrder(s,buyer,seller.id,id,'任务','order-three');
 s=changeTrainingProduct(s,seller,id,'unpublish');
 assert.equal(actTrainingOrder(s,buyer,'order-three','confirm'),s);
 s=actTrainingOrder(s,buyer,'order-three','cancel');assert.equal(ordersFor(s,buyer)[0].status,'已取消');
});
test('course-reserved points cannot pay for a marketplace order',()=>{
 let {s,seller,buyer,id}=setup();const teacher=activeUser(s,'T002');
 s=grantPoints(s,teacher,'C02',100,2,'reserved-grant');
 const p=s.personal[buyer.id],time=Math.max(Date.now(),...p.ledger.map(l=>l.id))+1;
 s={...s,personal:{...s.personal,[buyer.id]:{...p,points:p.points-95,ledger:[{id:time,amount:-95,reason:'共享支出'},...p.ledger]}}};
 s=createTrainingOrder(s,buyer,seller.id,id,'任务','reserved-order');
 assert.equal(actTrainingOrder(s,buyer,'reserved-order','confirm'),s);
});
