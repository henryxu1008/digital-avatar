import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,publishCourseMaterial,removeCourseMaterial,scopedState} from '../src/identity.ts';
import {materialReferenceCount} from '../src/course-materials.ts';
import {fileKind} from '../src/course-file-meta.ts';

test('file names require a valid stem and supported extension',()=>{
 assert.equal(fileKind('课程讲义.PDF'),'pdf');
 for(const name of ['pdf','.pdf','   .pdf','../讲义.pdf','目录/讲义.pdf','讲义?.pdf','讲义.exe'])assert.equal(fileKind(name),undefined);
});

test('replacing and removing referenced files retain the original for teacher audit',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),name='第一章 人工智能概述.pdf';
 const original=s.courses.find(c=>c.id===1).materialAssets[name];
 const replacement={id:'new-pdf',kind:'pdf',originalName:name,size:100,publishedAt:new Date().toISOString()};
 const updated=publishCourseMaterial(s,teacher,{courseId:1,original:name,name,book:'教材',chapter:'第一章',asset:replacement});
 assert.equal(updated.courseMaterialArchive[0].asset.id,original.id);
 assert.equal(updated.courses.find(c=>c.id===1).materialAssets[name].id,'new-pdf');
 const removed=removeCourseMaterial(updated,teacher,1,name);
 assert.equal(removed.courses.find(c=>c.id===1).materials.includes(name),false);
 assert.ok(removed.courseMaterialArchive.some(a=>a.asset.id===original.id));
 assert.equal(removeCourseMaterial(updated,student,1,name),updated);
 assert.equal('courseMaterialArchive' in scopedState(removed,student),false);
});

test('referenced course files retain their name while chapter metadata can change',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),name='第一章 人工智能概述.pdf';
 assert.ok(materialReferenceCount(s,1,name)>0);
 assert.equal(publishCourseMaterial(s,teacher,{courseId:1,original:name,name:'新名称.pdf',book:'教材',chapter:'第一章'}),s);
 const next=publishCourseMaterial(s,teacher,{courseId:1,original:name,name,book:'新教材',chapter:'新章节'});
 assert.notEqual(next,s);
 assert.equal(next.courses[0].materialAssets[name].id,s.courses[0].materialAssets[name].id);
 assert.equal(next.courses[0].materialOutline[name].chapter,'新章节');
});

test('referenced course questions can be disabled but cannot be deleted',async()=>{
 const {saveCourseQA,removeCourseQA,courseQAReferenced}=await import('../src/identity.ts');
 let s=seedStore();const teacher=activeUser(s,'T001');
 s=saveCourseQA(s,teacher,1,{question:'测试引用问题',answer:'测试答案',tags:[],enabled:true});
 const qa=s.courseQA.find(x=>x.question==='测试引用问题');
 assert.ok(qa);
 assert.equal(courseQAReferenced(s,teacher,1,qa.id),false);
 const student=s.personal.S001;
 student.courseChats=[...(student.courseChats||[]),{courseId:1,q:qa.question,a:qa.answer,sources:[],mode:'测试',time:Date.now(),qaRef:{id:qa.id,version:qa.version,question:qa.question}}];
 assert.equal(courseQAReferenced(s,teacher,1,qa.id),true);
 assert.equal(removeCourseQA(s,teacher,1,qa.id),s);
 const disabled=saveCourseQA(s,teacher,1,{...qa,enabled:false});
 assert.equal(disabled.courseQA.find(x=>x.id===qa.id).enabled,false);
 assert.equal(disabled.courseQA.find(x=>x.id===qa.id).history[0].version,qa.version);
});

 test('course information updates are scoped and preserve course references',async()=>{
 const {seedStore,activeUser,updateCourseInformation}=await import('../src/identity.ts');
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),c=s.courses[0];
 const input={name:'课程改名测试',academicYear:'2026-2027',semester:'第一学期',courseIntro:'课程介绍',teachingStatus:'进行中'};
 assert.equal(updateCourseInformation(s,student,c.id,input),s);
 assert.equal(updateCourseInformation(s,teacher,c.id,{...input,name:''}),s);
 const next=updateCourseInformation(s,teacher,c.id,input),updated=next.courses.find(x=>x.id===c.id);
 assert.equal(updated.name,input.name);assert.equal(updated.academicYear,'2026–2027');
 assert.deepEqual(updated.materialAssets,c.materialAssets);assert.deepEqual(next.works,s.works);
 });
