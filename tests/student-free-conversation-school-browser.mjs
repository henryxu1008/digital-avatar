import test from 'node:test';
import assert from 'node:assert/strict';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';
import {freeConversationFixture} from './student-free-conversation-fixture.mjs';

test('actual student free-mode entry: two independent school devices, saved to separate domains, lost acknowledgements, peer isolation',{timeout:240000},async t=>{
 const f=await freeConversationFixture(t);
 const {openPage,check,state}=await freeBrowser(t,f,{dropKnowledge:true,dropMemory:true});
 async function open(sub,width=1350){
  const page=await openPage(sub,'学生端/AI学习工作台',width);
  const area=page.locator('.student-workbench');
  await area.getByRole('button',{name:'自由对话',exact:true}).click();
  return {page,area,view:area.locator('.student-free-layout')};
 }
 const first=await open('S001'),view=first.view;
 await view.getByRole('option',{name:f.avatarFields.name}).waitFor({state:'attached'});
 await view.getByRole('option',{name:'实验方法库'}).waitFor({state:'attached'});
 await view.getByLabel('会话消息').fill(f.prompt);
 await view.getByLabel('会话消息').press('Enter');
 const reply='第一段第二段已完成';
 await view.getByText(reply,{exact:true}).first().waitFor({timeout:35000});
 const save=async(target,context)=>{
  const b=context.getByRole('button',{name:target,exact:true});
  await b.click();await context.getByRole('textbox',{name:'可直接编辑的 AI 回复'}).fill(f.edited);await b.click();
 };
 await save('保存到学习笔记',view);
 await check(first.page,'已保存到私人学习笔记，原对话不变。');
 await save('保存到知识库',view);
 await check(first.page,'已保存到该分身关联的知识库，原对话保持不变。');
 assert.equal(state.dropKnowledge,false);
 await save('保存到个人记忆',view);
 await view.getByText('暂未保存，已保留整理内容。',{exact:true}).waitFor();assert.equal(state.dropMemory,false);
 const second=await open('S001',390);
 await second.view.getByRole('option',{name:f.prompt,exact:true}).waitFor({state:'attached'});
 await second.view.getByLabel('历史自由对话').selectOption({label:f.prompt});
 await second.view.getByText(reply,{exact:true}).first().waitFor();
 assert.equal(await second.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await save('保存到学习笔记',second.view);await check(second.page,'已保存到私人学习笔记，原对话不变。');
 await save('保存到个人记忆',second.view);
 await check(second.page,'已保存到该分身的个人记忆，原对话保持不变。');
 await save('保存到知识库',second.view);
 await second.page.getByText('已保存到该分身关联的知识库，原对话保持不变。',{exact:true}).waitFor();
 const privateMemory=await f.mem('S001','state');
 assert.equal(privateMemory.rows.length,1);assert.deepEqual(f.calls,['vector']);
 assert.equal((await f.ok(f.mountPath)).links.length,2);assert.equal(state.submitted,1);
 const peer=await open('S002');
 assert.equal(await peer.view.getByRole('option',{name:f.prompt,exact:true}).count(),0);
 assert.equal((await f.mem('S002','state')).rows.length,0);assert.deepEqual(state.failures,[]);
});
