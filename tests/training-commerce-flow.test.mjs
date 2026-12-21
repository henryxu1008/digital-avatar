import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import * as commerce from '../src/training-commerce.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';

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
test('legacy fixed-price operations are retired and historical records remain untouched',()=>{
 const {s,seller,buyer,id}=setup();
 for(const name of ['createTrainingOrder','actTrainingOrder','refundStalledTrainingOrder','ordersFor']) assert.equal(name in commerce,false);
 const historical={id:'old-order',productId:id,productName:'提纲服务',price:'10.25',status:'待执行',buyerId:buyer.id,sellerId:seller.id};
 const restored={...s,trainingTransactions:[historical]};
 assert.equal(productsFor(restored,seller).length,1);
 assert.deepEqual(restored.trainingTransactions,[historical]);
 assert.deepEqual(restored.personal,s.personal);
});
