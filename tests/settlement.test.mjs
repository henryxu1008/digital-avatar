import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,grantPoints,roundPoints} from '../src/identity.ts';
import {allocateTeacherPoints} from '../src/teacher-credit-allocation.ts';
import {commissionPolicy,saveCommissionPolicy,splitServiceCharge} from '../src/settlement-policy.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {appendMarketMessage,openVisitorAccount} from '../src/market-conversations.ts';
import {spendablePoints,walletAllocation} from '../src/wallet-allocation.ts';

test('administrator allocates to teachers and teachers transfer conserved credits to authorized students',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),limited=activeUser(s,'A002'),teacher=activeUser(s,'T001');
 assert.equal(allocateTeacherPoints(s,limited,teacher.id,25,'alloc'),s);
 assert.equal(allocateTeacherPoints(s,admin,'S001',25,'alloc'),s);
 s=allocateTeacherPoints(s,admin,teacher.id,25,'alloc');
 assert.equal(allocateTeacherPoints(s,admin,teacher.id,25,'alloc'),s);
 const before=s.personal[teacher.id].points,students=s.classes.find(c=>c.id==='C01').studentIds.filter(id=>s.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'));
 assert.equal(grantPoints(s,teacher,'C01',before,1,'too-much'),s);
 const next=grantPoints(s,teacher,'C01',10,1,'batch');assert.notEqual(next,s);
 assert.equal(next.personal[teacher.id].points,roundPoints(before-10*students.length));
 for(const id of students){assert.equal(next.personal[id].points,roundPoints(s.personal[id].points+10));assert.equal(spendablePoints(next.personal[id].ledger),roundPoints(spendablePoints(s.personal[id].ledger)+10))}
 assert.equal(grantPoints(next,teacher,'C01',10,1,'batch'),next);
 assert.equal(grantPoints(next,teacher,'C02',10,2,'other'),next);
 assert.equal(grantPoints(next,teacher,'C01',5,1,'invalid',['S002']),next);
 assert.equal(grantPoints(next,teacher,'C01',5,1,'empty',[]),next);
 const single=grantPoints(next,teacher,'C01',5,1,'single',['S001']);
 assert.equal(single.personal.S001.points,roundPoints(next.personal.S001.points+5));
 assert.equal(single.personal.S003.points,next.personal.S003.points);
 assert.equal(single.personal[teacher.id].points,roundPoints(next.personal[teacher.id].points-5));
});

test('commission is versioned and self-use is charged without creator income',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),seller=activeUser(s,'S001'),buyer=activeUser(s,'S002');
 assert.equal(saveCommissionPolicy(s,buyer,30),s);assert.equal(saveCommissionPolicy(s,admin,101),s);
 s=saveCommissionPolicy(s,admin,30);assert.equal(commissionPolicy(s).rate,30);
 assert.deepEqual(splitServiceCharge(s,10,buyer.id,seller.id),{commission:3,authorShare:7,platformRetained:3,commissionRate:30,commissionVersion:commissionPolicy(s).version});
 s=saveAvatarProfile(s,seller,{name:'分身',intro:'学习辅助',visibility:'仅自己'});
 const avatarId=s.personal[seller.id].avatars.at(-1).id;s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,seller,{name:'提纲',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id;s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 const key='service:'+seller.id+':'+id,before=s.personal[seller.id].points;
 const own=appendMarketMessage(s,{userId:seller.id},[],key,'整理我的提纲'),ownUsage=own.serviceUsage[0];
 assert.ok(ownUsage.points>0);assert.equal(ownUsage.authorShare,0);assert.equal(ownUsage.platformRetained,ownUsage.points);
 assert.equal(own.personal[seller.id].points,roundPoints(before-ownUsage.points));
 const other=appendMarketMessage(own,{userId:buyer.id},[],key,'整理学习提纲'),usage=other.serviceUsage[0];
 assert.equal(usage.authorShare,roundPoints(usage.points-usage.commission));
 assert.equal(other.personal[seller.id].points,roundPoints(own.personal[seller.id].points+usage.authorShare));
 assert.equal(walletAllocation(other.personal[seller.id].ledger).earnings,usage.authorShare);
 const changed=saveCommissionPolicy(other,admin,50);assert.equal(changed.serviceUsage[0].commissionRate,30);
 const visitor=openVisitorAccount(changed,'V001'),external=appendMarketMessage(visitor,{visitorId:'V001'},[],key,'你好');
 assert.equal(external.serviceUsage[0].commissionRate,50);assert.ok(spendablePoints(external.personal[seller.id].ledger)>0);
});
