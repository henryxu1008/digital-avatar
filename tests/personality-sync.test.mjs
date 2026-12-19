import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveSoul,removePersonalAvatar,personalAvatarRemovalIssue} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {personalitySnapshot,productPersonality} from '../src/avatar-personality.ts';
import {syncAvatarPersonality,rollbackAvatarPersonality,requestPersonalityReview,reviewPersonality,cancelPersonalityReview,personalityRollbackIssue,personalityReviewIssue} from '../src/avatar-personality-sync.ts';
import {saveSafetyRule,removeSafetyRule} from '../src/content-safety.ts';

function setup(){
 let s=seedStore();const owner=activeUser(s,'T001'),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 s=saveAvatarProfile(s,owner,{name:'教师人格',intro:'辅导',visibility:'仅自己'});
 const avatarId=s.personal[owner.id].avatars.at(-1).id;
 const soul={identity:'经济学教师',values:'尊重证据',style:'案例讲解',boundaries:'拒绝代考'};
 s=saveSoul(s,owner,avatarId,soul);s=bindSkill(s,owner,'builtin-outline',avatarId,true);
 for(const name of ['商品甲','商品乙','待审商品']){
  s=saveTrainingProduct(s,owner,{name,description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
  const id=productsFor(s,owner).find(p=>p.name===name).id;
  s=changeTrainingProduct(s,owner,id,'submit');
  if(name!=='待审商品')s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 }
 const products=productsFor(s,owner),ids=['商品甲','商品乙','待审商品'].map(n=>products.find(p=>p.name===n).id);
 return {s,owner,admin,student,avatarId,soul,ids,version:personalitySnapshot(soul).version};
}

test('linked products and pending reviews prevent orphaning an avatar',()=>{
 let {s,owner,avatarId,soul,version}=setup();
 s=saveAvatarProfile(s,owner,{name:'临时分身',intro:'',visibility:'仅自己'});
 const id=s.personal[owner.id].avatars.at(-1).id,admin=activeUser(s,'A001');
 s=bindSkill(s,owner,'builtin-outline',id,true);
 s=saveTrainingProduct(s,owner,{name:'临时商品',description:'整理提纲',avatarId:id,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 assert.match(personalAvatarRemovalIssue(s,owner,id),/关联/);
 assert.equal(removePersonalAvatar(s,owner,id),s);
 const product=productsFor(s,owner).find(p=>p.avatarId===id);
 s=changeTrainingProduct(s,owner,product.id,'remove');
 s=saveSafetyRule(s,admin,{term:'限制词',scope:'公开发布',enabled:true});
 const base=personalitySnapshot(s.personal[owner.id].avatars.find(a=>a.id===id)).version;
 s=requestPersonalityReview(s,owner,id,{...soul,identity:'限制词'},[],base);
 assert.match(personalAvatarRemovalIssue(s,owner,id),/撤回/);
 assert.equal(removePersonalAvatar(s,owner,id),s);
 s=cancelPersonalityReview(s,owner,s.personalityReviews[0].id);
 assert.notEqual(removePersonalAvatar(s,owner,id),s);
});
test('confirmed sync updates only selected published products and rollback preserves history',()=>{
 let {s,owner,admin,avatarId,soul,ids,version}=setup();
 const nextSoul={...soul,style:'简明举例'};
 assert.equal(syncAvatarPersonality(s,owner,avatarId,nextSoul,[ids[2]],version),s);
 assert.equal(syncAvatarPersonality(s,owner,avatarId,nextSoul,[ids[0]],'stale'),s);
 assert.equal(syncAvatarPersonality(s,admin,avatarId,nextSoul,[ids[0]],version),s);
 const next=syncAvatarPersonality(s,owner,avatarId,nextSoul,[ids[0]],version);
 const product=id=>productsFor(next,owner).find(p=>p.id===id);
 assert.deepEqual(product(ids[0]).personality,personalitySnapshot(nextSoul));
 assert.deepEqual(product(ids[1]).personality,personalitySnapshot(soul));
 assert.deepEqual(product(ids[2]).personality,personalitySnapshot(soul));
 assert.equal(product(ids[0]).versions[0].personality.style,soul.style);
 const change=next.personalityChanges[0];assert.equal(change.products.length,1);
 const back=rollbackAvatarPersonality(next,owner,change.id);
 assert.deepEqual(productsFor(back,owner).find(p=>p.id===ids[0]).personality,personalitySnapshot(soul));
 assert.ok(back.personalityChanges[0].rolledBackAt);
 assert.equal(rollbackAvatarPersonality(back,owner,change.id),back);
 assert.equal(rollbackAvatarPersonality(next,admin,change.id),next);
 // A previously unselected product can be synchronized later.
 const later=syncAvatarPersonality(next,owner,avatarId,nextSoul,[ids[1]],personalitySnapshot(nextSoul).version);
 assert.equal(productPersonality(later,owner.id,productsFor(later,owner).find(p=>p.id===ids[1])).style,'简明举例');
 assert.equal(rollbackAvatarPersonality(later,owner,change.id),later);
 assert.match(personalityRollbackIssue(later,owner,change.id),/后续同步/);
});
test('blocked changes enter review, remain inactive and require authorized review after rules allow',()=>{
 let {s,owner,admin,student,avatarId,soul,ids,version}=setup();
 s=saveSafetyRule(s,admin,{term:'限制词',scope:'公开发布',enabled:true});
 const candidate={...soul,identity:'包含限制词的身份'};
 assert.equal(syncAvatarPersonality(s,owner,avatarId,candidate,[ids[0]],version),s);
 s=requestPersonalityReview(s,owner,avatarId,candidate,[ids[0]],version);
 const id=s.personalityReviews[0].id;
 assert.match(personalityReviewIssue(s,s.personalityReviews[0]),/安全规则/);
 assert.equal(cancelPersonalityReview(s,student,id),s);
 const withdrawn=cancelPersonalityReview(s,owner,id);
 assert.equal(withdrawn.personalityReviews[0].status,'已撤回');
 assert.equal(reviewPersonality(withdrawn,admin,id,false,'拒绝'),withdrawn);
 assert.notEqual(requestPersonalityReview(withdrawn,owner,avatarId,candidate,[ids[0]],version),withdrawn);
 assert.equal(requestPersonalityReview(s,owner,avatarId,candidate,[ids[0]],version),s);
 assert.equal(reviewPersonality(s,student,id,true,'通过'),s);
 assert.equal(reviewPersonality(s,admin,id,true,'通过'),s);
 s=removeSafetyRule(s,admin,s.safetyRules[0].id);
 s=reviewPersonality(s,admin,id,true,'已核查规则');
 assert.equal(s.personalityReviews[0].status,'已通过');
 assert.equal(productsFor(s,owner).find(p=>p.id===ids[0]).personality.identity,candidate.identity);
 assert.equal(productsFor(s,owner).find(p=>p.id===ids[1]).personality.identity,soul.identity);
 assert.equal(reviewPersonality(s,admin,id,false,'重复'),s);
});
