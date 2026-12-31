import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {createSkillExecutionHandler,dockerArguments} from '../server/skill-execution-service.mjs';
import {parseOutput} from '../server/execution-output.mjs';

const tokens={A001:'a'.repeat(40),T001:'t'.repeat(40),S001:'s'.repeat(40)};
const task={workspace:'临时实例',backend:'Node.js',script:'require("node:fs").writeFile("report.txt","中文",err=>{if(err)throw err})'};
function temporary(t,close){
 // Exercise quoted, non-ASCII and replacement-string characters, including on POSIX hosts.
 const path=mkdtempSync(join(tmpdir(),"execution 产物 '$&-"));
 // node:test runs after hooks in registration order. Use a single owner for both resources.
 t.after(async()=>{
  await close?.();
  rmSync(path,{recursive:true,force:true});
 });
 return path;
}
function runFixture(t,backend,script){
 const python=backend==='Python';
 const args=dockerArguments(backend,'fixture-'+randomUUID(),'');
 const options={input:JSON.stringify({script,collect:4096}),encoding:'utf8',windowsHide:true,timeout:90000};
 if(python&&process.platform==='win32'){
  // Windows Python lacks O_NOFOLLOW and O_NONBLOCK. Exercise the original Linux
  // collector with the production isolation flags, allowing only the test to pull a missing image.
  return execFileSync('docker',args.map(arg=>arg==='--pull=never'?'--pull=missing':arg),options);
 }
 // Pass the host path as cwd, never interpolate it into Python or JavaScript source.
 const wrapper=args.at(-1).replace('/tmp','.');
 const cwd=temporary(t);
 return execFileSync(python?'python3':process.execPath,python?['-X','utf8','-c',wrapper]:['-e',wrapper],{...options,cwd});
}
for(const backend of ['Node.js','Python'])test(backend+' collects files from a trusted wrapper fixture',t=>{
 const script=backend==='Python'?'open("report.txt","w").write("中文")':task.script;
 const output=runFixture(t,backend,script);
 assert.deepEqual(parseOutput(output,4096).outputs,[{name:'report.txt',bytes:Buffer.from('中文')}]);
 assert.throws(()=>parseOutput(output,1));
});

test('execution cleanup waits for asynchronous shutdown before removing the workspace',async t=>{
 let directory,closed=false;
 await t.test('use a temporary workspace',child=>{
  directory=temporary(child,async()=>{
   await delay(0);
   assert.ok(existsSync(directory));
   closed=true;
  });
 });
 assert.ok(closed);
 assert.ok(!existsSync(directory));
});

function service(t,options){
 const filename=join(temporary(t,close),'test.sqlite');
 let server,handler;
 async function close(){
  if(!server)return;
  await new Promise(resolve=>server.close(resolve));handler.close();server=null;
 }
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
test('workspace snapshots survive reconnect, require the same owner, and stop at expiry or trash',async t=>{
 let time=Date.now();
 const calls=[];
 const restart=service(t,{now:()=>time,runner(input,done){
  calls.push(input);
  done({status:'已完成',logs:[],outputs:[{name:'result.txt',bytes:Buffer.from('第一版')}]});
 }});
 let api=await restart();
 const submit=(request,key,id='T001')=>api('tasks',id,request,key);
 const first=await (await submit(task,'create')).json(),source=first.receipts[0].files[0];
 assert.ok(first.capabilities.workspaceInputs);
 const next={...task,workspace:'持久工作区',sourceFileId:source.id,sourceDigest:source.sha256};
 api=await restart();
 assert.equal((await submit(next,'peer','S001')).status,404);
 assert.equal((await submit({...next,sourceDigest:'0'.repeat(64)},'stale')).status,409);
 assert.equal((await submit({...task,sourceFileId:source.id},'invalid')).status,400);
 const saved=await (await submit(next,'continue')).json();
 assert.equal(saved.receipts[0].workspace,'持久工作区');
 assert.equal(saved.receipts[0].sourceFileId,source.id);
 assert.equal(saved.receipts[0].sourceDigest,source.sha256);
 assert.equal(Buffer.from(calls[1].input,'base64').toString(),'第一版');
 assert.equal((await (await submit(next,'continue')).json()).submittedTaskId,saved.submittedTaskId);
 await api('files/'+source.id+'/trash','T001',{});
 assert.equal((await submit(next,'trash')).status,404);
 await api('files/'+source.id+'/restore','T001',{});
 time+=8*86400000;
 assert.equal((await submit(next,'expired')).status,404);
 assert.equal(calls.length,2);
});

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
 // CI provisions both images before starting the suite. Local opt-in runs must
 // have them available as well; do not let the restricted runtime fetch images.
 for(const image of ['node:22-alpine','python:3.12-alpine']){
  assert.doesNotThrow(()=>execFileSync('docker',['image','inspect',image],{timeout:15000,stdio:'ignore'}),
   `Missing sandbox fixture image ${image}; provision it before running Docker tests.`);
 }
 const restart=service(t,{});
 let api=await restart();
 let [receipt]=(await (await api('tasks','T001',task)).json()).receipts;
 while(!receipt.finishedAt){await delay(300);[receipt]=(await (await api('snapshot')).json()).receipts}
 assert.equal(receipt.status,'已完成',JSON.stringify(receipt));
 const path='files/'+receipt.files[0].id;
 assert.equal(await (await api(path)).text(),'中文');
 api=await restart();
 assert.equal(await (await api(path)).text(),'中文');
 const source=receipt.files[0];
 for(const backend of ['Node.js','Python']){
  const script=backend==='Python'?"open('next.txt','wb').write(open('inputs/source','rb').read())":
   "require('node:fs').copyFileSync('inputs/source','next.txt')";
  const next=await (await api('tasks','T001',{workspace:'持久工作区',backend,script,sourceFileId:source.id,
   sourceDigest:source.sha256},'continue-'+backend.replace('.',''))).json();
  let restored=next.receipts[0];
  while(!restored.finishedAt){
   await delay(250);
   restored=(await (await api('snapshot')).json()).receipts.find(item=>item.id===next.submittedTaskId);
  }
  assert.equal(restored.status,'已完成',JSON.stringify(restored));
  assert.deepEqual(restored.files.map(f=>f.name),['next.txt']);
  assert.equal(await (await api('files/'+restored.files[0].id)).text(),'中文');
 }
});

