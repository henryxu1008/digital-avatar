import test from 'node:test';
import assert from 'node:assert/strict';
import {schoolVisionFixture} from './school-vision-fixture.mjs';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';

test('actual student workbench edits original FAQ into a private note, and a fresh mobile device reads it',{timeout:240000},async t=>{
 const f=await schoolVisionFixture(t);let first,second;
 try{
  const {openPage,state}=await freeBrowser(t,f,{schoolTransport:f});
  first=await openPage('S001','学生端/AI学习工作台',1440);
  const ask=first.getByLabel('学习问题',{exact:true});
  await ask.fill('什么是泛化能力？');await ask.press('Enter');
  const turn=first.locator('[data-study-turn]').filter({hasText:'什么是泛化能力？'});
  await turn.getByText(/模型对新数据保持预测能力的表现/).waitFor();
  await turn.getByRole('button',{name:'编辑并保存学习笔记',exact:true}).click();
  const editor=turn.locator('.wb-note-editor-content[contenteditable=true],.wb-note-editor-content [contenteditable=true]').first();
  await editor.fill('我已校正原答案并添加私人复习要点。');
  await turn.getByRole('button',{name:'保存学习笔记',exact:true}).click();
  await turn.locator('.wb-note-editor').waitFor({state:'hidden'});
  await turn.getByText(/模型对新数据保持预测能力的表现/).waitFor();
  const notes=await f.call('S001','/resources?kind=note');
  assert.equal(notes.total,1);
  const row=await f.call('S001b','/resources/'+notes.items[0].resourceId);
  assert.equal(row.text,'我已校正原答案并添加私人复习要点。');
  second=await openPage('S001b','学生端/AI学习工作台',390);
  await second.locator('[data-study-turn]').filter({hasText:'什么是泛化能力？'}).getByRole('button',{name:'编辑并保存学习笔记',exact:true}).click();
  await second.locator('.wb-note-editor').getByText('我已校正原答案并添加私人复习要点。',{exact:true}).waitFor();
  assert.equal(f.state.calls,0);
  assert.deepEqual(state.failures,[]);
 }finally{await first?.close();await second?.close();await f.close()}
});
