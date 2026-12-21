import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {emptyPersonal} from '../src/identity.ts';

const origin='http://127.0.0.1:4218';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4218','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 const s=seedStore(),student=s.users.find(u=>u.id==='S001');
 s.users.push({...student,id:'S-EXTRA',name:'学生乙'});
 s.personal['S-EXTRA']=emptyPersonal();
 for(let i=0;i<11;i++){
  const id='S-BULK-'+i;s.users.push({...student,id,name:'测试账号 '+i,studentNumber:'BULK'+i});
  s.personal[id]=emptyPersonal();
 }
 browser=await chromium.launch();const context=await browser.newContext({viewport:{width:1440,height:900}}),p=await context.newPage();
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin);
 await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},s);
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await p.reload();
 if(process.env.CREDIT_SCREENSHOT)await p.screenshot({path:process.env.CREDIT_SCREENSHOT});
 await p.getByRole('button',{name:'指定账户',exact:true}).click();
 await p.getByRole('button',{name:'学生',exact:true}).click();
 await p.getByLabel('搜索账户').fill('测试账号');await p.getByLabel('选择筛选结果').check();
 await p.getByRole('button',{name:'下一页'}).click();assert.equal(await p.locator('.cw-account input:checked').count(),1);
 await p.getByLabel('仅看已选').check();await p.getByRole('button',{name:'清空选择'}).click();
 await p.getByLabel('搜索账户').fill('学生');await p.getByLabel('选择筛选结果').check();
 await p.getByLabel('仅看已选').check();
 await p.getByRole('button',{name:'教师',exact:true}).click();
 await p.getByRole('dialog',{name:'切换账户类型'}).getByRole('button',{name:'取消'}).click();
 await p.getByRole('textbox',{name:/发放备注/}).fill('实训补充');
 await p.getByRole('spinbutton',{name:'每人积分'}).fill('12.5');await p.getByRole('button',{name:'核对并分配'}).click();
 const dialog=p.getByRole('dialog',{name:'确认积分分配'});await dialog.getByRole('button',{name:'取消'}).click();
 await p.getByRole('button',{name:'核对并分配'}).click();await dialog.getByRole('button',{name:'确认分配'}).click();
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 assert.equal(saved.personal['S-EXTRA'].points,12.5);assert.equal(saved.creditAllocationBatches[0].total,25);
 assert.equal(saved.creditAllocationBatches[0].note,'实训补充');
 await p.getByRole('button',{name:'发放记录',exact:true}).click();
 await p.getByLabel('搜索记录').fill('不存在的备注');await p.getByText('暂无符合条件的发放记录。').waitFor();
 await p.getByRole('button',{name:'清除筛选'}).click();
 await p.getByLabel('开始日期').fill('2099-01-01');await p.getByText('暂无符合条件的发放记录。').waitFor();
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
 const row=page=>page.getByRole('row').filter({hasText:'DEMO-STUDY-20'});
 await row(p).getByRole('button',{name:'停用'}).click();
 await row(q).getByRole('button',{name:'停用'}).click();
 await q.getByRole('dialog',{name:'确认兑换码状态'}).getByRole('button',{name:'确认停用'}).click();
 await row(p).getByText('已停用').waitFor();
 await p.getByRole('dialog',{name:'确认兑换码状态'}).getByRole('button',{name:'确认停用'}).click();
 assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditCodes.find(c=>c.code==='DEMO-STUDY-20').enabled),false);
 await p.getByRole('button',{name:'规则与预算'}).click();await q.getByRole('button',{name:'规则与预算'}).click();
 await p.getByLabel('抽成比例（%）').fill('30');await q.getByLabel('抽成比例（%）').fill('40');
 await q.getByRole('button',{name:'保存规则'}).click();
 await p.getByRole('button',{name:'载入最新规则'}).click();assert.equal(await p.getByLabel('抽成比例（%）').inputValue(),'40');
 await p.locator('.cw-advanced > summary').click();await q.locator('.cw-advanced > summary').click();
 await p.getByRole('button',{name:'设置上限'}).first().click();
 await q.getByRole('button',{name:'设置上限'}).first().click();
 await q.getByRole('dialog',{name:'课程发放额度'}).getByLabel('月度上限').fill('200');
 await q.getByRole('button',{name:'保存额度'}).click();
 const budget=p.getByRole('dialog',{name:'课程发放额度'});await budget.getByRole('button',{name:'载入最新额度'}).click();
 assert.equal(await budget.getByLabel('月度上限').inputValue(),'200');await budget.getByRole('button',{name:'取消'}).click();
 await q.close();
 assert.deepEqual(errors,[]);console.log('Batch allocation workspace browser flows passed');
}finally{if(browser)await browser.close();server.kill()}
