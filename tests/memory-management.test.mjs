import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {setAvatarMemoryEnabled,captureMarketMemory,recallOwnServiceMemory,memoriesFor,removeMemory,memoryConversationSources,setCourseMemoryEnabled,syncCourseLearningMemories,recallCourseMemory} from '../src/avatar-memory.ts';

test('explicit service memory stays owner-scoped, traces sources and respects session and deletion',()=>{
 let s=legacySeedStore();const a=activeUser(s,'S001'),b=activeUser(s,'T001'),avatar=s.personal[a.id].avatars[0].id;
 const product={id:'memory-product',avatarId:avatar,status:'已发布'};
 const conversation={id:'session-a',principalId:a.id,agentKey:'service:'+a.id+':'+product.id,updatedAt:new Date().toISOString(),messages:[
  {id:'message-1',role:'用户',text:'请记住：我喜欢案例学习'},
  {id:'message-2',role:'用户',text:'请记住会话级：本次复习财政学'},
  {id:'message-3',role:'用户',text:'请记住：密码12345678'}
 ]};
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],memories:[],memoryProcessedRefs:[],trainingProducts:[product]}},marketConversations:[conversation]};
 assert.equal(captureMarketMemory(s,a,avatar,conversation.id,'message-1'),s);
 s=setAvatarMemoryEnabled(s,a,avatar,true);
 s=captureMarketMemory(s,a,avatar,conversation.id,'message-1');
 s=captureMarketMemory(s,a,avatar,conversation.id,'message-2');
 assert.equal(captureMarketMemory(s,a,avatar,conversation.id,'message-3'),s);
 assert.equal(memoriesFor(s,a).length,2);
 assert.equal(memoryConversationSources(s,a,memoriesFor(s,a)[0])[0].question,'请记住会话级：本次复习财政学');
 assert.deepEqual(memoryConversationSources(s,b,memoriesFor(s,a)[0]),[]);
 assert.equal(recallOwnServiceMemory(s,a.id,a.id,avatar,'session-a').length,2);
 assert.equal(recallOwnServiceMemory(s,a.id,a.id,avatar,'other-session').length,1);
 assert.deepEqual(recallOwnServiceMemory(s,b.id,a.id,avatar,'session-a'),[]);
 const id=memoriesFor(s,a).find(m=>m.scope==='分身级').id;s=removeMemory(s,a,id);
 assert.equal(captureMarketMemory(s,a,avatar,conversation.id,'message-1'),s);
 s=setAvatarMemoryEnabled(s,a,avatar,false);assert.deepEqual(recallOwnServiceMemory(s,a.id,a.id,avatar,'session-a'),[]);
});

test('course memories require consent and do not cross learners or courses',()=>{
 let s=legacySeedStore();const a=activeUser(s,'S001'),b=activeUser(s,'T001');
 assert.deepEqual(recallCourseMemory(s,a,1),[]);
 s=setCourseMemoryEnabled(s,a,1,true);s=syncCourseLearningMemories(s,a,1,[{point:'公共产品',ref:'review-1'}]);
 assert.equal(recallCourseMemory(s,a,1)[0].content,'需复习：公共产品');
 assert.deepEqual(recallCourseMemory(s,b,1),[]);
 s=syncCourseLearningMemories(s,a,1,[]);assert.deepEqual(recallCourseMemory(s,a,1),[]);
});
import {saveMemory,editMemoryContent} from '../src/avatar-memory.ts';
test('manual memories reject credentials and preserve valid edits',()=>{
 let s=legacySeedStore();const u=activeUser(s,'S001'),id=s.personal[u.id].avatars[0].id;
 assert.equal(saveMemory(s,u,{scope:'分身级',avatarId:id,title:'密码',content:'12345678',enabled:true}),s);
 s=saveMemory(s,u,{scope:'分身级',avatarId:id,title:'学习偏好',content:'喜欢案例',enabled:true});
 const m=memoriesFor(s,u)[0];
 assert.equal(editMemoryContent(s,u,m.id,'验证码','123456'),s);
 const edited=editMemoryContent(s,u,m.id,'学习偏好','喜欢图表');
 assert.equal(memoriesFor(edited,u)[0].content,'喜欢图表');
});
