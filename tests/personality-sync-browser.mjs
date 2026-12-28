import {readPersistedStore} from './persisted-store.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4215';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4215','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(async()=>{
  const i=await import('/src/identity.ts'),a=await import('/src/personal-avatar.ts'),k=await import('/src/student-skills.ts'),c=await import('/src/training-commerce.ts'),safety=await import('/src/content-safety.ts');
  let s=i.seedStore();const u=i.activeUser(s,'S001'),admin=i.activeUser(s,'A001'),avatarId=s.personal[u.id].avatars[0].id;
  s=a.saveSoul(s,u,avatarId,{identity:'学习教师',values:'尊重证据',style:'案例讲解',boundaries:'拒绝代考'});
  s=k.bindSkill(s,u,'builtin-outline',avatarId,true);
  s=c.saveTrainingProduct(s,u,{name:'已发布商品',description:'整理提纲',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
  const id=c.productsFor(s,u)[0].id;s=c.changeTrainingProduct(s,u,id,'submit');s=c.reviewTrainingProduct(s,admin,u.id,id,true,'通过');
  s=safety.saveSafetyRule(s,admin,{term:'限制测试词',scope:'公开发布',enabled:true});
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2',u.id);
 });
 await page.addInitScript(()=>{if(!sessionStorage.getItem('digital-avatar-session-v2'))sessionStorage.setItem('digital-avatar-session-v2','S001')});
 const route=async(role,name)=>{await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));await page.reload()};
 await route('学生端','我的分身');
 await page.locator('.personal-avatar-card').first().getByRole('button',{name:'配置'}).click();
 await page.getByRole('button',{name:'人格'}).click();
 await page.getByLabel('沟通风格').fill('简洁举例');await page.getByRole('button',{name:'保存配置'}).click();

 // Change language with the actual dialog open, without replacing the user's draft.
 const language=lang=>page.evaluate(async lang=>(await import('/src/i18n.ts')).setLanguage(lang),lang);
 const english=page.getByRole('dialog',{name:'Confirm personality changes'});
 const history=page.locator('.avatar-config-body > details.personality-preview');
 const expectEnglish=text=>{
  assert.match(text,/[a-z]/i);
  assert.doesNotMatch(text,/\p{Script=Han}/u);
 };
 const expectEnglishUI=async root=>{
  const text=await root.textContent();
  // Data authored by students and reviewers must not go through the UI translator.
  expectEnglish(text.replace(/已发布商品|学习教师|尊重证据|简洁举例|拒绝代考|分步提示|核对通过/g,''));
 };
 const confirm=async(button,accept=false)=>{
  const [message]=await Promise.all([
   page.waitForEvent('dialog',{timeout:5000}).then(async d=>{
    const message=d.message();
    if(accept)await d.accept();else await d.dismiss();
    assert.equal(d.type(),'confirm');
    return message;
   }),
   button.click()
  ]);
  expectEnglish(message);
  return message;
 };
 const dialog=page.getByRole('dialog',{name:'确认人格变更'});
 await dialog.getByRole('checkbox',{name:/已发布商品/}).waitFor();
 await language('en');
 await english.getByText('Published products (1)',{exact:true}).waitFor({timeout:5000});
 const item=english.getByRole('checkbox',{name:/已发布商品/});
 assert.equal(await item.isChecked(),true);
 await english.getByRole('button',{name:'Deselect all'}).click();
 await english.getByText('Products selected: 0',{exact:true}).waitFor();
 assert.equal(await item.isChecked(),false);
 assert.ok(await english.getByRole('button',{name:'Save personality'}).isEnabled());
 await english.getByRole('button',{name:'Select products with changes'}).click();
 await english.getByText('Products selected: 1',{exact:true}).waitFor();
 assert.equal(await item.isChecked(),true);
 await english.locator('summary').click();
 assert.deepEqual(await english.locator('.personality-summary dd').allTextContents(),['学习教师','尊重证据','简洁举例','拒绝代考']);
 await expectEnglishUI(english);
 await language('zh');
 await dialog.getByRole('button',{name:'保存并提交商品审核'}).click();
 const state=()=>readPersistedStore(page);
 let store=await state();
 assert.equal(store.personal.S001.trainingProducts[0].personality.style,'案例讲解');
 assert.equal(store.personal.S001.trainingProducts[0].personalityRevision.candidate.style,'简洁举例');

 // A second save must warn about replacing the pending review. Dismissal must do nothing.
 const pending=store.personal.S001.trainingProducts[0].personalityRevision;
 await page.getByLabel('沟通风格').fill('分步提示');
 await page.getByRole('button',{name:'保存配置'}).click();
 await dialog.waitFor();
 await language('en');
 await english.locator('.personality-sync-list').getByText(/Pending review/i).waitFor();
 await expectEnglishUI(english);
 const submit=english.getByRole('button',{name:'Save and submit for review'});
 assert.match(await confirm(submit),/replac/i);
 assert.ok(await english.isVisible());
 assert.deepEqual((await state()).personal.S001.trainingProducts[0].personalityRevision,pending);
 await confirm(submit,true);
 await english.waitFor({state:'hidden'});
 expectEnglish(await page.locator('.toast').innerText({timeout:2500}));
 store=await state();
 const product=store.personal.S001.trainingProducts[0];
 assert.equal(product.personality.style,'案例讲解');
 assert.equal(product.personalityRevision.candidate.style,'分步提示');
 assert.equal(product.personalityRevision.status,'待审核');
 assert.equal(product.personalityRevisionHistory[0].status,'已替换');
 await history.getByText('Personality sync and review history',{exact:true}).click();
 await history.getByText(/已发布商品.*Pending review/i).waitFor();
 await expectEnglishUI(history);
 const undo=history.getByRole('button',{name:'Undo this change'});
 assert.equal(await undo.count(),2);
 assert.equal(await undo.last().isDisabled(),true);
 assert.match(await confirm(history.getByRole('button',{name:'Withdraw changes'})),/withdraw/i);
 assert.equal((await state()).personal.S001.trainingProducts[0].personalityRevision.status,'待审核');

 // An unsaved edit adds a warning. Returning to the saved draft restores the ordinary prompt.
 await language('zh');
 await page.getByLabel('沟通风格').fill('尚未保存的修改');
 await language('en');
 assert.match(await confirm(undo.first()),/unsaved/i);
 await language('zh');
 assert.equal(await page.getByLabel('沟通风格').inputValue(),'尚未保存的修改');
 await page.getByLabel('沟通风格').fill('分步提示');
 await language('en');
 assert.doesNotMatch(await confirm(undo.first(),true),/unsaved/i);
 store=await state();
 assert.ok(store.personalityChanges[0].rolledBackAt);
 assert.deepEqual(store.personal.S001.trainingProducts[0].personalityRevision,pending);
 await expectEnglishUI(history);
 await language('zh');

 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await route('管理端','商品管理');
 await page.getByRole('button',{name:'师生商品审核'}).click();
 await page.getByRole('button',{name:'审核变更'}).click();
 const review=page.getByRole('dialog',{name:'审核商品人格变更'});
 assert.equal(await review.getByRole('button',{name:'通过变更'}).isDisabled(),true);
 await review.getByLabel('审核意见').fill('核对通过');
 await review.getByRole('button',{name:'通过变更'}).click();
 store=await state();assert.equal(store.personal.S001.trainingProducts[0].personality.style,'简洁举例');
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await route('学生端','我的分身');
 await page.locator('.personal-avatar-card').first().getByRole('button',{name:'配置'}).click();
 await page.getByRole('button',{name:'人格'}).click();
 // History keeps the reviewer note and submitted content, but formats the review date in English.
 await language('en');
 await history.getByText('Personality sync and review history',{exact:true}).click();
 await history.locator('summary').filter({hasText:'已发布商品'}).click();
 const reviewed=store.personal.S001.trainingProducts[0].personalityRevisionHistory[0];
 assert.equal(reviewed.status,'已通过');
 const date=await page.evaluate(time=>new Date(time).toLocaleDateString('en-US'),reviewed.reviewedAt);
 const row=history.getByText(/Approved.*核对通过/i);
 await row.waitFor();
 assert.ok((await row.innerText()).includes(date));
 assert.ok((await history.textContent()).includes('简洁举例'));
 assert.equal(await history.getByRole('button',{name:'Undo this change'}).isDisabled(),true);
 await expectEnglishUI(history);
 // The same validation error should follow the language without resetting the input.
 await page.getByLabel('Identity',{exact:true}).fill('');
 await page.getByRole('button',{name:/^Save configuration$/i}).click();
 await page.getByRole('alert').filter({hasText:/identity/i}).waitFor();
 await language('zh');
 await page.getByText('请填写身份设定',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('身份设定').inputValue(),'');
 await page.getByLabel('身份设定').fill('包含限制测试词');
 await page.getByRole('button',{name:'保存配置'}).click();
 await dialog.getByRole('alert').waitFor();
 assert.equal(await dialog.getByRole('button',{name:'保存并提交商品审核'}).isDisabled(),true);
 await language('en');
 expectEnglish(await english.getByRole('alert').innerText());
 assert.equal(await english.getByRole('button',{name:'Save and submit for review'}).isDisabled(),true);
 assert.deepEqual(errors,[]);
 console.log('Product personality review browser flow passed');
}finally{await browser?.close();server.kill()}
