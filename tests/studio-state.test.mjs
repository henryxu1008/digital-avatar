import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {createStudioTasks,startStudioTask,failStudioTask,studioTasksFor} from '../src/studio-tasks.ts';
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
