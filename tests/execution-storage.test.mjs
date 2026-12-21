import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {createSkillExecutionHandler,dockerArguments} from '../server/skill-execution-service.mjs';
import {parseOutput} from '../server/execution-output.mjs';

const tokens={A001:'a'.repeat(40),T001:'t'.repeat(40),S001:'s'.repeat(40)};
const task={workspace:'临时实例',backend:'Node.js',script:'require("node:fs").writeFileSync("report.txt","中文")'};
function temporary(t){
 const path=mkdtempSync(join(tmpdir(),'execution-'));
 t.after(()=>rmSync(path,{recursive:true,force:true}));
 return path;
}
for(const backend of ['Node.js','Python'])test(backend+' collects files from a trusted wrapper fixture',t=>{
 const wrapper=dockerArguments(backend,'fixture','').at(-1).replace('/tmp',temporary(t));
 const script=backend==='Python'?'open("report.txt","w").write("中文")':task.script;
 const output=execFileSync(backend==='Python'?'python3':process.execPath,[backend==='Python'?'-c':'-e',wrapper],{input:JSON.stringify({script,collect:4096}),encoding:'utf8'});
 assert.deepEqual(parseOutput(output,4096).outputs,[{name:'report.txt',bytes:Buffer.from('中文')}]);
 assert.throws(()=>parseOutput(output,1));
});

function service(t,options){
 const filename=join(temporary(t),'test.sqlite');
 let server,handler;
 async function close(){
  if(!server)return;
  await new Promise(resolve=>server.close(resolve));handler.close();server=null;
 }
 t.after(close);
 return async()=>{
  await close();
  handler=createSkillExecutionHandler({filename,tokens,admins:['A001'],...options});
  server=createServer(handler);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return async(path,id='T001',body,key='first')=>fetch('http://127.0.0.1:'+server.address().port+'/api/learning-execution/'+path,{
   headers:{Authorization:'Bearer '+tokens[id],'X-Execution-Owner':id,'Idempotency-Key':key},
   method:body?'POST':'GET',body:JSON.stringify(body)
  });
 };
}
test('persistent grants are owner-controlled, revoked on recycle and checked on every read',async t=>{
 let time=Date.now(),calls=0;
 const restart=service(t,{now:()=>time,runner(_,done){
  calls++;done({status:'已完成',logs:['private'],outputs:[{name:'report.txt',bytes:Buffer.from('中文')}]});
 }});
 let api=await restart();
 const result=await (await api('tasks','T001',task)).json();
 const path='files/'+result.receipts[0].files[0].id;
 assert.equal((await api('admin/state')).status,403);
 assert.equal(JSON.stringify(await (await api('admin/state','A001')).json()).includes('private'),false);
 const adminRead=()=>api(path,'A001');
 assert.equal((await adminRead()).status,404);
 assert.equal((await api(path+'/request','A001',{reason:'教学检查'})).status,200);
 assert.equal((await adminRead()).status,404);
 const approve=()=>api(path+'/approve','T001',{actor:'A001'});
 assert.equal((await api(path+'/approve','S001',{actor:'A001'})).status,404);
 assert.equal((await approve()).status,200);
 api=await restart();
 assert.equal((await (await api('tasks','T001',task)).json()).submittedTaskId,result.submittedTaskId);
 assert.equal(calls,1);
 assert.equal(await (await adminRead()).text(),'中文');
 assert.equal((await api(path+'/revoke','T001',{actor:'A001'})).status,200);
 assert.equal((await adminRead()).status,404);
 await api(path+'/request','A001',{reason:'复核'});await approve();
 await api(path+'/trash','T001',{});assert.equal((await api(path)).status,404);
 await api(path+'/restore','T001',{});assert.equal((await adminRead()).status,404);
 assert.equal(await (await api(path)).text(),'中文');
 time+=8*86400000;assert.equal((await api(path)).status,404);
 assert.equal((await api(path+'/renew','T001',{days:7})).status,200);
 time+=15*86400000;assert.equal((await api(path+'/renew','T001',{days:7})).status,404);
});
test('policy limits and image allowlist are enforced, failed saves roll back every file',async t=>{
 const api=await service(t,{runner(_,done){done({status:'已完成',outputs:['ok.txt','bad.csv'].map(name=>({name,bytes:Buffer.from('x')}))})}})();
 const state=async()=> (await api('admin/state','A001')).json();
 const {policy,envs}=await state();
 assert.equal((await api('admin/config','A001',{...envs[0],image:'unknown'})).status,400);
 assert.equal((await api('admin/config','A001',{...policy,name:'policy',quota:1,extensions:['txt']})).status,200);
 assert.equal((await (await api('tasks','T001',task)).json()).receipts[0].status,'失败');
 assert.equal((await state()).storage,0);
 assert.equal((await api('tasks','T001',task,'second')).status,429);
});

const docker=process.env.RUN_EXECUTION_DOCKER==='1'||(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_OS==='Linux');
test('Docker → HTTP download → persistent restart',{skip:!docker,timeout:180000},async t=>{
 const image='node:22-alpine';
 if(!process.env.RUN_EXECUTION_DOCKER)execFileSync('docker',['pull',image],{timeout:90000});
 const restart=service(t,{});
 let api=await restart();
 let [receipt]=(await (await api('tasks','T001',task)).json()).receipts;
 while(!receipt.finishedAt){await delay(300);[receipt]=(await (await api('snapshot')).json()).receipts}
 assert.equal(receipt.status,'已完成',JSON.stringify(receipt));
 const path='files/'+receipt.files[0].id;
 assert.equal(await (await api(path)).text(),'中文');
 api=await restart();
 assert.equal(await (await api(path)).text(),'中文');
});
