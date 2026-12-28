import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {experimentRunsFor,studentExperimentAction,experimentRunOrder,experimentWorkspace} from '../src/experiments.ts';
import {readExperimentDraft,writeExperimentDraft,removeExperimentDraft} from '../src/experiment-drafts.ts';

function fixture(){
 const store=legacySeedStore();
 const run={id:'revision',assignmentId:'assignment',studentId:'S001',courseId:1,status:'需补充',
  result:'已提交内容',submittedAt:'2026-01-01T00:00:00Z',submissions:[{result:'已提交内容',submittedAt:'2026-01-01T00:00:00Z'}]};
 store.experimentAssignments=[{id:run.assignmentId,courseId:1,teacherId:'T001',templateId:'E06',dueDate:'2099-01-01'}];
 store.experimentRuns=[run];
 const rows=new Map();
 const storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
 return {storage,rows,store,run,teacher:store.users.find(u=>u.id==='T001'),student:store.users.find(u=>u.id==='S001')};
}

test('local draft is restricted to the active owner and the exact previous submission',()=>{
 const {storage,rows,store,run,student,teacher}=fixture();
 const draft={result:'未提交的补充说明',artifactIds:['my-artifact'],retainedIds:['old-upload']};
 assert.equal(writeExperimentDraft(storage,teacher.id,run,draft),false);
 assert.equal(writeExperimentDraft(storage,student.id,{...run,status:'待验收'},draft),false);
 assert.equal(writeExperimentDraft(storage,student.id,run,{...draft,result:'x'.repeat(10001)}),false);
 assert.equal(writeExperimentDraft(storage,student.id,run,draft),true);
 assert.equal(readExperimentDraft(storage,teacher.id,run),undefined);
 assert.equal(readExperimentDraft(storage,student.id,{...run,assignmentId:'other'}),undefined);
 assert.equal(readExperimentDraft(storage,student.id,{...run,submissions:[...run.submissions,...run.submissions]}),undefined);
 assert.equal(readExperimentDraft(storage,student.id,{...run,submittedAt:'2026-01-02T00:00:00Z'}),undefined);
 assert.equal(readExperimentDraft(storage,student.id,run).result,draft.result);
 assert.equal(experimentRunsFor(store,teacher)[0].result,'已提交内容');
 assert.ok(!JSON.stringify(store).includes(draft.result));
 removeExperimentDraft(storage,teacher.id,run);
 assert.equal(rows.size,1);
 removeExperimentDraft(storage,student.id,run);
 assert.equal(rows.size,0);
 assert.equal(writeExperimentDraft({...storage,setItem(){throw Error('quota')}},student.id,run,draft),false);
});

test('legacy inline drafts stay out of teacher readback and disappear on resubmission',()=>{
 const {store,run,teacher,student}=fixture();
 run.draftResult='仅本人可见';
 assert.equal(experimentRunsFor(store,student)[0].draftResult,run.draftResult);
 assert.equal(experimentRunsFor(store,teacher)[0].draftResult,undefined);
 const submitted=studentExperimentAction(store,student,run.id,'submit','确认后的补充内容');
 assert.notEqual(submitted,store);
 assert.equal(experimentRunsFor(submitted,teacher)[0].result,'确认后的补充内容');
 assert.equal(Object.hasOwn(submitted.experimentRuns[0],'draftResult'),false);
 assert.equal(Object.hasOwn(experimentRunsFor(submitted,teacher)[0],'draftResult'),false);
 assert.equal(submitted.experimentRuns[0].submissions[0].result,'已提交内容');
});

test('student tasks sort by actionable state, deadline and stable ID without redirecting the isolated labs',()=>{
 const rows=['待平台终验','已验收','待开始','待验收','进行中','需补充'].map((status,id)=>({status,id:String(id),dueDate:'2099-01-01'}));
 rows.push({...rows[4],id:'later',dueDate:'2099-01-02'},{...rows[4],id:'a'});
 assert.deepEqual(rows.sort((a,b)=>experimentRunOrder(a,b,r=>r.dueDate)).map(r=>r.id),['5','4','a','later','2','3','0','1']);
 for(const code of ['E01','E02','E05','E06','E07','E08','E09','E11','E19'])assert.equal(experimentWorkspace(code),'AI学习工作台');
 assert.equal(experimentWorkspace('E17'),'沙盒工作区');
 assert.equal(experimentWorkspace('E13'),'知识库');
 assert.equal(experimentWorkspace('E16'),'技能库');
 assert.equal(experimentWorkspace('E18'),'群聊');
 for(const id of ['E04','E10','E14','E15','E20','toString'])assert.equal(experimentWorkspace(id),undefined);
});
