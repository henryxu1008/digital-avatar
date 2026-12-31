import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {notesFor,removeLearningNote,saveLearningNote,teacherPublishedNotesForStudent} from '../src/learning-notes.ts';
test('imported published-only handout is owner-editable but learner reads are scoped/redacted and withdrawal wins',()=>{
 const s=legacySeedStore(),t=s.users.find(x=>x.id==='T001'),student=s.users.find(x=>x.id==='S001');
 const note={id:'published-only',courseId:1,title:'资料',content:'允许学生查看的正文',classIds:['C01'],studentIds:[student.id],origin:'手工记录',publishedForStudents:true,createdAt:'2026-01-01',updatedAt:'2026-01-01',studentPrompts:[{label:'问题',prompt:'题目？',answer:'教师专用'}],attachments:[{id:'private-attachment'}]};
 s.personal[t.id].publishedStudentMaterials=[note];assert.equal(notesFor(s,t).some(n=>n.id===note.id),true);
 const view=teacherPublishedNotesForStudent(s,student,1).find(n=>n.id===note.id);
 assert.equal(view.content,note.content);assert.equal(view.attachments,undefined);assert.equal(view.studentPrompts[0].answer,undefined);
 assert.ok(!teacherPublishedNotesForStudent(s,{...student,id:'S101'},1).some(n=>n.id===note.id));
 const removed=removeLearningNote(s,t,note.id);assert.ok(!notesFor(removed,t).some(n=>n.id===note.id));
 const withdrawn=saveLearningNote(s,t,{...note,attachments:[],publishedForStudents:false});
 assert.notEqual(withdrawn,s);assert.ok(!teacherPublishedNotesForStudent(withdrawn,student,1).some(n=>n.id===note.id));
});
