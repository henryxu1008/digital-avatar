import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import {createServer} from 'vite';
import {studioPlanInput,studioDigestInput} from '../shared/studio-batch.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {createStudioTasks,startStudioTask,failStudioTask,studioTasksFor,completeAIStudioCards} from '../src/studio-tasks.ts';
import {runningTask,setStudioRun,saveStudioItem,finishBatch} from '../src/studio-batch-state.ts';

function setup(){
 let s=legacySeedStore();
 const user=activeUser(s,'S001'),course=s.courses.find(c=>c.id===1),source=course.materials[0];
 s=createStudioTasks(s,user,{courseId:course.id,materials:[source],kinds:['记忆闪卡'],cardCount:1,
  mode:'课前预习',goal:'',difficulty:'基础',batchId:'studio-receipt-test'});
 const {id}=studioTasksFor(s,user)[0];
 s=startStudioTask(s,user,id);
 const task=runningTask(s,user,id,1);
 assert.equal(task.batchVersion,1);
 const run={backend:'gateway',modelId:9,model:'fixture',revision:1,inputRate:'0.0001',outputRate:'0.0001',
  digest:'1'.repeat(64),createdAt:Date.now(),events:[]};
 s=setStudioRun(s,user,task,run);
 const item={heading:'问题',text:'答案',source,label:'第一节',evidence:'示例依据'};
 const receipt={inputTokens:1,outputTokens:0,model:run.model,points:0.0001,inputRate:run.inputRate,outputRate:run.outputRate};
 return {s,user,id,step:id+'-step-1',task:runningTask(s,user,id,1),item,receipt,run};
}

test('one minimum-priced item yields one usage row, one artifact and only the local wallet owes a debit',()=>{
 for(const remote of [true,false]){
  const {s,user,id,step,task,item,receipt,run}=setup();
  const before=s.personal[user.id];
  assert.throws(()=>finishBatch(s,user,task,[]),/数量/);
  const saved=saveStudioItem(s,user,task,step,item,receipt,run,remote);
  const current=runningTask(saved,user,id,1);
  assert.throws(()=>saveStudioItem(saved,user,current,step,item,receipt,run,remote),/进度/);
  const after=finishBatch(saved,user,current,[]);
  const account=after.personal[user.id];
  assert.equal(account.points,remote?before.points:99.9999);
  assert.equal(account.ledger.length,before.ledger.length+(remote?0:1));
  assert.equal(after.tokenUsage.filter(t=>t.id==='studio:'+user.id+':'+step).length,1);
  assert.equal(account.learningArtifacts.filter(a=>a.taskId===id).length,1);
  assert.throws(()=>finishBatch(after,user,current,[]));
 }
});

test('saving a failed server view does not authorize a resume until a user retries the failed record',()=>{
 const {s,user,id,task,run}=setup();
 const observed=setStudioRun(s,user,task,{...run,backend:'queue',queued:true,failedAttempt:3});
 assert.equal(runningTask(observed,user,id,1).run.resumeRequested,undefined);
 assert.equal(startStudioTask(observed,user,id),observed);
 const retried=startStudioTask(failStudioTask(observed,user,id,'生成中断'),user,id);
 const retry=runningTask(retried,user,id,2);
 assert.equal(retry.run.resumeRequested,true);
 assert.equal(retry.run.failedAttempt,3);
});

test('late or inconsistent receipts cannot move a new attempt, changed source, rate or owner forward',()=>{
 const {s,user,id,step,task,item,receipt,run}=setup();
 const newer=startStudioTask(failStudioTask(s,user,id,'断开'),user,id);
 assert.equal(runningTask(newer,user,id,2).attempts,2);
 assert.throws(()=>saveStudioItem(newer,user,task,step,item,receipt,run,false));
 assert.throws(()=>saveStudioItem(s,activeUser(s,'S002'),task,step,item,receipt,run,false));
 assert.throws(()=>saveStudioItem(s,user,task,step,item,receipt,{...run,revision:2},false));
 assert.throws(()=>saveStudioItem(s,user,task,step,item,{...receipt,points:0},run,true));
 assert.throws(()=>saveStudioItem(s,user,task,step,item,{...receipt,inputRate:'0.0002'},{...run,inputRate:'0.0002'},false));
 assert.throws(()=>saveStudioItem(s,user,task,id+'-step-2',item,receipt,run,false));
 s.courses.find(c=>c.id===1).materialAssets[item.source].id='replacement';
 assert.throws(()=>saveStudioItem(s,user,task,step,item,receipt,run,false));
 assert.equal(s.personal[user.id].points,100);
});