for(const backend of ['Node.js','JavaScript'])test(backend+' waits for nested async writes and resolves workspace modules',t=>{
 const script=`
  const fs=require('node:fs');
  fs.writeFileSync('report.json',JSON.stringify({value:'complete'}));
  const {value}=require('./report.json');
  fs.writeFile('report.txt',value,err=>{
   if(err)throw err;
   fs.appendFile('report.txt','!',err=>{if(err)throw err});
  });
 `;
 const output=runFixture(t,backend,script);
 const {outputs}=parseOutput(output,4096);
 assert.equal(outputs.length,2);
 assert.equal(outputs.find(f=>f.name==='report.txt').bytes.toString(),'complete!');
});

test('retained owner files survive receipt and file page boundaries',async t=>{
 const {availableExecutionFiles,loadVerifiedExecutionFile,loadExecutionSnapshot,loadFilePage}=await import('../src/execution-service.ts');
 let time=Date.now(),number=0;
 const api=await service(t,{now:()=>time,runner(_,done){
  number++;
  const outputs=Array.from({length:number<=32?16:0},(_,i)=>({name:number+'-'+i+'.txt',bytes:Buffer.from('retained')}));
  done({status:'已完成',outputs});
 }})();
 const first=(await (await api('tasks','T001',task)).json()).receipts[0];
 for(let i=1;i<100;i++)assert.equal((await api('tasks','T001',task,'t'+i)).status,200);
 time+=86400000;
 assert.equal((await api('tasks','T001',task,'next')).status,200);
 const transport=url=>api(url.replace('/api/learning-execution/',''));
 const snapshot=await loadExecutionSnapshot('T001',transport);
 assert.equal(snapshot.receipts.length,100);
 assert.ok(!snapshot.receipts.some(t=>t.id===first.id));
 assert.equal(availableExecutionFiles(snapshot).length,500);
 const next=await loadFilePage('T001',{before:snapshot.nextFileCursor},transport);
 assert.equal(next.ownedFiles.length,12);
 for(const file of [first.files[0],first.files[15]]){
  const result=await loadVerifiedExecutionFile('T001',file.id,transport);
  assert.equal(new TextDecoder().decode(result.bytes),'retained');
  assert.equal((await (await api('files?id='+file.id,'S001')).json()).ownedFiles.length,0);
 }
 await api('files/'+first.files[0].id+'/trash','T001',{});
 await assert.rejects(loadVerifiedExecutionFile('T001',first.files[0].id,transport),/失去授权/);
 time+=7*86400000;
 assert.equal(availableExecutionFiles(await loadExecutionSnapshot('T001',transport)).length,0);
});
