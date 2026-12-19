import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveKnowledge,knowledgeFor,knowledgeNameIssue,addKnowledgeEntry,updateKnowledgeText} from '../src/personal-knowledge.ts';

test('knowledge names are unique per owner and manual edits preserve source and reject stale writes',()=>{
 let s=seedStore();const student=activeUser(s,'S001'),teacher=activeUser(s,'T001');
 s=saveKnowledge(s,student,{name:'学习资料',intro:''});
 const base=knowledgeFor(s,student)[0];
 assert.ok(knowledgeNameIssue(s,student,' 学习资料 '));
 assert.equal(saveKnowledge(s,student,{name:' 学习资料 ',intro:''}),s);
 assert.notEqual(saveKnowledge(s,teacher,{name:'学习资料',intro:''}),s);
 s=addKnowledgeEntry(s,student,base.id,{sourceType:'手工文本',title:'原题',content:'原正文'});
 const entry=knowledgeFor(s,student).find(k=>k.id===base.id).entries[0];
 const input={title:'新题',content:'新正文',updatedAt:entry.updatedAt};
 assert.equal(updateKnowledgeText(s,teacher,base.id,entry.id,input),s);
 const next=updateKnowledgeText(s,student,base.id,entry.id,input);
 const updated=knowledgeFor(next,student).find(k=>k.id===base.id).entries[0];
 assert.equal(updated.content,'新正文');assert.equal(updated.sections[0].text,'新正文');
 assert.equal(updated.createdAt,entry.createdAt);assert.equal(updated.updatedBy,student.id);
 assert.equal(updateKnowledgeText(next,student,base.id,entry.id,{...input,content:'过期修改'}),next);
});