test('one-shot Studio cards never re-debit a server wallet, even if its balance arrived before the response',()=>{
 for(const [remote,balance] of [[false,100],[true,100],[true,0]]){
  let s=legacySeedStore();
  const user=activeUser(s,'S001'),course=s.courses.find(c=>c.id===1),source=course.materials[0],model=s.models[0];
  model.pointRates={inputRate:'1',outputRate:'2'};
  s=createStudioTasks(s,user,{courseId:course.id,materials:[source],kinds:['思维导图'],
   mode:'课前预习',goal:'',difficulty:'基础',batchId:'single-receipt-test'});
  const {id}=studioTasksFor(s,user)[0];
  s=startStudioTask(s,user,id);
  const before=s.personal[user.id];
  if(balance===0){before.points=0;before.ledger=[]}
  const output={kind:'思维导图',cards:Array.from({length:4},(_,n)=>({heading:'概念 '+n,text:'说明',source,label:'第一节',evidence:'示例依据'}))};
  const result={inputTokens:100,outputTokens:50,model:model.name,text:''};
  const complete=state=>completeAIStudioCards(state,user,id,output,model.id,result,remote);
  const saved=complete(s),account=saved.personal[user.id];
  assert.equal(studioTasksFor(saved,user)[0].status,'已完成');
  assert.equal(account.learningArtifacts.filter(a=>a.taskId===id).length,1);
  assert.equal(account.points,remote?balance:99.8);
  if(remote)assert.equal(account.ledger,before.ledger);
  else assert.equal(account.ledger[0].amount,-0.2);
  assert.deepEqual(saved.tokenUsage.filter(row=>row.id==='studio-cards-'+id).map(row=>row.points),[0.2]);
  assert.equal(complete(saved),saved);
 }
});

test('Studio waits for durable checkpoints and rechecks authorization before a paid step',async t=>{
 const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});
 const original=globalThis.fetch;
 t.after(async()=>{globalThis.fetch=original;delete globalThis.location;await vite.close()});
 const {runStudioBatch}=await vite.ssrLoadModule('/src/studio-batch-client.ts');
 globalThis.location={href:'http://127.0.0.1/'};
 const hash=data=>createHash('sha256').update(data).digest('hex');
 for(const mode of ['abort','revoked','save','recover']){
  const {s,user,task,id,step,run,receipt,item}=setup();
  const source={id:'D1',material:item.source,section:item.label,text:'示例依据来自已授权课程的第一节原文。'};
  const files=[{name:item.source,assetId:task.versions[item.source],sections:[{label:source.section,text:source.text}]}];
  s.models.push({id:run.modelId,name:run.model,enabled:true,provider:'fixture',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},
   pointRates:{inputRate:run.inputRate,outputRate:run.outputRate}});
  run.digest=hash(studioPlanInput({id,courseId:task.courseId,modelId:run.modelId,revision:run.revision,
   kind:task.kind,count:1,goal:task.goal,avoidQuestion:'',sources:[source]}));
  let stored=s,saving=false,calls=0,checked=0,paid,lookups=0;
  const current=()=>({store:stored,task:runningTask(stored,user,id,1)});
  globalThis.fetch=async(_,init)=>{
   const body=JSON.parse(init.body),pending=current().task.run.pending;
   assert.equal(saving,false);
   assert.equal(checked,1);
   assert.equal(body.id,step);
   assert.equal(pending.id,body.id);
   if(body.action==='course-ai-studio-receipt'){
    lookups++;
    assert.equal(body.digest,paid.digest);
    return Response.json({state:'complete',result:paid});
   }
   calls++;
   assert.equal(pending.digest,hash(studioDigestInput(body)));
   paid={...receipt,digest:pending.digest,text:JSON.stringify({cards:[{...item,source:source.id}]})};
   return Response.json(paid);
  };
  const generate=()=>runStudioBatch({user,signal:new AbortController().signal,current,
   async commit(next){
    assert.equal(saving,false);
    saving=true;
    await setImmediate();
    saving=false;
    if(mode==='abort'&&next.personal[user.id].studioTasks[0].run.pending)throw Error('storage aborted');
    if(mode==='recover'&&!lookups&&next.tokenUsage?.length)throw Error('settlement write aborted');
    stored=next;
   },
   async beforeSend(){
    await setImmediate();
    checked++;
    if(mode==='revoked')stored.courses.find(c=>c.id===task.courseId).materialAssets[item.source].id='replaced';
    current();
   }
  },files);
  if(mode==='recover'){
   await assert.rejects(generate(),/settlement write aborted/);
   assert.equal(current().task.run.pending.id,step);
   assert.equal(current().task.run.pending.digest,paid.digest);
  }
  if(mode==='save'||mode==='recover'){
   await generate();
   assert.equal(saving,false);
   assert.equal(stored.personal[user.id].studioTasks[0].status,'已完成');
   assert.equal(stored.personal[user.id].learningArtifacts.filter(a=>a.taskId===id).length,1);
   assert.equal(stored.tokenUsage.filter(row=>row.id==='studio:'+user.id+':'+step).length,1);
  }else await assert.rejects(generate(),mode==='abort'?/storage aborted/:/资料已变化/);
  assert.equal(calls,mode==='save'||mode==='recover'?1:0);
  assert.equal(lookups,mode==='recover'?1:0);
  assert.equal(checked,mode==='abort'?0:1);
 }
});
