import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {teachingTestServer} from './teaching-test-server.mjs';

test('school personal-avatar conversations retain a verified private source across restart without duplicating the recorded turn',async t=>{
 const api=await teachingTestServer(t,{browser:false});
 api.env.P3_TEST_MODEL='true';
 await api.restart();
 async function call(status,user,path,body,key=randomUUID()){
  const res=await api.request(user,path,{body,key});
  assert.equal(res.status,status,path+' '+JSON.stringify(res.data).slice(0,160));
  return res.data;
 }
 const owner='S001',peer='S002';
 const {avatarId,revision}=await call(200,owner,'/avatars',{name:'个人助理',identity:'学习伙伴',intro:'',values:'',style:'',boundaries:'',expectedRevision:0});
 const {conversationId}=await call(200,owner,'/conversations',{title:'个人分身练习',participants:[]});
 const path='/conversations/'+conversationId;
 assert.equal((await call(200,owner,path)).room.personalAvatarId,undefined);
 const selection={avatar:{avatarId,avatarRevision:revision,mountRevision:0}};
 const body={text:'复习今天的课程',expectedRevision:1,generate:{modelId:91,revision:1,selection}};
 const key=randomUUID();
 const receipt=await call(200,owner,path+'/messages',body,key);
 assert.ok(receipt.taskId);
 assert.equal((await call(200,owner,path)).room.personalAvatarId,avatarId);
 const list=await call(200,owner,'/conversations');
 assert.equal(list.items.find(r=>r.conversationId===conversationId)?.personalAvatarId,avatarId);
 await call(404,peer,path);
 assert.ok(!(await call(200,peer,'/conversations')).items.some(r=>r.conversationId===conversationId));
 const {conversationId:neutral}=await call(200,peer,'/conversations',{title:'普通会话',participants:[]});
 assert.equal((await call(200,peer,'/conversations/'+neutral)).room.personalAvatarId,undefined);
 const denied=await api.request(peer,'/conversations/'+neutral+'/messages',{body,key:randomUUID()});
 assert.ok([403,404].includes(denied.status),'another account cannot send with the private avatar');
 assert.equal((await call(200,peer,'/conversations/'+neutral)).room.personalAvatarId,undefined);
 await api.restart();
 assert.deepEqual(await call(200,owner,path+'/messages',body,key),receipt);
 const restored=await call(200,owner,path);
 assert.equal(restored.room.personalAvatarId,avatarId);
 assert.equal(restored.messages.filter(m=>m.role==='user').length,1);
 assert.equal((await api.pool.query('SELECT count(*)::int AS count FROM teaching.conversation_tasks WHERE room_id=$1',[conversationId])).rows[0].count,1);
});
