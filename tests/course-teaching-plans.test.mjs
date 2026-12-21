import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,saveCourseTeachingPlans,unlinkCourseTeachingPlan,updateCourseInformation,setCourseTeachingStatus,scopedState,publishAssignment} from '../src/identity.ts';
import {courseAssetInUse} from '../src/course-materials.ts';

function setup(){
 const seed=legacySeedStore();
 const s={...seed,classes:seed.classes.map(c=>c.id==='C02'?{...c,teacherIds:['T001','T002']}:c)};
 return {s,teacher:activeUser(s,'T001'),other:activeUser(s,'T002'),student:activeUser(s,'S001')};
}
test('one course has independent class schedules and lifecycle',()=>{
 let {s,teacher,other,student}=setup();
 const original=s.courses.find(c=>c.id===1);
 // Use a fresh class to avoid merging the existing unrelated course in C02.
 s={...s,classes:[...s.classes,{id:'C03',name:'三班',orgId:s.classes[0].orgId,teacherId:'T001',studentIds:[]}]};
 const next=saveCourseTeachingPlans(s,teacher,1,[{classId:'C01',start:'2026-09-01',end:'2026-12-20'},{classId:'C03',start:'2026-10-01',end:'2027-01-20'}]);
 const first=next.courses.find(c=>c.id===1),second=next.courses.find(c=>c.classId==='C03');
 assert.ok(first.courseGroupId);assert.equal(first.courseGroupId,second.courseGroupId);
 assert.equal(first.teachingStartDate,'2026-09-01');assert.equal(second.teachingStartDate,'2026-10-01');
 assert.equal(second.teachingStatus,'未开始');assert.equal(second.teachingHistory,undefined);
 assert.deepEqual(second.materials,original.materials);assert.notEqual(first.id,second.id);
 const opened=setCourseTeachingStatus(next,teacher,second.id,'进行中');
 assert.equal(opened.courses.find(c=>c.id===1).teachingStatus,first.teachingStatus);
 assert.equal(scopedState(opened,student).courses.some(c=>c.id===second.id),false);
 assert.equal(publishAssignment(opened,other,second.id,'越权','题目'),opened);
 const renamed=updateCourseInformation(opened,teacher,1,{name:'共同课程',academicYear:first.academicYear,semester:first.semester,courseIntro:'更新简介',teachingStatus:first.teachingStatus});
 assert.equal(renamed.courses.find(c=>c.id===second.id).name,'共同课程');
 assert.equal(renamed.courses.find(c=>c.id===second.id).teachingStartDate,'2026-10-01');
});
test('invalid, unauthorized and conflicting plans leave records unchanged',()=>{
 const {s,teacher,student}=setup();
 assert.equal(saveCourseTeachingPlans(s,student,1,[{classId:'C01',start:'',end:''}]),s);
 assert.equal(saveCourseTeachingPlans(s,teacher,1,[{classId:'missing',start:'',end:''}]),s);
 assert.equal(saveCourseTeachingPlans(s,teacher,1,[{classId:'C01',start:'2026-11-01',end:'2026-10-01'}]),s);
 assert.equal(saveCourseTeachingPlans(s,teacher,1,[{classId:'C01',start:'',end:''},{classId:'C01',start:'',end:''}]),s);
});
test('shared source files remain referenced when removed from one class',()=>{
 const {s}=setup();const asset={id:'shared-file',kind:'pdf',originalName:'a.pdf',size:1,publishedAt:'2026-01-01'};
 const copy={...s.courses[0],materialAssets:{'a.pdf':asset}};
 const next={...s,courses:[copy,{...copy,id:999}]};
 assert.equal(courseAssetInUse({...next,courses:[next.courses[1]]},asset.id),true);
 assert.equal(courseAssetInUse({...next,courses:[]},asset.id),false);
});
test('link existing courses and detach without losing class history',()=>{
 let {s,teacher,other}=setup();
 s={...s,classes:[...s.classes,{id:'C03',name:'三班',orgId:s.classes[0].orgId,teacherId:'T001',studentIds:[]}]};
 s={...s,courses:[...s.courses,{...s.courses[0],id:999,classId:'C03',courseIntro:'旧简介',teachingStatus:'已结束',teachingHistory:[{from:'进行中',to:'已结束',actorId:'T001',time:'2026-01-01'}]}]};
 const plans=[{classId:'C01',start:'',end:''},{classId:'C03',start:'2026-01-01',end:'2026-05-01',existingCourseId:999}];
 assert.equal(saveCourseTeachingPlans(s,teacher,1,plans.map(p=>p.classId==='C03'?{...p,existingCourseId:998}:p)),s);
 const linked=saveCourseTeachingPlans(s,teacher,1,plans),existing=linked.courses.find(c=>c.id===999);
 assert.equal(linked.courses.length,s.courses.length);assert.equal(existing.teachingStatus,'已结束');assert.deepEqual(existing.teachingHistory,s.courses.at(-1).teachingHistory);
 assert.equal(existing.courseIntro,linked.courses.find(c=>c.id===1).courseIntro);
 assert.equal(unlinkCourseTeachingPlan(linked,other,999),linked);
 const detached=unlinkCourseTeachingPlan(linked,teacher,999);assert.equal(detached.courses.find(c=>c.id===999).courseGroupId,undefined);
 assert.deepEqual(detached.courses.find(c=>c.id===999).teachingHistory,existing.teachingHistory);
 assert.equal(detached.works,linked.works);
});
test('stale edits cannot overwrite newer schedules or changed group membership',()=>{
 let {s,teacher}=setup();
 s={...s,classes:[...s.classes,{id:'C03',name:'三班',orgId:s.classes[0].orgId,teacherId:'T001',studentIds:[]}]};
 const linked=saveCourseTeachingPlans(s,teacher,1,[{classId:'C03',start:'2026-10-01',end:'2026-12-01'}]);
 const c=linked.courses.find(x=>x.classId==='C03');
 const edit={classId:'C03',start:'2026-11-01',end:'2026-12-01',expected:{groupId:c.courseGroupId,courseId:c.id,start:'2026-10-01',end:'2026-12-01'}};
 const newer=saveCourseTeachingPlans(linked,teacher,1,[{classId:'C03',start:'2026-10-15',end:'2026-12-01'}]);
 assert.equal(saveCourseTeachingPlans(newer,teacher,1,[edit]),newer);
 const detached=unlinkCourseTeachingPlan(linked,teacher,c.id);
 assert.equal(saveCourseTeachingPlans(detached,teacher,1,[edit]),detached);
 assert.equal(saveCourseTeachingPlans(linked,teacher,1,[edit]).courses.find(x=>x.id===c.id).teachingStartDate,'2026-11-01');
});
