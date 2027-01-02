import test from 'node:test';
import assert from 'node:assert/strict';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';
import {freeConversationFixture} from './student-free-conversation-fixture.mjs';

// The click goes through the original UI and a real HTTP/PostgreSQL command.
// Drop the tab between database acceptance and delivery of its response.
// The new tab lifetime must use GET, not POST, to attach the original turn.
test('first private turn and group refresh use the original authorized receipts without another generation',{timeout:240000},async t=>{
 const f=await freeConversationFixture(t),{openPage}=await freeBrowser(t,f);
 const page=await openPage('S001','学生端/学习首页');
 const writes=[],reads=[];
 page.on('request',r=>{
  const u=new URL(r.url());
  if(u.pathname.includes('/conversations/receipts/')&&r.method()==='GET')reads.push(u.pathname.split('/').at(-1));
  if(u.pathname.endsWith('/messages')&&r.method()==='POST')writes.push(r.headers()['idempotency-key']);
 });
 async function holdFirst(){
  const accepted=Promise.withResolvers(),gate=Promise.withResolvers();let seen=false;
  const block=async route=>{
   if(seen)return route.fallback();seen=true;
   const r=route.request(),path=new URL(r.url()).pathname.replace('/api/teaching/v1','');
   try{
    const {status,data}=await f.api.request('S001',path,{body:r.postDataJSON(),key:r.headers()['idempotency-key']});
    assert.equal(status,200,JSON.stringify(data));accepted.resolve(data);await gate.promise;
    await route.abort().catch(()=>{});
   }catch(e){accepted.reject(e);await route.abort().catch(()=>{})}
  };
  await page.route('**/conversations/*/messages',block);
  return {accepted:accepted.promise,release:async()=>{gate.resolve();await page.unroute('**/conversations/*/messages',block)}};
 }
 const readTab=()=>page.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.startsWith('digital-avatar:receipt-v1:')));
 const held=await holdFirst(),q='刷新确认原始私聊回执';
 await page.getByLabel('会话消息',{exact:true}).fill(q);await page.getByLabel('会话消息',{exact:true}).press('Enter');
 const original=await held.accepted;
 const originalPointers=await readTab();
 assert.ok(originalPointers.some(([,v])=>JSON.parse(v).id===original.requestId));assert.ok(!JSON.stringify(originalPointers).includes(q));
 await page.reload({waitUntil:'domcontentloaded'});await held.release();
 await page.getByText('第一段第二段已完成',{exact:true}).first().waitFor({timeout:35000});
 assert.deepEqual(writes,[original.requestId]);assert.ok(reads.includes(original.requestId));
 assert.equal((await f.api.request('S002','/conversations/receipts/'+original.requestId)).status,404);
 const group=await f.ok('/conversations',{title:'刷新确认讨论小组',courseId:f.api.courseId,participants:['S002']});
 await page.evaluate(()=>dispatchEvent(new Event('online')));
 const openGroup=()=>page.locator('.chat-session-row').filter({hasText:'刷新确认讨论小组'}).locator('.chat-session-open').click();
 await openGroup();
 const text='群消息仅提交一次',groupInput=page.getByLabel('群聊消息，输入 @ 可提及成员和智能体');
 const waiting=await holdFirst();await groupInput.fill(text);await groupInput.press('Enter');
 const plain=await waiting.accepted;assert.equal(plain.conversationId,group.conversationId);assert.equal(plain.taskId,undefined);
 const groupPointers=await readTab();assert.ok(groupPointers.some(([,v])=>JSON.parse(v).id===plain.requestId));
 await page.reload({waitUntil:'domcontentloaded'});await waiting.release();await openGroup();
 await page.getByRole('log',{name:'群聊记录'}).getByText(text,{exact:true}).waitFor();
 await page.waitForFunction(key=>!Object.entries(sessionStorage).some(([k,v])=>k.startsWith('digital-avatar:receipt-v1:')&&JSON.parse(v).id===key),plain.requestId);
 assert.ok(reads.includes(plain.requestId));assert.deepEqual(writes,[original.requestId,plain.requestId]);
 assert.equal((await f.ok('/conversations/'+group.conversationId)).messages.filter(m=>m.text===text).length,1);
 assert.equal((await f.api.pool.query('SELECT count(*)::int n FROM teaching.conversation_tasks')).rows[0].n,1);
 assert.equal((await f.api.request('S002','/conversations/receipts/'+plain.requestId)).status,404);
 // A stale tab hint survives a group being dissolved; it may no longer
 // present the record even to its original sender.
 await f.ok('/conversations/'+group.conversationId+'/participants',{expectedRevision:plain.revision,participants:[],exit:'close'});
 assert.equal((await f.api.request('S001','/conversations/receipts/'+plain.requestId)).status,404);
 await page.evaluate(rows=>{for(const [k,v] of rows)sessionStorage.setItem(k,v);dispatchEvent(new Event('online'))},groupPointers);
 await page.getByRole('log',{name:'群聊记录'}).getByText(text,{exact:true}).waitFor({state:'hidden'});
 assert.deepEqual(writes,[original.requestId,plain.requestId]);
});
