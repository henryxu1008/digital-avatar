import test from 'node:test';
import assert from 'node:assert/strict';
import {directoryEntry,dirKey,indexDirectory} from '../src/directory-index.ts';
import {StoreConflict} from '../src/history-storage.ts';
import {courseFields,privateFields} from '../src/resource-fields.ts';

const cell=(lane,id,row,rank=0)=>({key:dirKey(lane,id),tag:'revision',value:{rank,row}});
test('directory keys are canonical and bind each entity to its lane, numeric ID or exact string key',()=>{
 for(const id of ['__proto__','constructor','A:/"1','a','a\u0000b']){
  const row={id,name:'用户',role:'学生端'};
  const record=cell('users',id,row);
  assert.deepEqual(directoryEntry(record),{lane:'users',id,rank:0,row});
  for(const key of ['dir-users:'+JSON.stringify([id,id]),'dir-users: ['+JSON.stringify(id)+']',dirKey('users',id+'!'),'dir-unknown:["a"]']){
   assert.throws(()=>directoryEntry({...record,key}),StoreConflict);
  }
 }
 for(const [lane,id] of [['users',1],['orgs',''],['courses','1'],['courses',NaN],['archivedCourses',1.5],['archivedDemoCourses',Number.MAX_SAFE_INTEGER+1]]){
  assert.throws(()=>dirKey(lane,id),StoreConflict);
 }
 for(const rank of [null,NaN,'1',Infinity])assert.throws(()=>directoryEntry(cell('personal','u',{avatars:[]},rank)),StoreConflict);
});
test('directory shells reject shadow copies of separate profile and course fields on restore',()=>{
 for(const k of [...privateFields,'points','ledger','studioTasks','learningArtifacts','generalChats','agentChats','courseChats','courseSummaryTasks','favoriteConversations']){
  assert.throws(()=>directoryEntry(cell('personal','u',{avatars:[],[k]:[]})),StoreConflict);
 }
 for(const lane of ['courses','archivedCourses','archivedDemoCourses'])for(const k of courseFields){
  assert.throws(()=>directoryEntry(cell(lane,2,{id:2,name:'示例课程',[k]:[]})),StoreConflict);
 }
});
test('editing one membership in a large class updates only the changed relation keys',()=>{
 const ids=Array.from({length:10000},(_,i)=>String(i));
 const cls={id:'C',name:'班级',teacherIds:['T','T'],teacherId:'',studentIds:ids,orgId:'O'};
 const before=cell('classes','C',cls),writes=[];
 const table={put:(_,k)=>writes.push(['put',k]),delete:k=>writes.push(['delete',k])};
 indexDirectory(table,'example',cell('classes','C',{...cls,studentIds:[...ids.slice(1),'new']}),before);
 assert.deepEqual(writes,[['delete',['example',9,'classes','studentId','0',0,'C']],['put',['example',9,'classes','studentId','new',0,'C']]]);
 const profile={avatars:[],language:'zh'};
 writes.length=0;
 indexDirectory(table,'example',cell('personal','u',{...profile,language:'en'}),cell('personal','u',profile));
 assert.deepEqual(writes,[]);
 const account={key:'bank:["u"]',tag:'one',value:{courses:{43:{grantedUnits:3}}}};
 indexDirectory(table,'example',{...account,tag:'two',value:{courses:{43:{grantedUnits:8}}}},account);
 assert.deepEqual(writes,[]);
});
