import assert from 'node:assert/strict';
import test from 'node:test';
import {withSchoolDevices} from './school-resource-device.mjs';
import {selfPath} from '../shared/self-experiment-api.ts';

const button=(p,name)=>p.getByRole('button',{name,exact:true});
test('upstream official catalog, personal practice, and final review use the school across devices',{timeout:240000},async t=>{
 await withSchoolDevices(t,{failures:['project','claim','save','review']},async({open,api,errors,posts,drops})=>{
  const publish=await open('官方实验项目','A001');
  await button(publish,'＋ 新增项目').click();
  const edit=publish.getByRole('dialog',{name:'配置实验项目'});
  assert.equal(await edit.getByRole('switch').isChecked(),false);
  for(const [label,value] of Object.entries({'项目名称':'跨端自主项目','实验指导':'原指导','参考资料':'材料','验收标准':'标准','完成奖励积分':'1','总领取次数':'1'}))
   await edit.getByLabel(label,{exact:true}).fill(value);
  await button(edit,'发布项目').click();
  await publish.getByText('跨端自主项目',{exact:true}).first().waitFor();
  const student=await open('实验项目');
  await button(student,'自主练习').click();
  await button(student,'领取并开始').click();
  await student.getByRole('textbox',{name:'练习记录',exact:true}).fill('设备一草稿');
  await button(student,'保存进度').click();
  await student.getByText('练习进度已保存',{exact:true}).waitFor();
  const other=await open('实验项目');
  await button(other,'自主练习').click();
  await button(other,'继续练习').click();
  const result=other.getByRole('textbox',{name:'练习记录',exact:true});
  assert.equal(await result.inputValue(),'设备一草稿');
  await result.fill('设备二完成');
  await button(other,'提交平台终验').click();
  await button(other,'等待终验').waitFor();
  const admin=await open('实训统计','A001');
  await admin.getByRole('tab',{name:/待终验/}).click();
  // Upstream presents course and independent final reviews as separate cards.
  // Select the exact independent request, not the other card's identical action.
  const queue=admin.locator('.practice-self-review');
  await queue.getByRole('heading',{name:'自主实验终验',exact:true}).waitFor();
  const row=queue.locator('.practice-review-row').filter({hasText:'跨端自主项目'});
  await row.getByText('学生甲 · 学生端',{exact:true}).waitFor();
  await button(row,'开始终验').click();
  const review=admin.getByRole('dialog',{name:'自主实验终验',exact:true});
  await review.getByText('设备二完成',{exact:true}).waitFor();
  await review.getByText('标准',{exact:true}).waitFor();
  await review.getByLabel('终验意见',{exact:true}).fill('验收通过');
  await button(review,'通过并结算').click();
  await review.waitFor({state:'hidden'});
  await queue.getByText('当前没有自主实验待终验申请',{exact:true}).waitFor();
  const completed=(await api.request('S001',selfPath)).data.runs[0];
  assert.equal(completed.status,'已完成');
  assert.equal(completed.result,'设备二完成');
  assert.equal(completed.reviews.length,1);
  assert.equal(completed.reviews[0].reviewerId,'A001');
  assert.equal(completed.reviews[0].feedback,'验收通过');
  assert.equal(completed.reviews[0].passed,true);
  assert.equal((await api.pool.query('SELECT count(*)::integer AS n FROM teaching.experiment_rewards')).rows[0].n,1);
  assert.equal(drops.size,0);
  assert.equal(posts.length,9);
  assert.equal(new Set(posts.map(r=>r[1])).size,5);
  assert.deepEqual(errors,[]);
 });
});
