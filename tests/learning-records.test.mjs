import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,initialStore,emptyPersonal} from '../src/identity.ts';
import {assemble,changes,coldChanged,mergeOrder,project} from '../src/learning-records.ts';

const kinds=items=>items.map(({key})=>key.slice(0,key.indexOf(':'))).sort();
function apply(records,items){
 const keys=new Set();
 for(const {key,value} of items){
  assert.ok(!keys.has(key),'duplicate mutation '+key);
  keys.add(key);
  if(value===undefined)records.delete(key);else records.set(key,structuredClone(value));
 }
 return records;
}
const split=s=>apply(new Map(),changes(null,s));
const withStudent=(s,patch)=>({...s,personal:{...s.personal,S001:{...s.personal.S001,...patch}}});

test('cold projection and hot records round-trip old accounts, absent lists, empty lists and demo artifacts',()=>{
 for(const s of [seedStore(),initialStore()]){
  const before=structuredClone(s),cold=project(s),records=split(s);
  assert.ok(!Object.hasOwn(cold,'tokenUsage'));
  for(const p of Object.values(cold.personal)){
   for(const k of ['points','ledger','studioTasks','learningArtifacts'])assert.ok(!Object.hasOwn(p,k));
  }
  assert.deepEqual(assemble(cold,records),s);
  assert.deepEqual(s,before);
  const empty={...withStudent(s,{studioTasks:[],learningArtifacts:[]}),tokenUsage:[]};
  assert.equal(coldChanged(s,empty),false);
  apply(records,changes(s,empty));
  assert.deepEqual(assemble(cold,records),empty);
  apply(records,changes(empty,s));
  assert.deepEqual(assemble(cold,records),s);
  assert.deepEqual(changes(s,s),[]);
 }
});

test('account creation, replacement and removal keep user IDs separate and delete all private rows',()=>{
 const start=seedStore(),records=split(start);
 const entries=['__proto__','constructor','u:1','u','a/":1'].map((uid,i)=>[uid,{...emptyPersonal(i),
  studioTasks:[{id:'a:b',status:'失败'}],learningArtifacts:[{id:'a:b',content:uid,studyProgress:{answers:{},mastered:[i]}}]}]);
 const more={...start,personal:{...start.personal,...Object.fromEntries(entries)}};
 assert.equal(coldChanged(start,more),true);
 apply(records,changes(start,more));
 assert.deepEqual(assemble(project(more),records),more);
 const renamed=withStudent(more,{notes:['saved elsewhere']});
 // Legacy text notes now travel with account records, too.
 assert.equal(coldChanged(more,renamed),false);
 assert.deepEqual(changes(more,renamed),[]);
 const edited={...renamed,users:renamed.users.slice(1)};
 assert.equal(coldChanged(renamed,edited),true);
 assert.equal(coldChanged(renamed,{...renamed}),false);
 apply(records,changes(more,start));
 assert.deepEqual(records,split(start));
});

test('old ledgers with repeated timestamps retain order and do not rewrite older grants',()=>{
 const entry={id:7,amount:4,reason:'grant'},other={...entry,amount:2};
 const s=withStudent(seedStore(),{points:6,ledger:[entry,other]}),records=split(s);
 const next=withStudent(s,{points:5,ledger:[{id:7,amount:-1,reason:'study'},entry,other]});
 const delta=changes(s,next);
 assert.deepEqual(kinds(delta),['ledger','ledgers','wallet']);
 assert.equal(coldChanged(s,next),false);
 assert.deepEqual(assemble(project(s),apply(records,delta)),next);
 const corrected=withStudent(next,{ledger:[next.personal.S001.ledger[0],other]});
 assert.deepEqual(assemble(project(s),apply(records,changes(next,corrected))),corrected);
});

test('missing anchors, lost rows, duplicate IDs and mismatched bodies fail closed',()=>{
 const s=withStudent(seedStore(),{studioTasks:[{id:'job'}],learningArtifacts:[{id:'work',content:'body'}]});
 s.tokenUsage=[{id:'receipt'}];
 const cold=project(s),records=split(s);
 for(const [key,value] of records){
  const lost=new Map(records);
  lost.delete(key);
  assert.throws(()=>assemble(cold,lost),key);
  if(['task','artifact','token','ledger'].includes(key.split(':')[0])){
   lost.set(key,{...value,id:'other'});
   assert.throws(()=>assemble(cold,lost),key);
  }
 }
 for(const [key,value] of [['wallet:["S001"]',NaN],['progress:["S001","work"]','bad'],
  ['tasks:["S001"]',['job','job']],['usage:[]',{}]]){
  assert.throws(()=>assemble(cold,new Map(records).set(key,value)));
 }
 assert.throws(()=>changes(null,withStudent(s,{studioTasks:[{id:'job'},{id:'job'}]})));
 assert.throws(()=>changes(null,{...s,tokenUsage:[{id:'receipt'},{id:'receipt'}]}));
});

