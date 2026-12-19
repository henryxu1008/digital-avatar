import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveSoul,defaultSoul} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {marketEntries} from '../src/market-conversations.ts';
import {grsaiMarketMessages} from '../src/grsai-market.ts';
import {personalitySnapshot,validPersonality,productPersonality} from '../src/avatar-personality.ts';

function setup(){
 let s=seedStore();const owner=activeUser(s,'T001'),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,owner,{name:'人格测试',intro:'课程服务',visibility:'仅自己'});
 const avatarId=s.personal[owner.id].avatars.at(-1).id;
 const first={identity:'公共经济学教师',values:'尊重证据',style:'用案例解释',boundaries:'拒绝代考'};
 s=saveSoul(s,owner,avatarId,first);s=bindSkill(s,owner,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,owner,{name:'经济学辅导',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,owner)[0].id;
 s=changeTrainingProduct(s,owner,id,'submit');
 return {s,owner,admin,avatarId,id,first};
}
test('submitted personality stays fixed through review and runtime until resubmission',()=>{
 let {s,owner,admin,avatarId,id,first}=setup();
 const original=productsFor(s,owner)[0].personality;
 assert.ok(validPersonality(original));assert.deepEqual(original,personalitySnapshot(first));
 const changed={...first,identity:'新的身份',style:'简洁回答'};
 s=saveSoul(s,owner,avatarId,changed);
 s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 let entry=marketEntries(s,[]).find(e=>e.key==='service:'+owner.id+':'+id);
 assert.ok(entry);
 const prompt=grsaiMarketMessages(s,entry,owner.id,'解释税收','课堂答疑')[0].content;
 for(const value of Object.values(first))assert.ok(prompt.includes(value));
 assert.ok(!prompt.includes(changed.identity));
 assert.deepEqual(productPersonality(s,owner.id,entry.products[0]),original);
 s=changeTrainingProduct(s,owner,id,'unpublish');
 s=changeTrainingProduct(s,owner,id,'submit');
 assert.deepEqual(productsFor(s,owner)[0].personality,personalitySnapshot(changed));
 assert.equal(marketEntries(s,[]).some(e=>e.key===entry.key),false);
 s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过新版本');
 entry=marketEntries(s,[]).find(e=>e.key==='service:'+owner.id+':'+id);
 assert.ok(grsaiMarketMessages(s,entry,owner.id,'解释税收','课堂答疑')[0].content.includes(changed.identity));
});
test('editing a legacy published avatar freezes its previous personality',()=>{
 let {s,owner,admin,avatarId,id,first}=setup();
 s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 s={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],trainingProducts:productsFor(s,owner).map(p=>({...p,personality:undefined}))}}};
 s=saveSoul(s,owner,avatarId,{...first,identity:'修改后的身份'});
 assert.deepEqual(productsFor(s,owner)[0].personality,personalitySnapshot(first));
 assert.equal(saveSoul(s,owner,avatarId,{...defaultSoul,identity:''}),s);
 assert.equal(validPersonality({...personalitySnapshot(first),identity:'篡改'}),false);
});
test('course-only products also retain their submitted personality',()=>{
 let {s,owner,avatarId,first}=setup();
 s=saveTrainingProduct(s,owner,{name:'课程专属人格',description:'课程辅导',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[],courseId:1}});
 const id=productsFor(s,owner).find(p=>p.name==='课程专属人格').id;
 s=changeTrainingProduct(s,owner,id,'submit');
 const submitted=productsFor(s,owner).find(p=>p.id===id);
 assert.equal(submitted.status,'已发布');assert.deepEqual(submitted.personality,personalitySnapshot(first));
 s=saveSoul(s,owner,avatarId,{...first,style:'新的风格'});
 assert.deepEqual(productsFor(s,owner).find(p=>p.id===id).personality,submitted.personality);
});
