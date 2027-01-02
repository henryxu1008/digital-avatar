import test from 'node:test';
import assert from 'node:assert/strict';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';
import {freeConversationFixture} from './student-free-conversation-fixture.mjs';
test('actual school home: selecting an owned persona and asking an unsupported question never dispatches a model', {timeout:180000},async t=>{
 const f=await freeConversationFixture(t),{openPage,state}=await freeBrowser(t,f);
 const p=await openPage('S001','学生端/学习驾驶仓',1440);
 await p.getByRole('button',{name:'选择个人分身'}).click();
 const dialog=p.getByRole('dialog',{name:'选择个人分身'});await dialog.getByRole('checkbox',{name:'选择 '+f.avatarFields.name,exact:true}).check();
 await dialog.getByRole('button',{name:'进入会话'}).click();
 await p.getByLabel('会话消息').fill('海星如何再生？');await p.getByLabel('会话消息').press('Enter');
 const msg='当前分身已挂载的知识中没有找到能支持回答的原文。本次未调用模型。';
 try{await p.getByText(msg,{exact:true}).waitFor({timeout:40000})}catch(e){throw Error(e.message+'; '+JSON.stringify(state.network.slice(-14))+'; '+(await p.locator('body').innerText()).slice(-750))}
 const {rows}=await f.api.pool.query('SELECT plan,points,request_digest,dispatched_at,status FROM teaching.conversation_tasks');
 assert.equal(rows.length,1);assert.equal(rows[0].plan.selection.knowledgeOnly,true);assert.equal(rows[0].points,null);assert.equal(rows[0].request_digest,null);assert.equal(rows[0].dispatched_at,null);
 const peer=await openPage('S002','学生端/学习驾驶仓',390);
 await peer.getByRole('button',{name:'选择个人分身'}).click();
 const empty=peer.getByRole('dialog',{name:'选择个人分身'});await empty.getByText('还没有可用的个人分身').waitFor();assert.equal(await empty.getByRole('checkbox',{name:'选择 '+f.avatarFields.name}).count(),0);
 assert.equal(rows[0].status,'completed');assert.deepEqual(state.failures,[]);assert.equal(state.submitted,1);
});
