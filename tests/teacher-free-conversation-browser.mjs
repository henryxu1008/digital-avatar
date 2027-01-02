import test from 'node:test';
import assert from 'node:assert/strict';
import {freeConversationFixture} from './student-free-conversation-fixture.mjs';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';

test('original teacher free-mode saves the ordinary settled turn to its two separately authorized destinations',{timeout:170000},async t=>{
 const f=await freeConversationFixture(t,'T001'),run=await freeBrowser(t,f);
 const page=await run.openPage('T001','教师端/AI学习工作台');
 try{
  await page.getByRole('button',{name:'自由模式',exact:true}).click();
  const area=page.locator('.teach-free-settings'),pane=page.locator('.teach-free-chat');
  await area.getByLabel('目标分身').selectOption({label:f.avatarFields.name});
  await area.getByLabel('保存到知识库').selectOption({label:'实验方法库'});
  await pane.getByLabel('会话消息').fill(f.prompt);
  await pane.getByLabel('会话消息').press('Enter');
  await pane.getByText('第一段第二段已完成',{exact:true}).first().waitFor({timeout:40000});
  for(const [target,expected] of [['保存到知识库','已保存到分身知识库，原对话保持不变。'],['保存到个人记忆','已保存到该分身的个人记忆，原对话保持不变。']]){
   const b=pane.getByRole('button',{name:target,exact:true});await b.click();
   await pane.getByRole('textbox',{name:'可直接编辑的 AI 回复'}).fill(f.edited);await b.click();
   await run.check(page,expected);
  }
  const second=await run.openPage('T001','教师端/AI学习工作台',390);
  await second.getByRole('button',{name:'自由模式',exact:true}).click();
  const history=second.getByLabel('历史自由对话');
  await history.selectOption({label:f.prompt});
  await second.locator('.teach-free-chat').getByText('第一段第二段已完成',{exact:true}).first().waitFor();
  assert.equal(await second.locator('.teach-free-chat').getByText(f.edited,{exact:true}).count(),0);
  const state=await f.mem('T001','state');
  assert.equal(state.rows.length,1);assert.equal((await f.ok(f.mountPath)).links.length,2);assert.deepEqual(f.calls,['vector']);assert.equal(run.state.submitted,1);assert.deepEqual(run.state.failures,[]);
 }catch(e){t.diagnostic((await page.locator('body').innerText()).slice(-3000));t.diagnostic(JSON.stringify(run.state.network.slice(-35)));throw e}
});
