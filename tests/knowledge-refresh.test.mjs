import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveLearningNote} from '../src/learning-notes.ts';
import {saveKnowledge,knowledgeFor,knowledgeRefreshSource,refreshKnowledgeEntry,addKnowledgeEntry,addKnowledgeDocument,knowledgeCourseSources,setKnowledgeEntryEnabled} from '../src/personal-knowledge.ts';

test('refresh personal snapshot only for owner, preserving entry and disabled state',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=saveLearningNote(s,teacher,{title:'备课重点',content:'旧内容'});
 const note=s.personal[teacher.id].learningNotes[0];
 s=saveKnowledge(s,teacher,{name:'教学资料',intro:''});
 const base=knowledgeFor(s,teacher)[0];
 s=addKnowledgeEntry(s,teacher,base.id,{sourceType:'学习笔记',sourceId:note.id});
 const entry=knowledgeFor(s,teacher)[0].entries[0];
 s=setKnowledgeEntryEnabled(s,teacher,base.id,entry.id,false);
 const disabled=knowledgeFor(s,teacher)[0].entries[0];
 assert.equal(knowledgeRefreshSource(s,teacher,base.id,entry.id),undefined);
 s={...s,personal:{...s.personal,[teacher.id]:{...s.personal[teacher.id],learningNotes:[{...note,content:'新内容',updatedAt:'2027-01-01T00:00:00.000Z'}]}}};
 assert.equal(knowledgeRefreshSource(s,student,base.id,entry.id),undefined);
 assert.equal(refreshKnowledgeEntry(s,student,base.id,entry.id,disabled.updatedAt),s);
 assert.equal(refreshKnowledgeEntry(s,teacher,base.id,entry.id,'过期版本'),s);
 const next=refreshKnowledgeEntry(s,teacher,base.id,entry.id,disabled.updatedAt);
 const updated=knowledgeFor(next,teacher)[0].entries[0];
 assert.equal(updated.id,entry.id);assert.equal(updated.content,'新内容');assert.equal(updated.enabled,false);
 assert.equal(knowledgeRefreshSource(next,teacher,base.id,entry.id),undefined);
});

test('course refresh rejects a stale parsed asset and verifies current authorization',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001');
 const c=knowledgeCourseSources(s,teacher)[0];assert.ok(c);
 const parsed={assetId:c.asset.id,sections:[{label:'正文',text:'旧课程'}],size:10};
 s=saveKnowledge(s,teacher,{name:'课程资料库',intro:''});const base=knowledgeFor(s,teacher)[0];
 s=addKnowledgeDocument(s,teacher,base.id,{title:c.name,sections:parsed.sections,size:10,fileType:c.asset.kind,asset:c.asset,courseId:c.courseId,material:c.name});
 const entry=knowledgeFor(s,teacher)[0].entries[0];
 s={...s,courses:s.courses.map(course=>course.id===c.courseId?{...course,materialAssets:{...course.materialAssets,[c.name]:{...c.asset,id:'new-asset'}}}:course)};
 assert.equal(knowledgeRefreshSource(s,teacher,base.id,entry.id)?.kind,'course');
 assert.equal(refreshKnowledgeEntry(s,teacher,base.id,entry.id,entry.updatedAt,parsed),s);
 const next=refreshKnowledgeEntry(s,teacher,base.id,entry.id,entry.updatedAt,{...parsed,assetId:'new-asset',sections:[{label:'正文',text:'新课程'}]});
 const updated=knowledgeFor(next,teacher)[0].entries[0];
 assert.equal(updated.id,entry.id);assert.equal(updated.content,'新课程');assert.equal(updated.sourceVersions[c.name],'new-asset');
});
