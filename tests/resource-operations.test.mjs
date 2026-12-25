import {submitFeedback} from '../src/feedback-cases.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {platformAgentsFor,savePlatformProductWithAgent} from '../src/platform-agents.ts';
import {marketEntries,appendMarketMessage} from '../src/market-conversations.ts';
import {saveProductFeedback,resolveProductFeedback} from '../src/product-feedback.ts';
import {sidebarFor,getPage,canonicalPage} from '../src/navigation.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,adminUnpublishTrainingProduct,productsFor} from '../src/training-commerce.ts';

test('platform product creation validates and saves agent and rates together',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 Object.assign(s.models.find(m=>m.enabled),{name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'}});
 const config={name:'经济分析助手',intro:'辅助分析',prompt:'解释经济学概念',modelId:s.models.find(m=>m.enabled).id,knowledge:'供教学使用',skillIds:['builtin-outline'],welcome:'欢迎提问'};
 const product={agentId:'',name:'经济分析服务',description:'解释经济学概念',category:'经济学与管理学',inputRate:'1',outputRate:'2'};
 assert.equal(savePlatformProductWithAgent(s,student,[],product,config,true),s);
 assert.equal(savePlatformProductWithAgent(s,admin,[],{...product,inputRate:'0'},config,true),s);
 assert.equal(savePlatformProductWithAgent(s,admin,[],product,{...config,modelId:-1},true),s);
 let next=savePlatformProductWithAgent(s,admin,[],product,config,true);
 assert.notEqual(next,s);assert.equal(next.platformAgents.length,1);
 const item=next.platformServices[0],agent=next.platformAgents[0];
 assert.equal(item.agentId,agent.id);assert.equal(item.outputRate,'2');
 const agents=platformAgentsFor(next,[]);assert.equal(agents[0].welcome,'欢迎提问');
 assert.equal(marketEntries(next,agents)[0].name,product.name);
 const key='service:platform:'+item.id;
 assert.equal(saveProductFeedback(next,{userId:student.id},'platform',item.id,5,'有帮助'),next);
 next=appendMarketMessage(next,{userId:student.id},agents,key,'解释供需');
 assert.ok(next.serviceUsage?.length);
 const rated=saveProductFeedback(next,{userId:student.id},'platform',item.id,4,'有帮助');
 assert.equal(rated.productFeedback[0].rating,4);
 assert.equal(resolveProductFeedback(rated,student,rated.productFeedback[0].id,'处理'),rated);
 assert.equal(resolveProductFeedback(rated,admin,rated.productFeedback[0].id,'已处理').productFeedback[0].resolution,'已处理');
 const disabled={...rated,models:rated.models.map(m=>m.id===config.modelId?{...m,enabled:false}:m)};
 assert.equal(marketEntries(disabled,agents).length,0);
});
test('admin may unpublish submitted products without deleting history',()=>{
 let s=seedStore();const owner=activeUser(s,'S001'),admin=activeUser(s,'A001'),avatarId=s.personal[owner.id].avatars[0].id;
 s=bindSkill(s,owner,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,owner,{name:'提纲',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,owner)[0].id;
 s=changeTrainingProduct(s,owner,id,'submit');s=reviewTrainingProduct(s,admin,owner.id,id,true,'通过');
 assert.equal(adminUnpublishTrainingProduct(s,owner,owner.id,id,'原因'),s);
 assert.equal(adminUnpublishTrainingProduct(s,admin,owner.id,id,''),s);
 const next=adminUnpublishTrainingProduct(s,admin,owner.id,id,'需修改');
 assert.equal(productsFor(next,owner)[0].status,'已下架');
 assert.equal(productsFor(next,owner)[0].reviewNote,'需修改');
});
test('resource navigation uses one public catalog and two administration pages',()=>{
 const admin=sidebarFor('管理端').find(g=>g.title==='资源运营管理');
 assert.deepEqual(admin.pages.map(p=>p.title),['商品管理']);
 assert.ok(sidebarFor('管理端').find(g=>g.title==='积分与账务').pages.some(p=>p.title==='服务结算'));
 assert.equal(getPage('管理端','门户与分类').title,'商品管理');
 assert.equal(canonicalPage('学生端','学生分身'),'资源广场');
 assert.deepEqual(sidebarFor('教师端').find(g=>g.title==='资源广场').pages.map(p=>p.title),['资源广场']);
});

test('partial platform drafts can be saved but cannot be published',()=>{
 const s=seedStore(),admin=activeUser(s,'A001');
 const draft={agentId:'',name:'待完善商品',description:'',category:'',inputRate:'',outputRate:''};
 const next=savePlatformProductWithAgent(s,admin,[],draft,undefined,false);
 assert.notEqual(next,s);assert.equal(next.platformServices[0].published,false);
 assert.equal(savePlatformProductWithAgent(s,admin,[],draft,undefined,true),s);
 const config={name:'待完善智能体',intro:'',prompt:'',modelId:0,knowledge:'',skillIds:[],welcome:''};
 const withAgent=savePlatformProductWithAgent(s,admin,[],draft,config,false);
 assert.notEqual(withAgent,s);assert.equal(withAgent.platformAgents[0].name,config.name);
 const item=withAgent.platformServices[0];
 assert.equal(savePlatformProductWithAgent(withAgent,admin,[],{...draft,id:item.id,agentId:item.agentId,description:'说明',category:'经济学与管理学',inputRate:'1',outputRate:'2'},undefined,true),withAgent);
});

test('seller can save incomplete drafts and only submit complete products',()=>{
 let s=seedStore();const seller=activeUser(s,'S001'),other=activeUser(s,'T001');
 const draft={name:'待完善服务',description:'',avatarId:0,skillId:'',price:'',policy:{category:'经济学与管理学',inputRate:'',outputRate:'',freeCourseIds:[]}};
 const next=saveTrainingProduct(s,seller,draft,true);assert.notEqual(next,s);
 const product=productsFor(next,seller)[0];assert.equal(product.status,'草稿');
 assert.equal(changeTrainingProduct(next,seller,product.id,'submit'),next);
 assert.equal(saveTrainingProduct(next,other,{...draft,id:product.id},true),next);
 assert.equal(saveTrainingProduct(next,seller,{...draft,id:product.id,policy:{...draft.policy,inputRate:'0'}},true),next);
 const withCase={...next,feedbackCases:[{id:'case',ownerId:seller.id,productId:product.id,kind:'申诉',status:'待处理'}]};
 assert.equal(changeTrainingProduct(withCase,seller,product.id,'remove'),withCase);
});

test('resubmission preserves rejection and its appeal version',()=>{
 let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001'),avatarId=s.personal[seller.id].avatars[0].id;
 s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,seller,{name:'审核服务',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,false,'请补充说明');
 const rejected=productsFor(s,seller)[0];
 const next=changeTrainingProduct(s,seller,id,'submit'),item=productsFor(next,seller)[0];
 assert.equal(item.status,'待审核');assert.equal(item.reviewNote,undefined);
 assert.notEqual(item.updatedAt,rejected.updatedAt);
 assert.equal(item.versions[0].reviewNote,'请补充说明');
 const appealed=submitFeedback(next,seller,{id:'appeal-test',kind:'申诉',subject:'审核申诉',content:'请复核',productId:id,productVersion:rejected.updatedAt});
 assert.notEqual(appealed,next);
});
