import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {emptyPersonal,activeUser} from '../src/identity.ts';
import {createCreditCode} from '../src/credit-governance.ts';

const origin='http://127.0.0.1:4218';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4218','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 let s=seedStore();const student=s.users.find(u=>u.id==='S001');
 s.users.push({...student,id:'S-EXTRA',name:'学生乙'});
 s.personal['S-EXTRA']=emptyPersonal();
 for(let i=0;i<11;i++){
  const id='S-BULK-'+i;s.users.push({...student,id,name:'测试账号 '+i,studentNumber:'BULK'+i});
  s.personal[id]=emptyPersonal();
 }
 s=createCreditCode(s,activeUser(s,'A001'),{code:'CAMPUS-TEST',amount:5,kind:'赠送',limit:2,expiresAt:new Date(Date.now()+86400000).toISOString()});
 browser=await chromium.launch();const context=await browser.newContext({viewport:{width:1440,height:900}}),p=await context.newPage();
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin);
 await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},s);
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await p.reload();
 if(process.env.CREDIT_SCREENSHOT)await p.screenshot({path:process.env.CREDIT_SCREENSHOT});
 await p.getByRole('button',{name:'学生',exact:true}).click();
 await p.getByLabel('搜索账户').fill('测试账号');await p.getByLabel('选择全部筛选结果').check();
 await p.getByRole('button',{name:'下一页'}).click();assert.equal(await p.locator('.cw-account input:checked').count(),1);
 await p.getByLabel('仅看已选').check();assert.equal(await p.locator('.cw-account input:checked').count(),10);
 await p.getByLabel('仅看已选').uncheck();
 assert.equal(await p.getByLabel('搜索账户').inputValue(),'测试账号');
 await p.getByRole('button',{name:'清空选择'}).click();
 await p.getByRole('button',{name:'撤销清空'}).click();
 assert.equal(await p.locator('.cw-account input:checked').count(),10);
 await p.getByRole('button',{name:'清空选择'}).click();
 await p.getByLabel('搜索账户').fill('学生');await p.getByLabel('选择全部筛选结果').check();

 await p.getByRole('button',{name:'教师',exact:true}).click();
 await p.getByRole('dialog',{name:'切换账户类型'}).getByRole('button',{name:'取消'}).click();
 await p.getByRole('textbox',{name:/发放备注/}).fill('实训补充');
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('12.5');await p.getByRole('button',{name:'核对发放'}).click();
 const dialog=p.getByRole('dialog',{name:'确认批量发放'});await dialog.getByRole('button',{name:'取消'}).click();
 await p.getByRole('button',{name:'核对发放'}).click();await dialog.getByRole('button',{name:'确认发放'}).click();
 await p.waitForFunction(()=>{const j=JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditDistributionJobs?.[0];return j&&j.recipients.every(r=>r.status==='success')});
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.equal(saved.personal['S-EXTRA'].points,12.5);assert.equal(saved.creditAllocationBatches[0].total,25);
 assert.equal(saved.creditAllocationBatches[0].note,'实训补充');
 await p.getByLabel('选择全部筛选结果').check();
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('12.5');
 await p.getByRole('button',{name:'核对发放'}).click();
 assert.equal(await dialog.getByRole('button',{name:'确认发放'}).isDisabled(),true);
 await dialog.getByLabel('确认需要再次发放').check();
 assert.equal(await dialog.getByRole('button',{name:'确认发放'}).isEnabled(),true);
 await dialog.getByRole('button',{name:'取消'}).click();
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await p.reload();await p.getByRole('button',{name:'发放记录',exact:true}).click();
 await p.getByLabel('搜索记录').fill('不存在的备注');await p.getByText('暂无符合条件的发放记录。').waitFor();
 await p.getByRole('button',{name:'清除筛选'}).click();
 const recordsPanel=p.locator('section.cw-panel').filter({has:p.getByRole('heading',{name:'发放记录',exact:true})});
 await recordsPanel.getByLabel('开始日期').fill('2099-01-01');await p.getByText('暂无符合条件的发放记录。').waitFor();
 await p.getByRole('button',{name:'清除筛选'}).click();await p.getByRole('button',{name:'查看详情'}).first().click();
 await p.getByRole('dialog',{name:'发放详情'}).getByText(/学生乙/).waitFor();
 await p.getByRole('dialog',{name:'发放详情'}).getByText(/实训补充/).waitFor();
 await p.getByRole('dialog',{name:'发放详情'}).getByRole('button',{name:'关闭'}).click();
 const download= p.waitForEvent('download');await p.getByRole('button',{name:'导出筛选结果'}).click();
 assert.equal((await download).suggestedFilename(),'积分发放记录.csv');
 // Two tabs must not invert a code or overwrite a newer budget/rule.
 const q=await p.context().newPage();await q.goto(origin);
 await q.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 const route=origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码');
 await q.goto(route);await q.reload();
 await p.getByRole('button',{name:'兑换码',exact:true}).click();await q.getByRole('button',{name:'兑换码',exact:true}).click();
 const row=page=>page.getByRole('row').filter({hasText:'CAMPUS-TEST'});
 await row(p).getByRole('button',{name:'停用'}).click();
 await row(q).getByRole('button',{name:'停用'}).click();
 await q.getByRole('dialog',{name:'确认兑换码状态'}).getByRole('button',{name:'确认停用'}).click();
 await row(p).getByText('已停用').waitFor();
 await p.getByRole('dialog',{name:'确认兑换码状态'}).getByRole('button',{name:'确认停用'}).click();
 assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditCodes.find(c=>c.code==='CAMPUS-TEST').enabled),false);
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('服务结算'));await q.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('服务结算'));
 await p.getByRole('tab',{name:'结算规则'}).click();await q.getByRole('tab',{name:'结算规则'}).click();
 await p.getByLabel('抽成比例（%）').fill('30');await q.getByLabel('抽成比例（%）').fill('40');
 await q.getByRole('button',{name:'保存规则'}).click();
 await p.getByRole('button',{name:'载入最新规则'}).click();assert.equal(await p.getByLabel('抽成比例（%）').inputValue(),'40');
 assert.equal(await p.getByRole('button',{name:'设置上限'}).count(),0);
 assert.equal(await q.getByRole('button',{name:'设置上限'}).count(),0);
 await q.close();
 // Retrying requires confirmation and never credits successful recipients again.
 await p.evaluate(()=>{
  const s=JSON.parse(localStorage.getItem('digital-avatar-demo-v2')),j=s.creditDistributionJobs[0];
  s.creditDistributionJobs.unshift({...j,id:'retry-browser-test',sequence:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),batchIds:[],recipients:j.recipients.map((r,i)=>({...r,status:i===0?'failed':'success',...(i===0?{error:'测试失败'}:{})}))});
  localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));
 });
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await p.reload();await p.getByRole('button',{name:'发放记录',exact:true}).click();
 await p.getByRole('button',{name:'重试失败'}).click();
 const retry=p.getByRole('dialog',{name:'确认继续发放'});await retry.getByRole('button',{name:'取消'}).click();
 await p.getByRole('button',{name:'重试失败'}).click();await retry.getByRole('button',{name:'确认重试'}).click();
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditDistributionJobs[0].recipients.every(r=>r.status==='success'));
 const retried=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 const retryIds=retried.creditDistributionJobs[0].recipients;
 assert.equal(retried.personal[retryIds[0].id].points,saved.personal[retryIds[0].id].points+12.5);
 assert.equal(retried.personal[retryIds[1].id].points,saved.personal[retryIds[1].id].points);
 assert.deepEqual(errors,[]);console.log('Batch allocation workspace browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
