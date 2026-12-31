import assert from 'node:assert/strict';
import test from 'node:test';
import {schoolExecution} from './school-execution-fixture.mjs';
import {withSchoolDevices} from './school-resource-device.mjs';

const button=(p,name)=>p.getByRole('button',{name,exact:true});
test('existing knowledge, skill and MCP management pages recover authenticated catalog writes',{timeout:240000},async t=>{
 const permissions=['knowledge:manage','skills:manage','mcp:manage','sandbox:manage'];
 const execution=await schoolExecution(t);
 await withSchoolDevices(t,{execution,permissions,failures:['skill','mcp']},async({open,api,errors,posts,drops})=>{
  const p=await open('知识库治理','A001','/library-graphs?scope=official');
  await button(p,'新建知识库').click();
  await p.getByLabel('知识库名称',{exact:true}).fill('学校统一知识');
  await button(p,'保存').click();
  await button(p,'查看资料').click();
  await button(p,'添加资料').click();
  await p.getByLabel('资料标题',{exact:true}).fill('原页新增资料');
  await p.getByLabel('正文',{exact:true}).fill('教学基础资源');
  await button(p.getByRole('dialog'),'添加资料').click();
  await p.getByText('原页新增资料',{exact:true}).first().waitFor();
  await button(p,'重建索引').click();
  await p.getByText('索引已重建',{exact:true}).waitFor();
  const learner=await open('知识库','S001','/library-graphs?scope=official');
  await button(learner,'官方知识库').click();
  await learner.getByText('学校统一知识',{exact:true}).first().waitFor();
  const books=(await api.request('S001','/library-graphs?scope=official')).data;
  assert.equal(books.items[0].entryCount,1);
  const admin=await open('技能管理','A001','/school-tools?section=skill');
  await button(admin,'创建第一个技能').click();
  await button(admin,'手动填写').click();
  await admin.getByLabel('技能名称',{exact:true}).fill('学校统一技能');
  await button(admin,'保存草稿').click();
  await admin.getByText('草稿已保存',{exact:true}).waitFor();
  const next=await open('技能管理','A001','/school-tools?section=skill');
  await next.getByText('学校统一技能',{exact:true}).first().waitFor();
  const server=await open('MCP工具管理','A001','/school-tools?section=mcp');
  await button(server,'接入第一个服务').click();
  await server.getByLabel('服务名称',{exact:true}).fill('学校工具');
  await server.getByLabel('Streamable HTTP 地址',{exact:true}).fill('https://tools.example.org/mcp');
  await button(server,'保存服务').click();
  await server.getByText('学校工具',{exact:true}).first().waitFor();
  // Real IndexedDB journal, real browser transport. Simulate a dropped first
  // response and recover the same client operation after object key reordering.
  const attempts=[];
  await server.route('**/api/teaching/v1/school-tools/call',async r=>{
   const key=r.request().headers()['idempotency-key'];attempts.push(key);
   if(attempts.length===1)return r.abort();
   return r.fulfill({json:{requestId:key,state:'succeeded',providerReceipt:'offline-edge-receipt',charged:false,output:'fixture'}});
  });
  const call=(reverse)=>server.evaluate(async reverse=>{
   const {invokeSchoolTool}=await import('/src/school-tools.ts');
   const s={school:{school:'https://school.test',userId:'A001',role:'管理端'},mcpServices:[{id:'school-example',enabled:true,revision:1,tools:[{name:'fixture'}]}]};
   return invokeSchoolTool(s,{serviceId:'school-example',toolName:'fixture'},reverse?{b:2,a:1}:{a:1,b:2});
  },reverse);
  await assert.rejects(call(false));await call(true);assert.equal(attempts.length,2);assert.equal(attempts[0],attempts[1]);assert.ok(attempts[0]);
  const sandbox=await open('沙盒与产物','A001','/me?workspace=upstream');
  assert.equal(await sandbox.getByLabel('管理执行令牌').count(),0);
  await button(sandbox,'执行环境').click();
  await button(sandbox,'配置').first().click();
  await sandbox.getByLabel('执行超时（秒）').fill('35');
  const saved=sandbox.waitForResponse(r=>r.url().includes('/school-sandbox/admin/config')&&r.request().method()==='POST');
  await button(sandbox,'保存配置').click();
  assert.equal((await saved).status(),200);
  // Two simultaneous school jobs: the user's actual cancel button works, the other job stays active.
  const script='# wait for school cancel',path=id=>'/school-sandbox/tasks/'+id+'/cancel';
  const peer=await api.request('S002','/school-sandbox/tasks',{body:{backend:'Python',workspace:'临时实例',script}});
  assert.equal(peer.status,200);const peerId=peer.data.submittedTaskId;
  const workspace=await open('沙盒工作区','S001','/school-sandbox/snapshot');
  await workspace.getByLabel('脚本编辑器').fill(script);
  const submission=workspace.waitForResponse(r=>r.url().endsWith('/school-sandbox/tasks')&&r.request().method()==='POST');
  await button(workspace,'运行').click();
  const taskId=(await (await submission).json()).submittedTaskId;assert.ok(taskId&&taskId!==peerId);
  const cancelResult=workspace.waitForResponse(r=>r.url().endsWith(path(taskId))&&r.request().method()==='POST');
  const [,denied]=await Promise.all([button(workspace,'取消执行').click(),api.request('S002',path(taskId),{body:{}})]);
  assert.equal(denied.status,404);
  const cancelled=await cancelResult;assert.equal(cancelled.status(),200);
  assert.deepEqual(cancelled.request().postDataJSON(),{});assert.match(cancelled.request().headers()['content-type'],/application\/json/);
  await workspace.getByText('本次执行已取消，记录已保留。',{exact:true}).waitFor();
  const states=async sub=>(await api.request(sub,'/school-sandbox/snapshot')).data.receipts;
  assert.equal((await states('S001')).find(t=>t.id===taskId)?.status,'已取消');
  assert.equal((await states('S002')).find(t=>t.id===peerId)?.status,'执行中');
  assert.equal((await api.request('A001',path(peerId),{overrides:{permissions:['sandbox:manage']},body:{}})).status,200);
  assert.equal((await states('S002')).find(t=>t.id===peerId)?.status,'已取消');
  assert.equal(drops.size,0);
  assert.equal(posts.length,4);
  assert.equal(new Set(posts.map(r=>r[1])).size,2);
  assert.deepEqual(errors,[]);
 });
});
