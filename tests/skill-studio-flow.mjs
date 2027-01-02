import {skillMenu} from './skill-management-navigation.mjs';
import assert from 'node:assert/strict';

export async function skillStudioFlow(page,origin,key){
 const button=name=>page.getByRole('button',{name,exact:true});
 const requests=[];
 const route='https://api.openai.com/v1/chat/completions';
 const draft={name:'供需讨论练习',category:'教学辅助',desc:'课堂讨论',instruction:'根据供需变化提出问题',param:'topic',sample:'价格上升'};
 const replies=[
  {changes:draft,roles:['教师','学生']},
  {changes:{instruction:draft.instruction+'，增加评分说明'},roles:['教师']},
  {changes:{desc:'只调整后的说明'},roles:null},
  {changes:{},roles:['学生']}
 ];
 const handler=async r=>{
  const req=r.request();
  assert.equal(req.headers().authorization,'Bearer '+key);
  const {model,messages}=req.postDataJSON();
  requests.push({model,messages});
  const content=messages[0].content.includes('changes')?JSON.stringify(replies.shift()):'模型实际响应内容';
  await r.fulfill({json:{model,choices:[{message:{content}}]}});
 };
 await page.route(route,handler);
 await page.goto(origin+'/#/管理端/技能管理');
 await button('创建技能').click();
 assert.equal(await page.getByLabel('选择模型').count(),0);
 await page.getByText('平台自动选择 · alpha',{exact:true}).first().waitFor();
 await page.getByLabel('描述技能需求').fill('创建一个师生都能用的供需讨论练习');
 await button('发送需求').click();
 await page.locator('input[placeholder="简洁描述技能用途"]').waitFor();
 const send=async (text,count)=>{
  await page.getByLabel('描述技能需求').fill(text);
  await button('发送需求').click();
  await page.locator('.smsg').nth(count-1).waitFor();
 };
 await send('仅教师可用，增加评分说明',2);
 await send('不要改为师生都可用，只调整说明',3);
 assert.deepEqual(JSON.parse(requests[2].messages[1].content).当前技能.roles,['教师']);
 await button('保存草稿').click();
 await page.getByText('草稿已保存到本地').waitFor();
 const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.ok(!(await state()).platformSkills?.some(k=>k.name===draft.name));
 await button('调试技能').click();
 assert.equal(await page.getByPlaceholder('输入一段测试材料').inputValue(),draft.sample);
 await page.getByPlaceholder('输入一段测试材料').fill('');
 assert.ok(await button('运行调试').isDisabled());
 await page.getByText('请输入测试材料，或载入默认测试输入。').waitFor();
 await button('载入默认测试输入').click();
 assert.ok(await button('运行调试').isEnabled());
 await button('运行调试').click();
 await page.getByText('模型实际响应内容',{exact:true}).waitFor();
 assert.deepEqual(requests.map(x=>x.model),['alpha','alpha','alpha','alpha']);
 assert.ok(requests[3].messages[0].content.includes(draft.instruction));
 assert.ok(requests[3].messages[1].content.includes(draft.sample));
 await button('下一步，设置发布范围').click();
 assert.equal(await page.getByRole('checkbox',{name:'教师端'}).isChecked(),true);
 assert.equal(await page.getByRole('checkbox',{name:'学生端'}).isChecked(),false);
 assert.ok(await button('确认发布').isDisabled());
 await page.getByRole('checkbox',{name:/确认新增开放给教师/}).check();
 await button('确认发布').click();
 await button('创建技能').waitFor();
 const stored=await state();
 assert.ok(stored.platformSkills.some(k=>k.name===draft.name&&k.enabled&&k.instruction===draft.instruction+'，增加评分说明'&&k.description==='只调整后的说明'));
 assert.deepEqual(stored.platformSkills.find(k=>k.name===draft.name).roles,['教师端']);
 assert.ok(!JSON.stringify(stored).includes(key));
 await skillMenu(page,draft.name,'停用技能');
 await button('确认').click();
 const card=page.locator('.scard').filter({hasText:draft.name});
 await card.getByRole('button',{name:'调试',exact:true}).click();
 await page.getByText('平台自动选择 · alpha',{exact:true}).first().waitFor();
 assert.equal(await page.getByPlaceholder('输入一段测试材料').inputValue(),draft.sample);
 await page.route(route,r=>r.fulfill({status:503,json:{error:{message:'service unavailable'}}}),{times:1});
 await button('运行调试').click();
 await page.locator('.swarn').waitFor();
 assert.equal(await button('下一步，设置发布范围').count(),0);
 await button('返回技能管理').click();
 await card.getByRole('button',{name:'版本',exact:true}).click();
 await button('恢复为草稿').first().click();
 await button('确认').click();
 await page.locator('textarea[placeholder="写明目标、执行步骤和输出格式"]').fill('尚未发布的修改');
 await button('保存修改').click();
 await page.getByText('修改已保存为草稿，发布后生效').waitFor();
 const saved=await state();
 assert.equal(saved.platformSkills.find(k=>k.name===draft.name).instruction,draft.instruction+'，增加评分说明');
 assert.ok(saved.skillStudio.some(r=>r.draft&&r.data.instruction==='尚未发布的修改'));
 await button('返回技能管理').click();
 await page.getByText('有待发布修改',{exact:true}).waitFor();
 await page.getByRole('button',{name:/^草稿\s*0$/}).click();
 assert.equal(await page.locator('.scard').count(),0);
 await page.getByRole('button',{name:/^全部技能/}).click();
 await skillMenu(page,draft.name,'丢弃草稿');
 await button('确认').click();
 const discarded=await state();
 assert.equal(discarded.platformSkills.find(k=>k.name===draft.name).instruction,draft.instruction+'，增加评分说明');
 assert.equal(discarded.skillStudio.find(r=>r.id===discarded.platformSkills.find(k=>k.name===draft.name).id).draft,false);
 await card.getByRole('button',{name:'编辑',exact:true}).click();
 await button('保存修改').click();
 await page.getByText('内容未变更，无需保存').waitFor();
 assert.equal((await state()).skillStudio.find(r=>r.id===discarded.platformSkills.find(k=>k.name===draft.name).id).draft,false);
 await send('把这个技能改成仅学生可用',1);
 await button('发布').click();
 assert.equal(await page.getByRole('checkbox',{name:'学生端'}).isChecked(),true);
 assert.equal(await page.getByRole('checkbox',{name:'教师端'}).isChecked(),false);
 await button('返回技能管理').click();
 await button('放弃修改').click();
 assert.equal(replies.length,0);
 await page.unroute(route,handler);
 await page.goto(origin+'/#/管理端/模型管理');
}
