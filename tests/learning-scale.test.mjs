import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser,scopedState,updateScoped,recordCourseChat} from '../src/identity.ts';
import {artifactsFor,saveArtifact,submitExperimentWithArtifacts} from '../src/learning-artifacts.ts';
import {summarize} from '../src/learning-summary.ts';
import {studioTasksFor,updateStudioProgress} from '../src/studio-tasks.ts';
import {studyEvidence} from '../src/study-evidence.ts';
import {saveLearningNote} from '../src/learning-notes.ts';
import {assignExperiment,experimentRunsFor,studentExperimentAction,officialExperiments} from '../src/experiments.ts';
import {allocateTeacherPoints} from '../src/teacher-credit-allocation.ts';
import {allocateCreditBatch} from '../src/credit-allocation.ts';

const summary=a=>summarize('space','artifact:'+JSON.stringify(['S001',a.id]),'rev',a);

test('authorized artifact listings visit each job once and respect later source or account changes',()=>{
 const s=seedStore(),u=activeUser(s,'S001'),p=s.personal.S001,c=s.courses.find(c=>c.id===1);
 const source=c.materials[0],version=c.materialAssets[source].id,versions={[source]:version};
 const count=1000;
 let reads=0;
 p.studioTasks=Array.from({length:count},(_,i)=>({
  id:'job'+i,batchId:'batch'+i,courseId:c.id,artifactId:'result'+i,status:'已完成',versions,
  get materials(){reads++;return [source]}
 }));
 p.learningArtifacts=p.studioTasks.map(t=>({
  id:t.artifactId,taskId:t.id,kind:'记忆闪卡',courseId:c.id,sourceVersions:versions,materials:[source],
  get content(){throw Error('listing read the body')}
 }));
 assert.equal(artifactsFor(s,u).length,count);
 assert.equal(reads,count);
 p.studioTasks[0].status='失败';
 p.studioTasks[1].artifactId='unrelated';
 p.studioTasks[2].versions={[source]:'old'};
 p.learningArtifacts[3].sourceVersions={[source]:'old'};
 const visible=artifactsFor(s,u);
 assert.equal(visible.length,count-4);
 assert.equal(visible[0].id,'result4');
 assert.equal(reads,count*2);
 assert.deepEqual(artifactsFor(s,activeUser(s,'S003')),[]);
 c.materialAssets={...c.materialAssets,[source]:{...c.materialAssets[source],id:'replacement'}};
 assert.deepEqual(studioTasksFor(s,u),[]);
 assert.deepEqual(artifactsFor(s,u),[]);
});

test('reading courses never materializes ledgers and an unrelated student edit preserves the original rows',()=>{
 const s=seedStore(),student=activeUser(s,'S001'),teacher=activeUser(s,'T001');
 const account=s.personal.S001;
 let reads=0;
 const ledger=account.ledger=Array.from({length:5000},(_,i)=>({
  id:i,amount:1,classId:i%2?'C01':'C02',get reason(){reads++;return 'test'}
 }));
 account.points=ledger.length;
 const mine=scopedState(s,student),classroom=scopedState(s,teacher);
 assert.ok(mine.courses.length&&classroom.courses.length);
 assert.equal(mine.points,ledger.length);
 assert.equal(reads,0);
 assert.equal(mine.ledger.length,ledger.length);
 assert.equal(mine.ledger[0].id,ledger.length-1);
 assert.equal(reads,ledger.length);
 assert.equal(classroom.ledger.filter(l=>l.ownerId===student.id).length,2500);
 assert.equal(classroom.points,classroom.ledger.reduce((total,l)=>total+l.amount,0));
 assert.equal(reads,ledger.length+2500);
 const next=updateScoped(s,student,d=>({...d,notes:['edit']}));
 assert.equal(next.personal.S001.ledger,ledger);
 assert.deepEqual(next.personal.S001.notes,['edit']);
 const paid=updateScoped(next,student,d=>({...d,points:d.points-1,ledger:[{id:6000,amount:-1,reason:'debit'},...d.ledger]}));
 assert.equal(paid.personal.S001.points,ledger.length-1);
 assert.equal(paid.personal.S001.ledger.length,ledger.length+1);
 assert.equal(Object.hasOwn(paid.personal.S001.ledger[1],'ownerId'),false);
});

