import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {contend} from './teaching-postgres.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';

const afterDays=days=>new Date(Date.now()+days*86400000).toISOString();
const step=run=>({runId:run.id,expectedRevision:run.revision});
const review=(run,passed,feedback)=>({...step(run),submissionVersion:run.submissionVersion,passed,feedback});

export async function exerciseClass({request,courseId,pool},timedWave){
 const roster=experimentSnapshot(2);
 const ids=roster.classes[0].studentIds;
 while(ids.length<70){
  const id='P'+String(ids.length+1).padStart(3,'0');
  roster.accounts.push({id,name:'实验学生 '+id,role:'学生端',enabled:true});
  ids.push(id);
 }
 await replaceRoster(pool,roster);
 const base=experimentBase(courseId),teacher='T001',templateId=randomUUID(),assignmentId=randomUUID();
 async function send(actor,kind,body,key=randomUUID()){
  const result=await request(actor,base+experimentPaths[kind],{body,key});
  assert.equal(result.status,200,actor+' '+kind+' '+JSON.stringify(result.data));
  assert.equal(result.data.requestId,key);
  assert.equal(result.data.kind,kind);
  return result.data;
 }
 await send(teacher,'expTemplate',{templateId,expectedRevision:0,title:'整班数据分析',enabled:true,
  references:'课堂记录',guide:'记录本人的实验结果。',acceptance:'提交数据与解释。',rewardPoints:0,teacherRewardPoints:0});
 await send(teacher,'expAssign',{assignmentId,templateId,templateVersion:1,rosterVersion:roster.revision,
  dueAt:afterDays(7),wholeClass:true});
 async function state(status,round){
  const result=await request(teacher,base+'?page=1&pageSize=100');
  assert.equal(result.status,200);
  const {items,total,progress}=result.data;
  assert.equal(total,70);
  assert.equal(items.length,70);
  assert.equal(new Set(items.map(r=>r.id)).size,70);
  assert.deepEqual(new Set(items.map(r=>r.studentId)),new Set(ids));
  for(const r of items){
   assert.equal(r.assignmentId,assignmentId);
   assert.equal(r.status,status,r.studentId);
   assert.equal(r.submissionVersion,round);
  }
  assert.equal(progress.started,status==='待开始'?0:70);
  assert.equal(progress.submitted,round?70:0);
  assert.equal(progress.pendingTeacher,status==='待验收'?70:0);
  assert.equal(progress.returned,status==='需补充'?70:0);
  return items;
 }
 const results=(r,version)=>r.studentId+' 的第 '+version+' 轮实验结果';
 const submission=(r,version)=>({...step(r),result:results(r,version),attachments:[],evidence:[]});
 const correction=r=>'请补充解释 '+r.studentId;
 const keys=[];
 async function wave(items,kind,body){
  const sends=items.map(r=>{
   const key=randomUUID();
   keys.push(key);
   return ()=>send(kind==='expReview'?teacher:r.studentId,kind,body(r),key);
  });
  let receipts;
  if(timedWave){
   receipts=await timedWave(kind,sends);
  }else{
   // Launch all 70 requests before awaiting any. Keep the table locked until
   // PostgreSQL observes at least two blocked writers. The application's
   // connection pool is deliberately smaller than the number of students.
   const groups=[sends.slice(0,35),sends.slice(35)];
   const replies=await contend(pool,'LOCK TABLE teaching.experiment_runs IN SHARE MODE',
    groups.map(group=>()=>Promise.all(group.map(start=>start()))));
   receipts=replies.flat();
  }
  assert.equal(receipts.length,70);
  for(const [i,r] of items.entries())assert.equal(receipts[i].targets[0].revision,r.revision+1);
 }
 await wave(await state('待开始',0),'expStart',step);
 await wave(await state('进行中',0),'expSubmit',r=>submission(r,1));
 await wave(await state('待验收',1),'expReview',r=>review(r,false,correction(r)));
 await wave(await state('需补充',1),'expSubmit',r=>submission(r,2));
 const submitted=await state('待验收',2);
 const audit=await pool.query(`
  SELECT count(*)::int AS total,count(DISTINCT request_id)::int AS ids
  FROM teaching.events WHERE request_id=ANY($1::text[])`,[keys]);
 assert.deepEqual(audit.rows[0],{total:280,ids:280});
 await Promise.all(submitted.map(async r=>{
  const {status,data}=await request(r.studentId,base+'/runs/'+r.id);
  assert.equal(status,200);
  assert.equal(data.studentId,r.studentId);
  assert.deepEqual(data.submissions.map(s=>[s.version,s.result]),[[1,results(r,1)],[2,results(r,2)]]);
  assert.deepEqual(data.reviews.map(v=>[v.submissionVersion,v.feedback,v.passed]),[[1,correction(r),false]]);
 }));
 return roster;
}
