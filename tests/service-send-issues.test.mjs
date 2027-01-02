import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {appendMarketMessage,serviceSendIssue} from '../src/market-conversations.ts';
import {saveSafetyRule} from '../src/content-safety.ts';

test('service failures explain the cause and leave balances and history unchanged',()=>{
 let s=seedStore();const seller=activeUser(s,'S001'),buyer=activeUser(s,'S002'),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,seller,{name:'学习分身',intro:'辅导',visibility:'仅自己'});
 const avatarId=s.personal[seller.id].avatars.at(-1).id;s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,seller,{name:'提纲商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id,key='service:'+seller.id+':'+id;
 s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');
 const principal={userId:buyer.id};assert.equal(serviceSendIssue(s,principal,[],key,'正常问题'),undefined);
 const empty={...s,personal:{...s.personal,[buyer.id]:{...s.personal[buyer.id],points:0}}};
 assert.match(serviceSendIssue(empty,principal,[],key,'正常问题'),/积分不足/);assert.equal(appendMarketMessage(empty,principal,[],key,'正常问题'),empty);
 s=saveSafetyRule(s,admin,{term:'禁止词',scope:'对话输入',enabled:true});
 assert.match(serviceSendIssue(s,principal,[],key,'禁止词'),/内容安全/);
 assert.equal(appendMarketMessage(s,principal,[],key,'禁止词'),s);
 s=saveSafetyRule(s,admin,{term:'正式模型服务尚未接入',scope:'对话输出',enabled:true});
 assert.match(serviceSendIssue(s,principal,[],key,'正常问题'),/回复未通过/);
 assert.equal(appendMarketMessage(s,principal,[],key,'正常问题'),s);
 assert.match(serviceSendIssue(s,{userId:'missing'},[],key,'问题'),/登录/);
 const off=changeTrainingProduct(s,seller,id,'unpublish');assert.match(serviceSendIssue(off,principal,[],key,'问题'),/下架/);
});
