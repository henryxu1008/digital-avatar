import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {validServicePolicy,serviceFreeReason,serviceCost} from '../src/service-policy.ts';
import {savePlatformService,unpublishPlatformService,removePlatformService} from '../src/platform-services.ts';
import {marketEntries,openVisitorAccount,appendMarketMessage,serviceTurnEstimate} from '../src/market-conversations.ts';
import {saveSafetyRule} from '../src/content-safety.ts';

test('legacy free settings never waive token charges and course authorization is checked',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),policy={category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[1]};
 assert.equal(validServicePolicy(s,teacher,policy),true);
 assert.equal(validServicePolicy(s,teacher,{...policy,freeCourseIds:[2]}),false);
 const product={policy};
 assert.equal(serviceFreeReason(s,'S001','T001',product),undefined);
 const revoked={...s,classes:s.classes.map(c=>({...c,studentIds:c.studentIds.filter(id=>id!=='S001')}))};
 assert.equal(serviceFreeReason(revoked,'S001','T001',product),undefined);
 assert.equal(serviceCost(policy,1000,1000),3);
});

test('only full administrators publish platform products and unpublishing stops usage',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 const agents=[{id:'platform-test',name:'测试智能体'}],draft={agentId:'platform-test',name:'平台辅导',description:'学习指导',category:'经济学与管理学',inputRate:'1',outputRate:'2'};
 assert.equal(savePlatformService(s,student,agents,draft,true),s);
 s=savePlatformService(s,admin,agents,draft,true);const entry=marketEntries(s,agents)[0];assert.ok(entry);
 s=openVisitorAccount(s,'V001');const next=appendMarketMessage(s,{visitorId:'V001'},agents,entry.key,'你好');assert.ok(next.serviceUsage[0].points>0);
 const quote=serviceTurnEstimate(s,entry,'visitor:V001','你好');
 assert.equal(quote.points,next.serviceUsage[0].points);
 const off=unpublishPlatformService(next,admin,s.platformServices[0].id);
 assert.equal(unpublishPlatformService(off,admin,s.platformServices[0].id),off);
 assert.equal(removePlatformService(off,admin,s.platformServices[0].id),off);
 assert.equal(marketEntries(off,agents).length,0);assert.equal(appendMarketMessage(off,{visitorId:'V001'},agents,entry.key,'继续'),off);
});
test('unused platform drafts can be removed by full administrators only',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),limited=activeUser(s,'A002'),agents=[{id:'a',name:'助手'}];
 const draft={agentId:'a',name:'辅导商品',description:'学习指导',category:'经济学与管理学',inputRate:'1',outputRate:'2'};
 const next=savePlatformService(s,admin,agents,draft,false),id=next.platformServices[0].id;
 assert.equal(savePlatformService(next,admin,agents,draft,false),next);
 assert.equal(removePlatformService(next,limited,id),next);
 assert.equal(removePlatformService(next,admin,id).platformServices.length,0);
});
test('public safety applies to platform publication and existing listings',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),agents=[{id:'a',name:'助手'}];
 const draft={agentId:'a',name:'公开辅导',description:'学习指导',category:'经济学与管理学',inputRate:'1',outputRate:'2'};
 const published=savePlatformService(s,admin,agents,draft,true);
 s=saveSafetyRule(published,admin,{term:'学习指导',scope:'公开发布',enabled:true});
 assert.equal(marketEntries(s,agents).length,0);
 assert.equal(savePlatformService(s,admin,agents,draft,true),s);
});