test('145000 ledger rows still allow grants and chat turns with out-of-order timestamps',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),p=s.personal.T001;
 const n=145000,future=Date.now()+1000000;
 p.points=n;
 p.ledger=Array.from({length:n},(_,i)=>({id:i===72?future:i,amount:1,reason:'test'}));
 p.ledger[n-1].allocationId='prior';
 assert.equal(allocateTeacherPoints(s,admin,teacher.id,1,'prior'),s);
 const grant=allocateTeacherPoints(s,admin,teacher.id,1,'grant');
 assert.equal(grant.personal.T001.ledger[0].id,future+1);
 assert.equal(grant.personal.T001.points,n+1);
 const batch=allocateCreditBatch(grant,admin,{id:'batch',role:'教师端',recipientIds:[teacher.id],amount:2});
 assert.equal(batch.personal.T001.ledger[0].id,future+2);
 assert.equal(batch.personal.T001.points,n+3);
 const source=s.courses.find(c=>c.id===1).materials[0];
 p.courseChats=[{time:future+100,courseId:1,sources:[source],q:'问题',a:'回答',mode:'课堂答疑'}];
 const chat=recordCourseChat(s,teacher,{courseId:1,q:'课堂提问',mode:'课堂答疑',sources:[source]});
 assert.equal(chat.personal.T001.courseChats.at(-1).time,future+101);
 assert.equal(chat.personal.T001.ledger,p.ledger);
});

test('indexed cards support mastery and study evidence without loading the text',()=>{
 const s=seedStore(),student=activeUser(s,'S001');
 const cards=[{heading:'A',text:'first'},{heading:'B',text:'second'}];
 const a=summary({id:'deck',kind:'记忆闪卡',courseId:1,content:'first second',studio:{kind:'记忆闪卡',cards}});
 assert.equal(a.content,'');
 assert.deepEqual(a.studio.cards,[]);
 s.personal.S001.learningArtifacts=[a];
 const completed=state=>studyEvidence(state,student,student.id,1).completed;
 const partial=updateStudioProgress(s,student,'deck',{mastered:[1,1,-1,2,0.1]});
 assert.deepEqual(partial.personal.S001.learningArtifacts[0].studyProgress.mastered,[1]);
 assert.equal(completed(partial),0);
 const done=updateStudioProgress(partial,student,'deck',{mastered:[1,0]});
 assert.equal(completed(done),1);
 assert.equal(completed(updateStudioProgress(done,student,'deck',{mastered:[0]})),0);
});

test('snapshot deduplication compares the original text and summarized evidence cannot be submitted',()=>{
 let s=seedStore();
 const student=activeUser(s,'S001'),teacher=activeUser(s,'T001');
 s=saveLearningNote(s,student,{title:'笔记',content:'本人学习结论',courseId:1});
 const note=s.personal.S001.learningNotes[0];
 const save=state=>saveArtifact(state,student,'学习笔记快照',note.id);
 s=save(s);
 const item=s.personal.S001.learningArtifacts[0];
 s.personal.S001.learningArtifacts=[summary(item)];
 assert.equal(save(s),s);
 const changed=saveLearningNote(s,student,{...note,content:'修订后的结论'});
 assert.equal(save(changed).personal.S001.learningArtifacts.length,2);
 s.experimentTemplates=officialExperiments.map(t=>({...t,teacherOnly:true}));
 s=assignExperiment(s,teacher,1,'E06','2099-01-15');
 const {id}=experimentRunsFor(s,student)[0];
 s=studentExperimentAction(s,student,id,'start');
 const submit=state=>submitExperimentWithArtifacts(state,student,id,'第一次成果',[item.id]);
 assert.equal(submit(s),s);
 s.personal.S001.learningArtifacts=[item];
 const submitted=submit(s);
 assert.equal(experimentRunsFor(submitted,student)[0].evidence[0].content,item.content);
 submitted.personal.S001.learningArtifacts=submitted.personal.S001.learningArtifacts.map(summary);
 assert.equal(saveArtifact(submitted,student,'实验成果',id),submitted);
});
