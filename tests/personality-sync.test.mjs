import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,saveSoul,removePersonalAvatar,personalAvatarRemovalIssue} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor,reviewProductPersonality as reviewRevision,withdrawProductPersonality} from '../src/training-commerce.ts';
import {personalitySnapshot,productPersonality} from '../src/avatar-personality.ts';
import {syncAvatarPersonality,rollbackAvatarPersonality,cancelPersonalityReview,personalityRollbackIssue} from '../src/avatar-personality-sync.ts';
import {saveSafetyRule,removeSafetyRule} from '../src/content-safety.ts';

const reviewProductPersonality=(s,u,owner,id,approved,note,version=s.personal[owner].trainingProducts.find(p=>p.id===id)?.personalityRevision?.submittedAt)=>reviewRevision(s,u,owner,id,approved,note,version);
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
 s={...s,personalityReviews:[{id:'legacy',ownerId:owner.id,avatarId:id,candidate:personalitySnapshot({...soul,identity:'限制词'}),baseVersion:base,products:[],createdAt:new Date().toISOString(),status:'待处理'}]};
 assert.match(personalAvatarRemovalIssue(s,owner,id),/撤回/);
 assert.equal(removePersonalAvatar(s,owner,id),s);
 s=cancelPersonalityReview(s,owner,'legacy');
 assert.notEqual(removePersonalAvatar(s,owner,id),s);
});

test('published personality changes require product review and preserve live version',()=>{
 let {s,owner,admin,student,avatarId,soul,ids,version}=setup();
 const candidate={...soul,style:'简明举例'};
 assert.equal(syncAvatarPersonality(s,owner,avatarId,candidate,[ids[2]],version),s);
 const next=syncAvatarPersonality(s,owner,avatarId,candidate,[ids[0]],version);
 const product=(store,id)=>productsFor(store,owner).find(p=>p.id===id);
 assert.deepEqual(product(next,ids[0]).personality,personalitySnapshot(soul));
 assert.deepEqual(product(next,ids[0]).personalityRevision.candidate,personalitySnapshot(candidate));
 assert.equal(product(next,ids[1]).personalityRevision,undefined);
 assert.equal(reviewProductPersonality(next,student,owner.id,ids[0],true,'通过'),next);
 assert.equal(reviewProductPersonality(next,admin,owner.id,ids[0],true,''),next);
 assert.equal(reviewProductPersonality(next,admin,owner.id,ids[0],true,'通过','stale'),next);
 const approved=reviewProductPersonality(next,admin,owner.id,ids[0],true,'通过');
 assert.deepEqual(product(approved,ids[0]).personality,personalitySnapshot(candidate));
 assert.equal(product(approved,ids[0]).versions[0].personality.style,soul.style);
 assert.equal(reviewProductPersonality(approved,admin,owner.id,ids[0],true,'重复'),approved);
 const rejected=reviewProductPersonality(next,admin,owner.id,ids[0],false,'修改边界');
 assert.equal(product(rejected,ids[0]).personalityRevision.status,'审核未通过');
 assert.deepEqual(product(rejected,ids[0]).personality,personalitySnapshot(soul));
 assert.equal(withdrawProductPersonality(rejected,owner,ids[0]),rejected);
 const withdrawn=withdrawProductPersonality(next,owner,ids[0]);
 assert.equal(product(withdrawn,ids[0]).personalityRevision,undefined);
 assert.equal(product(withdrawn,ids[0]).personalityRevisionHistory[0].status,'已撤回');
 const back=rollbackAvatarPersonality(next,owner,next.personalityChanges[0].id);
 assert.equal(product(back,ids[0]).personalityRevision,undefined);
 assert.deepEqual(product(back,ids[0]).personality,personalitySnapshot(soul));
});

test('blocked personality cannot be submitted or approved',()=>{
 let {s,owner,admin,avatarId,soul,ids,version}=setup();
 const candidate={...soul,identity:'包含限制词的身份'};
 const pending=syncAvatarPersonality(s,owner,avatarId,candidate,[ids[0]],version);
 s=saveSafetyRule(s,admin,{term:'限制词',scope:'公开发布',enabled:true});
 assert.equal(syncAvatarPersonality(s,owner,avatarId,candidate,[ids[0]],version),s);
 const guarded=saveSafetyRule(pending,admin,{term:'限制词',scope:'公开发布',enabled:true});
 assert.equal(reviewProductPersonality(guarded,admin,owner.id,ids[0],true,'通过'),guarded);
 assert.notEqual(reviewProductPersonality(guarded,admin,owner.id,ids[0],false,'安全规则'),guarded);
});

test('replacement, withdrawal and unpublishing preserve revision history',()=>{
 let {s,owner,admin,avatarId,soul,ids,version}=setup();
 const first={...soul,style:'第一版'},second={...soul,style:'第二版'};
 const staged=syncAvatarPersonality(s,owner,avatarId,first,[ids[0]],version);
 const p=store=>productsFor(store,owner).find(x=>x.id===ids[0]);
 const old=p(staged).personalityRevision.submittedAt;
 const replaced=syncAvatarPersonality(staged,owner,avatarId,second,[ids[0]],personalitySnapshot(first).version);
 assert.equal(p(replaced).personalityRevisionHistory[0].status,'已替换');
 assert.equal(reviewProductPersonality(replaced,admin,owner.id,ids[0],true,'通过',old),replaced);
 assert.equal(withdrawProductPersonality(replaced,owner,ids[0],old),replaced);
 const back=rollbackAvatarPersonality(replaced,owner,replaced.personalityChanges[0].id);
 assert.deepEqual(p(back).personalityRevision.candidate,personalitySnapshot(first));
 const down=changeTrainingProduct(replaced,owner,ids[0],'unpublish');
 assert.equal(p(down).personalityRevision,undefined);
 assert.equal(p(down).personalityRevisionHistory[0].status,'已撤回');
 assert.equal(reviewProductPersonality(down,admin,owner.id,ids[0],true,'通过',p(replaced).personalityRevision.submittedAt),down);
});