test('concurrent disjoint insertions preserve both writers and every original ordering constraint',()=>{
 for(const key of ['tasks:["S001"]','artifacts:["S001"]','usage:[]']){
  assert.deepEqual(mergeOrder(key,null,['a'],['b']),['a','b']);
  assert.deepEqual(mergeOrder(key,[],['a'],['b']),['a','b']);
  assert.deepEqual(mergeOrder(key,['a','b'],['x','a','z','b'],['y','a','b','w']),['x','y','a','z','b','w']);
  for(const next of [['x','b'],['x','b','a'],['y','a','b'],['x','a','x','b'],['a','b'],['a',3,'b'],null]){
   assert.equal(mergeOrder(key,['a','b'],next,['y','a','b']),undefined);
  }
 }
 for(const key of ['wallet:["S001"]','ledgers:["S001"]','task:["S001","x"]','progress:["S001","y"]']){
  assert.equal(mergeOrder(key,[],['x'],['y']),undefined);
 }
});

test('a new paid step produces one delta covering journal, billing, balance and ledger',()=>{
 const task={id:'job',status:'生成中',run:{pending:{id:'job-step-1',digest:'digest'}}};
 const s=withStudent(seedStore(),{studioTasks:[task]});
 const next={...withStudent(s,{studioTasks:[{...task,run:{},partialQuiz:[{question:'1'}]}],points:99.8,
  ledger:[{id:2,reason:'quiz',amount:-0.2},...s.personal.S001.ledger]}),
  tokenUsage:[{id:'studio:S001:job-step-1',points:0.2,userId:'S001'}]};
 assert.equal(coldChanged(s,next),false);
 const patch=changes(s,next);
 assert.deepEqual(kinds(patch),['ledger','ledgers','task','token','usage','wallet']);
 assert.deepEqual(assemble(project(s),apply(split(s),patch)),next);
});

test('editing one progress row, task or balance leaves large bodies and unrelated history untouched',()=>{
 const text='长'.repeat(4096),rows=Array.from({length:3000},(_,i)=>({id:'item'+i,content:text}));
 const jobs=rows.map(({id})=>({id,status:'待生成'})),ledger=rows.map((_,id)=>({id,reason:'grant',amount:1}));
 const s=withStudent(seedStore(),{learningArtifacts:rows,studioTasks:jobs,ledger,points:ledger.length});
 s.tokenUsage=rows.map(({id})=>({id,points:1}));
 function forbidden(){throw Error('unexpected whole-history serialization')}
 for(const data of [s,s.personal.S001,s.courses,rows,jobs,ledger,s.tokenUsage])Object.defineProperty(data,'toJSON',{value:forbidden});
 const articles=rows.slice(),tasks=jobs.slice();
 articles[1500]={...articles[1500],studyProgress:{answers:{},mastered:[2]}};
 tasks[500]={...tasks[500],status:'生成中'};
 for(const [name,edit] of [['progress',{learningArtifacts:articles}],['task',{studioTasks:tasks}],['wallet',{points:88}]]){
  const next=withStudent(s,edit);
  assert.equal(coldChanged(s,next),false);
  const patch=changes(s,next);
  assert.deepEqual(kinds(patch),[name]);
  assert.ok(JSON.stringify(patch).length<256);
 }
});

test('independent task, progress and wallet edits commute, and clearing progress does not remove content',()=>{
 const item={id:'lesson',content:'keep me'},job={id:'job',status:'生成中'};
 const base=withStudent(seedStore(),{studioTasks:[job],learningArtifacts:[item]});
 const progress={answers:{0:'甲'},mastered:[1]};
 const edits=[
  changes(base,withStudent(base,{studioTasks:[{...job,status:'失败'}]})),
  changes(base,withStudent(base,{learningArtifacts:[{...item,studyProgress:progress}]})),
  changes(base,withStudent(base,{points:99.8}))
 ];
 const left=split(base),right=split(base);
 for(const delta of edits)apply(left,delta);
 for(const delta of edits.slice().reverse())apply(right,delta);
 assert.deepEqual(left,right);
 const live=assemble(project(base),left),account=live.personal.S001;
 assert.equal(account.studioTasks[0].status,'失败');
 assert.equal(account.points,99.8);
 assert.deepEqual(account.learningArtifacts[0].studyProgress,progress);
 const cleared=withStudent(live,{learningArtifacts:[item]}),patch=changes(live,cleared);
 assert.deepEqual(kinds(patch),['progress']);
 assert.deepEqual(assemble(project(live),apply(left,patch)),cleared);
});

test('reordering only touches the index and deleting a linked artifact and task leaves no orphaned progress',()=>{
 const s=withStudent(seedStore(),{studioTasks:[{id:'job',artifactId:'a'}],learningArtifacts:[
  {id:'a',taskId:'job',studyProgress:{answers:{},mastered:[1]}},{id:'b'}]});
 const records=split(s),items=s.personal.S001.learningArtifacts;
 const moved=withStudent(s,{learningArtifacts:[items[1],items[0]]});
 const delta=changes(s,moved);
 assert.deepEqual(kinds(delta),['artifacts']);
 assert.deepEqual(assemble(project(s),apply(records,delta)),moved);
 const removed=withStudent(moved,{learningArtifacts:[items[1]],studioTasks:[]});
 apply(records,changes(moved,removed));
 assert.deepEqual(records,split(removed));
});
