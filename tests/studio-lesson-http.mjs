import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {courseGraphSchema,graphPath} from '../shared/knowledge-api.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import capture from './fixtures/studio-published-course.json' with {type:'json'};
import {baseline,filesFor,proposal,publicationRecord,studentMaterials} from './studio-published-materials.mjs';
import {reviewFixture} from './studio-review-fixture.mjs';

// The same temporary database, two reviewers, approved material version and
// student task are used for both provider evaluation and queue recovery.
export async function lessonClassroom(t,book,fetcher,kind='教学讲解'){
 const files=filesFor(book);
 const f=await reviewFixture(t,{fetcher,documentSchema:true,credential:randomUUID(),course:book.course,
  sources:files.map(({material,sections})=>({material,text:sections.map(s=>s.text).join('\n')}))});
 const path=graphPath(f.courseId);
 const me={userId:'S001',role:'学生端',school:f.issuer},model={modelId:9,revision:1};
 async function graph(user,body,status=200){
  const res=await f.teachingRequest(user,path,{body});
  assert.equal(res.status,status,user+' graph status '+res.status);
  return body?res.data:courseGraphSchema.parse(res.data);
 }
 await graph('T001',{expectedRevision:0,entities:baseline,relations:[],questionVersions:[]});
 const before=await graph(me.userId);
 const {body}=proposal(await graph('T001'),files,'内部复核教材同义与先修');
 await graph('T001',body);
 const {pending}=await graph('T002');
 assert.equal(pending.mine,false);
 assert.deepEqual(pending.data,body.studio.data);
 const approval={expectedRevision:1,entities:[],relations:[],questionVersions:[],
  studio:{id:pending.id,action:'approve',note:'内部复核通过'}};
 await graph('T001',approval,403);
 assert.deepEqual(await graph(me.userId),before);
 await graph('T002',approval);
 const source=await graph(me.userId);
 assert.deepEqual(publicationRecord(source),capture.record);
 const {sample}=studentMaterials(book,source);
 const plan=publicationPlan(me,source,sample,kind,model,undefined,book.goal);
 assert.equal(plan.kind,'课件PPT');
 assert.equal(plan.document.teaching,1);
 if(kind==='分层讲解'){
  assert.equal(plan.document.layered,1);
  assert.equal(plan.count,plan.sources.length+2);
 }else assert.equal(plan.count,1);
 return {f,me,model,graph,source,sample,plan};
}
