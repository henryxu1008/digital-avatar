import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDraft,recentVersions,historyLimit} from '../src/skill-studio-policy.ts';

const draft={roles:['教师'],model:'42',sample:'保留样例',desc:'旧说明',instruction:'旧指令',extras:[]};
test('only validated fields change and role decisions do not depend on user wording',()=>{
 const {next,changed}=parseDraft(JSON.stringify({changes:{desc:'新说明'},roles:null}),draft);
 assert.deepEqual(next,{...draft,desc:'新说明'});
 assert.deepEqual(changed,['用途说明']);
 assert.deepEqual(parseDraft('{"changes":{},"roles":["学生"]}',draft).next,{...draft,roles:['学生']});
});
test('invalid operations cannot partially update a draft or write protected fields',()=>{
 for(const payload of [
  {changes:{desc:'x'}},{changes:null,roles:null},{changes:{},roles:['管理端']},
  {changes:{},roles:[]},{changes:{},roles:['学生','学生']},{changes:{desc:'x',model:'other'},roles:null},
  {changes:{extras:[]},roles:null},{changes:{roles:['学生']},roles:null},
  {changes:{name:'a'.repeat(49)},roles:null},{changes:{param:'__proto__'},roles:null},
  {changes:{},roles:null,enabled:true},{changes:{instruction:[]},roles:null}
 ])assert.throws(()=>parseDraft(JSON.stringify(payload),draft));
 assert.equal(draft.desc,'旧说明');
 assert.deepEqual(draft.roles,['教师']);
});
test('keep newest snapshots and bound attachment storage across 16 releases',()=>{
 const extras=['a','b'].map(name=>({path:'references/'+name+'.txt',encoding:'utf8',content:'a'.repeat(126*1024)}));
 let history=[];
 for(let n=1;n<=16;n++){
  history=recentVersions([{n,date:'today',note:'release',data:{...draft,extras,instruction:String(n)}},...history]);
 }
 assert.deepEqual(history.map(v=>v.n),[16,15]);
 assert.ok(Buffer.byteLength(JSON.stringify(history))<=512*1024);
 assert.equal(history[1].data.extras[0].content.length,126*1024);
 assert.equal(recentVersions(Array(16).fill({...history[0],data:draft})).length,historyLimit);
});
