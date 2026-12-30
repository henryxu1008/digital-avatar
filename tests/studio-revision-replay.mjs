import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {courseMarkdown,courseSuggestions} from '../src/studio-course-markdown.ts';
import {auditPublication} from '../src/studio-evidence-audit.ts';
import {buildPatch} from '../shared/studio-patch.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {documentOutput,documentPlanIssue,studioPlanInput,studioStep} from '../shared/studio-batch.mjs';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import {checkLessons} from './studio-published-replay.mjs';
import {me,config,fixtures} from './studio-revision-cases.mjs';
import revision from './fixtures/studio-revision.json' with {type:'json'};

export async function replayRevision(){
 const {records,source:old,sample:previousSample,changed:{source,sample}}=await fixtures();
 const results=[],cases=[],reports=[];
 let prior;
 for(const record of records){
  const {kind,goal}=record.plan,deck=kind==='课件PPT';
  const plan=publicationPlan(me,source,sample,kind,config,prior,goal);
  const patch=buildPatch(record,old.studio.catalogue,source.studio.catalogue,plan,source.model.revision);
  assert.ok(patch);
  assert.deepEqual(patch.slots.filter(s=>!s.keep).map(s=>s.from),[7]);
  plan.document.patch=patch;
  assert.equal(documentPlanIssue(plan),null);
  const input=studioStep(plan,[]),decode=studioDocumentResponse(documentsEnabled,9,input);
  assert.equal(decode.responseFormat.json_schema.name,deck?'studio_revision_deck':'studio_revision_map');
  const lessons=JSON.parse(decode.input).lessons;
  assert.deepEqual(lessons.map(r=>r.id),['C7']);
  const {requestHash,response:raw,schema}=revision.cases[deck?1:0];
  assert.equal(decode.responseFormat.json_schema.name,schema);
  assert.equal(hash(JSON.stringify({system:decode.system,input:JSON.parse(decode.input),responseFormat:decode.responseFormat})),requestHash);
  if(!deck)assert.equal(lessons[0].excerpts[raw.lessons.C7.ref],record.artifact.output.outline.find(t=>t.id==='K6').evidence);
  const text=decode.normalize(JSON.stringify(raw));
  assert.ok(text);
  const output=documentOutput(plan,text);
  assert.ok(output);
  // D2 and D10 still describe K-fold validation. Their proposed match
  // needs human review. Both proposals touching the old D7 have expired.
  assert.deepEqual(output.semantic,record.artifact.output.semantic.filter(p=>p.from===2&&p.to===10));
  assert.ok(courseSuggestions(sample.courseIndex,output.semantic).some(p=>p.from===2&&p.to===10&&p.kind==='same'));
  assert.deepEqual(sample.courseIndex.reviewed.prerequisites,[]);
  const before=auditPublication(previousSample,record.artifact.output);
  assert.equal(before.filter(q=>q.matched).length,12);
  const audit=auditPublication(sample,output);
  assert.equal(audit.length,12);
  assert.equal(audit.filter(q=>q.matched).length,12);
  assert.deepEqual(audit.filter(q=>q.flags.length).map(q=>q.chapter).sort(),[2,4,5,8,9]);
  assert.deepEqual(audit.filter(q=>q.support.length).map(q=>q.chapter).sort(),[2,8,9]);
  for(const q of audit){
   const saved=before.find(r=>r.source===q.source);
   if(q.chapter===7){
    assert.equal(q.heading,revision.cases[0].response.lessons.C7.heading);
    assert.deepEqual(q.points,[]);
   }else{
    assert.equal(q.heading,saved.heading);
    assert.equal(q.evidence,saved.evidence);
    if(deck){
     const content=(doc,topic)=>doc.slides.filter(s=>s.topic===topic&&s.type!=='objective'&&s.type!=='summary')
      .map(({type,heading,bullets})=>({type,heading,bullets}));
     assert.deepEqual(content(output,q.topic),content(record.artifact.output,saved.topic));
    }
   }
  }
  const id=deck?'revised-deck':'revised-map';
  results.push({id,output:{...output,coverage:{...output.coverage,courseIndex:sample.courseIndex}}});
  cases.push({record,plan,text,decode,raw});
  reports.push(audit);
  prior={id:plan.id,plan,state:'completed',digest:hash(studioPlanInput(plan)),artifact:{id:plan.id,output}};
 }
 assert.deepEqual(checkLessons(results,sample.sources).sort(),[2,8,9]);
 const markdown=courseMarkdown(sample.courseIndex,prior.artifact.output.semantic);
 const report=['# 新版教材的引文复核','',
  '旧版使用双教材的历史模型录制。新版将第 7 章缩短为首段，导图和课件分别用本轮独立 Codex 会话对局部请求的回答回放，未调用线上课程模型。',
  '导图和课件各保留 11 章、修订 1 章。每份成品均能定位 12 条引文，以下 5 章需要教师核对。','',
  '两本教材都讲了 K 折验证。第 16 页提到交叉验证，第 17 页讲留出一折的操作。建议一起讲解，说明每折如何轮换，避免学生误认成两种方法。两章之间的同义候选仍需教师判断，不能把泛化和 K 折验证直接等同。',''];
 for(const q of reports[1].filter(q=>q.flags.length)){
  const node=reports[0].find(r=>r.source===q.source);
  report.push('## '+q.heading,'',q.material+' · '+q.section+' · 导图 '+node.topic+' · 课件页 '+q.pages.join('、'),'',
   ...q.flags,'','原引文','',q.evidence,'');
  if(q.support.length)report.push('同章补充依据','',...q.support,'');
  else if(q.before.trim())report.push('同章节选中可核对的前文','',q.before.trim(),'');
  else report.push('本次获批节选从该句开始，请教师对照完整教材补齐前文。','');
 }
 return {cases,results,markdown,report:report.join('\n')};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {results,markdown,report}=await replayRevision();
 const dir=process.argv[2];
 if(dir){
  mkdirSync(dir);
  for(const [name,body] of [['accepted.json',JSON.stringify(results,null,2)+'\n'],['outline.md',markdown],['evidence.md',report]])
   writeFileSync(join(dir,name),body,{flag:'wx'});
 }
 console.log('Offline v2 → v3, C7 only. Preserved 11/12 chapters per artifact. Located 12/12 quotes each. Check C2, C4, C5, C8, C9.');
}
