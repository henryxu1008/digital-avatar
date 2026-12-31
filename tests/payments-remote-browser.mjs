import {startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
process.env.VITE_PAYMENT_SERVICE='true';
const server=await startDemoServer('payments-remote');
const {origin}=server;
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});const p=await browser.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const config={channels:{alipay:true,wechat:true},packages:[{id:'basic',name:'基础充值',fen:1000,points:1000}],custom:{enabled:true,minFen:100,maxFen:100000,pointsPerYuan:100}};
 const pending={id:'pending-order',channel:'wechat',fen:1000,points:1000,name:'基础充值',status:'pending',created:new Date().toISOString()};
 const paid={...pending,id:'paid-order',status:'credited'};let calls=[],saved=false;
 await p.route('**/api/payments',async route=>{
  const b=route.request().postDataJSON();calls.push(b);let result;
  const admin={config,configVersion:'v1',canRecordFinance:true,ready:true,credentialEditing:true,configured:{alipay:true,wechat:true},orders:[{...pending,owner:'visitor:V001'},{...paid,owner:'visitor:V001'}],page:b.page||1,pageSize:20,total:21,audit:[]};
  if(b.op==='state')result={owner:'visitor:V001',ready:true,channels:config.channels,packages:config.packages,custom:config.custom,orders:b.page===2?[{...paid,id:'older'}]:[pending,paid],page:b.page||1,pageSize:20,total:21,balance:1000,ledger:[]};
  else if(b.op==='create'){
   if(!calls.slice(0,-1).some(c=>c.op==='create')){await route.fulfill({status:503,json:{error:'支付服务暂不可用'}});return}
   result={order:{...pending,id:'custom-order',fen:b.customFen,points:b.customFen,name:'自定义充值'}};
  }
  else if(b.op==='ledger')result={owner:'visitor:V001',page:b.page||1,pageSize:20,total:21,ledger:[{orderId:'ledger-'+(b.page||1),amount:1000,channel:'wechat',time:new Date().toISOString()}]};
  else if(b.op==='order')result={order:b.id===pending.id?pending:paid};
  else if(b.op==='check'||b.op==='reconcile')result={order:paid};
  else if(b.op==='resume')result={order:{...pending,checkout:{qr:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII='}}};
  else if(b.op==='refund-request'){paid.refund={status:'requested',reason:b.reason,note:''};result={order:paid}}
  else if(b.op==='admin-state')result={...admin,orders:b.query?[{...paid,owner:'visitor:V001'}]:admin.orders,total:b.query?1:21};
  else if(b.op==='save'){saved=true;Object.assign(config,b.config);result=admin}
  else if(b.op==='review-refund'){paid.refund={...paid.refund,status:'forwarded'};result=admin}
  else if(b.op==='refund-receipt'){paid.refund={...paid.refund,status:'received'};paid.external={reference:b.reference};result=admin}
  else if(b.op==='reverse-refund'){paid.refund={...paid.refund,status:'reversed'};result=admin}
  else if(b.op==='record-refund'){paid.refund={...paid.refund,status:'recorded'};result=admin}
  else if(b.op==='save-merchant')result=admin;
  else throw Error('Unexpected '+b.op);
  await route.fulfill({json:result});
 });
 await p.goto(origin+'/#/visitor');
 await p.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-visitor','V001')},seedStore());
 await p.reload();const btn=n=>p.getByRole('button',{name:n,exact:true});
 await btn('我的账户').click();await p.getByText('ledger-1',{exact:true}).waitFor();await btn('下一页').click();await p.getByText('ledger-2',{exact:true}).waitFor();await btn('充值积分').click();await p.getByText(/已有待支付订单/).waitFor();
 await p.getByText(/充值订单记录/).click();await btn('加载更多订单').click();assert.equal(calls.at(-1).page,2);
 await btn('查看').first().click();await btn('恢复支付').click();await p.getByAltText('微信支付二维码').waitFor();await btn('刷新到账状态').click();await p.getByRole('heading',{name:'已到账'}).waitFor();
 await btn('查看').nth(1).click();await btn('申请退款').click();assert.equal(await btn('提交申请').isDisabled(),true);
 await p.getByLabel('退款原因').fill('重复充值');await btn('提交申请').click();await p.getByText(/退款申请 · 待审核/).waitFor();
 await btn('关闭充值').click();
 await btn('充值积分').click();await p.getByRole('button',{name:/自定义金额/}).click();
 await p.getByLabel('充值金额（元）').fill('12.34');await btn('确认充值').click();
 await btn('重试原订单').waitFor();assert.equal(await btn('确认充值').isDisabled(),true);
 await p.reload();await btn('充值积分').click();await btn('重试原订单').click();
 await p.getByText('订单 custom-order').waitFor();
 const attempts=calls.filter(c=>c.op==='create');assert.equal(attempts.length,2);assert.equal(attempts[0].requestId,attempts[1].requestId);assert.equal(attempts[1].customFen,1234);
 await btn('关闭充值').click();
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('支付与充值'));
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));await p.reload();
 await p.getByRole('heading',{name:'支付与充值'}).waitFor();await btn('充值订单').click();await btn('核对支付').click();await p.getByText(/核对结果：已到账/).waitFor();
 await btn('充值设置').click();
 await p.getByLabel('最低金额（元）').fill('1.25');await p.getByLabel('最低金额（元）').blur();
 await btn('添加套餐').click();await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='保存配置'&&!b.disabled));
 await btn('保存配置').click();await p.getByText('配置已保存。').waitFor();assert.equal(saved,true);
 assert.equal(calls.findLast(c=>c.op==='save').config.custom.minFen,125);
 await btn('充值订单').click();await btn('刷新订单').click();await p.getByPlaceholder('输入订单号或账户').fill('paid-order');await btn('查询').click();await p.getByText('共 1 笔',{exact:true}).waitFor();
 await btn('审核').click();await p.getByLabel('处理说明').fill('转交核对');await btn('转交财务').click();
 await btn('核对退款回单').click();await p.getByLabel('渠道退款回单编号').fill('EXTERNAL-001');
 await p.getByLabel('退款金额（元）').fill('9.99');await p.getByLabel('已核实原渠道全额退款回单').check();
 assert.equal(await btn('保存退款回单').isDisabled(),true);
 await p.getByLabel('退款金额（元）').fill('10.00');await btn('保存退款回单').click();
 await btn('冲正积分').click();assert.equal(await btn('确认积分冲正').isDisabled(),true);
 await p.getByLabel('已核对原账户和待冲正积分').check();await btn('确认积分冲正').click();
 await p.getByText('积分冲正已确认。').waitFor();
 assert.equal(calls.find(c=>c.op==='refund-receipt').fen,1000);assert.equal(calls.find(c=>c.op==='reverse-refund').points,1000);
 assert.ok(attempts.every(c=>c.expectedOwner==='visitor:V001'));
 await btn('登记财务处理').click();await p.getByLabel('财务凭证编号').fill('FIN_123');await p.getByLabel('处理说明').fill('已完成线下核对');
 await p.getByLabel('已核对外部退款结果和钱包账本').check();await btn('保存财务记录').click();await p.getByText('财务处理记录已登记。').waitFor();
 await btn('收款方式').click();await btn('配置收款方式').first().click();await p.getByRole('dialog',{name:'配置支付宝'}).waitFor();await btn('取消').click();
 assert.deepEqual(errors,[]);console.log('Remote payment UI flow passed');
}finally{await browser?.close();await server.close()}
