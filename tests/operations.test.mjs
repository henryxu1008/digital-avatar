import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture} from './operations-fixture.mjs';
import {seedStore} from '../src/identity.ts';
import {requestTrend,saveTicket} from '../src/operations-data.ts';
import {preview} from '../src/operations-backup.ts';

test('operations requires signed, matching admin permission and reports actual requests without payloads',async()=>{
 const {origin,session,stop}=await fixture();
 try{
  const read=(token,owner='A001',extra={})=>fetch(origin+'/api/operations',{headers:{'X-Ops-Owner':owner,Authorization:'Bearer '+token,...extra}});
  assert.equal((await read('')).status,401);
  assert.equal((await read(session([]))).status,403);
  assert.equal((await read(session(['ops:read'],'教师端'))).status,403);
  assert.equal((await read(session(),'A002')).status,403);
  assert.equal((await read(session(),'A001',{Origin:'https://example.invalid'})).status,403);
  const request=await fetch(origin+'/api/learning-execution/tasks?private=fixture-hidden',{method:'POST',body:'fixture-hidden'});
  assert.equal(request.status,503);
  const result=await read(session());assert.equal(result.status,200);
  const d=await result.json();
  assert.equal(d.events.length,1);assert.equal(d.events[0].id,request.headers.get('x-request-id'));
  assert.equal(d.events[0].code,503);assert.equal(d.rows.find(r=>r.name==='技能执行服务').failures,1);
  assert.ok(d.samples.length);assert.equal(d.buckets[0].errors,1);
  assert.equal(JSON.stringify(d).includes('fixture-hidden'),false);
  assert.equal(requestTrend(d,1).at(-1).api,1);
  assert.equal(requestTrend(d,1)[0].api,null);
  for(const key of ['redis','gateway'])assert.equal((await read(session(),'A001',{'X-Ops-Check':key})).status,503);
 }finally{await stop()}
});
test('operations tickets enforce grants, transitions and stale update rejection',()=>{
 const s=seedStore(),admin=s.users.find(u=>u.id==='A001'),student=s.users.find(u=>u.id==='S001');
 const add=(actor,handler)=>saveTicket(s,actor,null,'连接中断','核查','紧急',handler,'trace','待受理');
 assert.equal(add(student,admin.id),s);assert.equal(add(admin,student.id),s);
 const next=add(admin,admin.id),ticket=next.supportTickets[0];
 assert.equal(ticket.trace,'trace');
 const change=(store,status)=>saveTicket(store,admin,ticket,ticket.subject,'意见','普通',admin.id,'',status);
 assert.equal(change(next,'已关闭'),next);
 const handled=change(next,'处理中');
 assert.equal(handled.supportTickets[0].status,'处理中');
 assert.equal(change(handled,'处理中'),handled);
});
test('restore rejects a mismatched owner, damaged payload and limited users',async()=>{
 const s=seedStore(),a=s.users.find(u=>u.id==='A001'),u=s.users.find(u=>u.id==='S001');
 await assert.rejects(preview(s,a,{owner:'other'}),/校验/);
 await assert.rejects(preview(s,a,{owner:a.id,payload:'{}',digest:'invalid'}),/校验/);
 await assert.rejects(preview(s,u,{}),/管理员/);
});

test('only operator-configured health checks are retried, no business calls or fabricated recovery',async()=>{
 const {createServer}=await import('node:http');
 let count=0;
 const service=createServer((req,res)=>{
  count++;
  assert.equal(req.url,'/health');
  assert.equal(req.headers.authorization,undefined);
  res.end(JSON.stringify({status:count===1?'degraded':'ok'}));
 });
 await new Promise(r=>service.listen(0,'127.0.0.1',r));
 const {origin,session,stop}=await fixture({OPS_GATEWAY_ORIGIN:'http://127.0.0.1:'+service.address().port});
 try{
  const get=extra=>fetch(origin+'/api/operations',{headers:{authorization:'Bearer '+session(),'X-Ops-Owner':'A001',...extra}});
  const check=()=>get({'x-ops-check':'gateway'});
  assert.equal((await check()).status,503);assert.equal((await check()).status,200);
  const d=await (await get()).json();
  assert.deepEqual(d.events.map(x=>[x.probe,x.code]),[['gateway',200],['gateway',503]]);
  assert.equal(d.buckets.length,0);assert.equal(count,2);
 }finally{await stop();await new Promise(r=>service.close(r))}
});
