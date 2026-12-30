import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {courseGraphSchema,graphPath} from '../shared/knowledge-api.ts';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';
import {baseline,filesFor,proposal,publicationRecord,replacement,replayPublication,studentMaterials} from './studio-published-materials.mjs';

// A fresh teaching database and production HTTP child. The only scripted
// decisions are the teachers' edits and their approval of each proposal.
export async function publishedClassroom(t,book){
 const {request,pool,courseId,restart}=await teachingTestServer(t,{browser:false});
 const files=filesFor(book),roster=teachingSnapshot(2);
 roster.courses[0].materials.push(...files.map(f=>f.material));
 await replaceRoster(pool,roster);
 const path=graphPath(courseId),a='T001',b='T002',student='S001';
 async function api(user,body,status=200,key){
  const res=await request(user,path,{body,key});
  assert.equal(res.status,status,user+' '+(body?.studio?.action??'graph')+' '+JSON.stringify(res.data).slice(0,180));
  assert.equal(res.cache,'no-store');
  return res.data;
 }
 async function read(user){
  const graph=courseGraphSchema.parse(await api(user));
  assert.equal(graph.canEdit,user!==student);
  if(user===student){
   assert.ok(!('pending' in graph)&&!('decisions' in graph)&&!('materialsDigest' in graph));
   assert.doesNotMatch(JSON.stringify(graph),/内部复核|教师甲|教师乙|T001|T002/);
   if(graph.studio){
    assert.deepEqual(graph.studio.review.declined,[]);
    assert.deepEqual(graph.exclusions,[[4,9,'same']]);
   }
  }
  return graph;
 }
 await api(a,{expectedRevision:0,entities:baseline,relations:[],questionVersions:[]});
 const original=await read(a);
 assert.equal(original.model.revision,1);
 assert.equal(original.studio,undefined);

 async function publish(body){
  const before=await read(student),revision=before.model.revision;
  assert.equal(body.expectedRevision,revision);
  const submitted=randomUUID(),receipt=await api(a,body,200,submitted);
  assert.deepEqual(await api(a,body,200,submitted),receipt);
  const mine=await read(a),peer=await read(b);
  assert.ok(mine.pending?.mine);
  assert.equal(peer.pending.mine,false);
  assert.equal(peer.pending.id,mine.pending.id);
  assert.equal(peer.pending.note,body.studio.note);
  assert.deepEqual(peer.pending.data,body.studio.data);
  assert.equal(peer.model.revision,revision);
  assert.deepEqual(await read(student),before);
  const decision={expectedRevision:revision,entities:[],relations:[],questionVersions:[],
   studio:{action:'approve',id:peer.pending.id,note:'内部复核通过'}};
  await api(a,decision,403);
  assert.deepEqual(await read(student),before);
  const approved=randomUUID(),saved=await api(b,decision,200,approved);
  assert.deepEqual(await api(b,decision,200,approved),saved);
  await restart();
  const current=await read(a),visible=await read(student);
  assert.equal(current.pending,undefined);
  const outcome=current.decisions.find(r=>r.id===peer.pending.id);
  assert.equal(outcome.action,'approve');
  assert.notEqual(outcome.author,outcome.reviewer);
  assert.equal(visible.model.revision,revision+1);
  assert.equal(visible.studio.review.revision,revision+1);
  assert.deepEqual(visible.model,current.model);
  assert.deepEqual(visible.studio.catalogue,current.studio.catalogue);
  assert.deepEqual(visible.studio.review.points,current.studio.review.points);
  return {current,visible};
 }
 const first=proposal(original,files,'内部复核教材同义与先修');
 const {current,visible}=await publish(first.body);
 const [declined]=current.studio.review.declined;
 assert.equal(declined.kind,'same');
 assert.equal(declined.from.section,book.sources[3].section);
 assert.equal(declined.to.section,book.sources[8].section);
 const studentView=studentMaterials(book,visible),record=publicationRecord(visible);
 assert.deepEqual(replayPublication(book,record).sample,studentView.sample);
 // Only the second book changes. The new C7 must not silently inherit
 // the previous text's equivalence or its anchored prerequisite.
 const {course,data,changes}=prepareCatalogue(current,replacement(files));
 assert.equal(changes.kept.length,11);
 assert.equal(changes.changed.length,1);
 assert.ok(changes.changed[0].includes(book.sources[6].section));
 assert.ok(changes.affected.includes('岭回归'));
 assert.deepEqual(changes.added,[]);
 assert.deepEqual(changes.removed,[]);
 const {entities,relations}=course.knowledgeModel;
 const changed=await publish({expectedRevision:current.model.revision,entities,relations,questionVersions:[],
  studio:{action:'propose',materialsDigest:current.materialsDigest,data,note:'内部复核修订后的摘录'}});
 const next=changed.visible.studio.catalogue;
 assert.equal(next.length,12);
 for(const [i,c] of visible.studio.catalogue.entries()){
  if(i===6)assert.notEqual(c.digest,next[i].digest);
  else assert.deepEqual(c,next[i]);
 }
 const updated=publishedSample(changed.visible,0),reviewed=updated.courseIndex.reviewed;
 assert.notEqual(updated.coverage.course.digest,record.digest);
 assert.deepEqual(reviewed.points.find(p=>p.id==='ridge').chapters,[3]);
 assert.deepEqual(reviewed.prerequisites,[]);
 assert.ok(!updated.coverage.course.revisit?.includes(7));
 assert.ok(!changed.visible.model.relations.some(r=>r.source==='ols'&&r.target==='ridge'));
 const change={revision:changed.visible.model.revision,changed:7,affected:changes.affected,
  chapterDigest:next[6].digest,digest:updated.coverage.course.digest};
 console.log('Student versions',original.model.revision,record.revision,change.revision,'changed',change.changed,'affected',change.affected);
 // The original, approved snapshot stays pinned for the generation trial.
 return {...studentView,publication:{record,change}};
}
