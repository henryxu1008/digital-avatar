import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,saveCourseTeachingPlans,unlinkCourseTeachingPlan,updateCourseInformation,setCourseTeachingStatus,snoozeCourseReminder,setCourseReminderMuted,cancelCoursePlan,restoreCoursePlan,cancelledCoursesFor,scopedState,publishAssignment,saveClass,courseIds,courseTeachingLinkIssue,publishCourseMaterial,saveCourseMaterialForClasses,removeCourseMaterial,removeCourseMaterialFromClasses} from '../src/identity.ts';
import {courseReminder,localDay} from '../src/course-lifecycle.ts';
import {courseAssetInUse} from '../src/course-materials.ts';

function setup(){
 const seed=legacySeedStore();
 const s={...seed,courses:seed.courses.map(c=>({...c,courseGroupId:'fixture-course-'+c.id})),classes:seed.classes.map(c=>c.id==='C02'?{...c,teacherIds:['T001','T002']}:c)};
 return {s,teacher:activeUser(s,'T001'),other:activeUser(s,'T002'),student:activeUser(s,'S001')};
}

test('only explicitly linked courses appear to students and administrators',()=>{
 const {s,teacher,student}=setup(),admin=activeUser(s,'A001');
 const detached=unlinkCourseTeachingPlan(s,teacher,1);
 assert.notEqual(detached,s);
 assert.ok(!courseIds(detached,student).includes(1));
 assert.ok(!courseIds(detached,admin).includes(1));
 assert.ok(courseIds(detached,teacher).includes(1));
 assert.deepEqual(detached.courses.find(c=>c.id===1).materials,s.courses.find(c=>c.id===1).materials);
 const relinked=saveCourseTeachingPlans(detached,teacher,1,[{classId:'C01',start:'',end:''}]);
 assert.ok(courseIds(relinked,student).includes(1));assert.ok(courseIds(relinked,admin).includes(1));
});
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
 assert.deepEqual(second.materials,[]);assert.notEqual(first.id,second.id);
 const opened=setCourseTeachingStatus(next,teacher,second.id,'进行中');
 assert.equal(opened.courses.find(c=>c.id===1).teachingStatus,first.teachingStatus);
 assert.equal(scopedState(opened,student).courses.some(c=>c.id===second.id),false);
 assert.equal(publishAssignment(opened,other,second.id,'越权','题目'),opened);
 const renamed=updateCourseInformation(opened,teacher,1,{name:'共同课程',academicYear:first.academicYear,semester:first.semester,courseIntro:'更新简介',teachingStatus:first.teachingStatus});
 assert.equal(renamed.courses.find(c=>c.id===second.id).name,'共同课程');
 assert.equal(renamed.courses.find(c=>c.id===second.id).teachingStartDate,'2026-10-01');
});
test('explicit immediate start applies only to the new class course',()=>{
 const {s,teacher}=setup();
 const input={...s,classes:[...s.classes,{id:'C03',name:'三班',orgId:s.classes[0].orgId,teacherId:'T001',studentIds:[]}]};
 const next=saveCourseTeachingPlans(input,teacher,1,[{classId:'C03',start:'',end:'',startNow:true}]);
 const created=next.courses.find(c=>c.classId==='C03');
 assert.equal(created.teachingStatus,'进行中');assert.equal(created.teachingHistory[0].actorId,teacher.id);
 assert.equal(next.courses.find(c=>c.id===1).teachingStatus,input.courses.find(c=>c.id===1).teachingStatus);
});

test('materials are shared only with explicitly selected classes',()=>{
 const {s,teacher,other}=setup();
 const input={...s,classes:[...s.classes,{id:'C03',name:'三班',orgId:s.classes[0].orgId,teacherId:teacher.id,studentIds:[]},{id:'C04',name:'四班',orgId:s.classes[0].orgId,teacherId:teacher.id,studentIds:[]}]};
 const grouped=saveCourseTeachingPlans(input,teacher,1,[{classId:'C03',start:'',end:''},{classId:'C04',start:'',end:''}]);
 const asset={id:'shared-pdf',kind:'pdf',originalName:'公共讲义.pdf',size:100,publishedAt:'2026-01-01'};
 const fields={courseId:1,classIds:['C01','C03'],name:'公共讲义.pdf',book:'教材',chapter:'第一章',asset};
 assert.equal(saveCourseMaterialForClasses(grouped,other,fields),grouped);
 const published=saveCourseMaterialForClasses(grouped,teacher,fields),second=published.courses.find(c=>c.classId==='C03');
 assert.ok(second.materials.includes(fields.name));assert.equal(second.materialAssets[fields.name].id,asset.id);
 assert.ok(!published.courses.find(c=>c.classId==='C04').materials.includes(fields.name));
 assert.equal(removeCourseMaterial(published,teacher,1,fields.name),published);
 assert.equal(publishCourseMaterial(published,teacher,{...fields,original:fields.name,asset:undefined}),published);
 const edited=saveCourseMaterialForClasses(published,teacher,{...fields,original:fields.name,asset:undefined,classIds:['C03','C04']});
 assert.ok(!edited.courses.find(c=>c.id===1).materials.includes(fields.name));
 assert.ok(edited.courses.find(c=>c.classId==='C04').materials.includes(fields.name));
 const removed=removeCourseMaterialFromClasses(edited,teacher,second.id,fields.name);
 assert.ok(!removed.courses.some(c=>c.courseGroupId===second.courseGroupId&&c.materials.includes(fields.name)));
});
test('course reminders can be deferred without changing teaching status',()=>{
 const {s,teacher,student}=setup();const input={...s,courses:s.courses.map(c=>c.id===1?{...c,teachingStatus:'未开始',teachingStartDate:'2000-01-01'}:c)};
 assert.ok(courseReminder(input.courses.find(c=>c.id===1)));
 assert.equal(snoozeCourseReminder(input,student,1),input);
 const next=snoozeCourseReminder(input,teacher,1),course=next.courses.find(c=>c.id===1);
 assert.equal(course.teachingStatus,'未开始');assert.equal(courseReminder(course),'');
 const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
 assert.ok(courseReminder(course,localDay(tomorrow)));
 assert.ok(courseReminder({...course,teachingStartDate:'2001-01-01'}));
});
test('course reminders can be muted and restored per class without changing access or status',()=>{
 const {s,teacher,student}=setup();
 const input={...s,courses:s.courses.map(c=>c.id===1?{...c,teachingStatus:'未开始',teachingStartDate:'2000-01-01'}:c)};
 assert.equal(setCourseReminderMuted(input,student,1,'开课',true),input);
 const muted=setCourseReminderMuted(input,teacher,1,'开课',true),course=muted.courses.find(c=>c.id===1);
 assert.deepEqual(course.teachingReminderMuted,['开课']);assert.equal(course.teachingStatus,'未开始');
 assert.equal(courseReminder({...course,teachingStartDate:'2001-01-01'},'2030-01-01'),'');
 assert.deepEqual(courseIds(muted,student),courseIds(input,student));
 assert.equal(setCourseReminderMuted(muted,teacher,1,'开课',true),muted);
 const restored=setCourseReminderMuted(muted,teacher,1,'开课',false);
 assert.ok(courseReminder(restored.courses.find(c=>c.id===1)));
 const started=setCourseTeachingStatus(muted,teacher,1,'进行中');
 assert.equal(started.courses.find(c=>c.id===1).teachingReminderMuted,undefined);
});
test('cancel and restore a planned class without losing history or granting access to other teachers',()=>{
 const {s,teacher,other,student}=setup();
 const input={...s,courses:s.courses.map(c=>c.id===1?{...c,teachingStatus:'未开始',teachingStartDate:'2000-01-01'}:c)};
 assert.equal(cancelCoursePlan(input,student,1,'无需上课'),input);
 assert.equal(cancelCoursePlan(input,other,1,'无需上课'),input);
 assert.equal(cancelCoursePlan(input,teacher,1,'  '),input);
 const cancelled=cancelCoursePlan(input,teacher,1,'本学期不开设');
 assert.ok(cancelled.courses.find(c=>c.id===1).teachingCancellation);
 assert.deepEqual(cancelled.works,input.works);
 assert.ok(!courseIds(cancelled,student).includes(1));assert.ok(!courseIds(cancelled,teacher).includes(1));
 assert.equal(courseReminder(cancelled.courses.find(c=>c.id===1)),'');
 assert.equal(publishAssignment(cancelled,teacher,1,'越权','题目'),cancelled);
 assert.ok(cancelledCoursesFor(cancelled,teacher).some(c=>c.id===1));assert.equal(cancelledCoursesFor(cancelled,other).some(c=>c.id===1),false);
 assert.equal(restoreCoursePlan(cancelled,other,1),cancelled);
 const restored=restoreCoursePlan(cancelled,teacher,1);
 assert.ok(courseIds(restored,student).includes(1));assert.equal(restored.courses.find(c=>c.id===1).teachingCancellation,undefined);
 assert.deepEqual(restored.works,input.works);
});
test('cancelled class stays isolated when the shared course is renamed and restores with current metadata',()=>{
 const {s,teacher}=setup();
 const input={...s,classes:[...s.classes,{id:'C03',name:'三班',orgId:s.classes[0].orgId,teacherId:teacher.id,studentIds:[]}]};
 const grouped=saveCourseTeachingPlans(input,teacher,1,[{classId:'C03',start:'2027-01-01',end:''}]);
 const second=grouped.courses.find(c=>c.classId==='C03'),first=grouped.courses.find(c=>c.id===1);
 const cancelled=cancelCoursePlan(grouped,teacher,second.id,'本班无需上课');
 const renamed=updateCourseInformation(cancelled,teacher,first.id,{name:'新的课程名称',academicYear:first.academicYear,semester:first.semester,courseIntro:'新简介',teachingStatus:first.teachingStatus});
 assert.notEqual(renamed,cancelled);assert.equal(renamed.courses.find(c=>c.id===second.id).name,second.name);
 const restored=restoreCoursePlan(renamed,teacher,second.id),record=restored.courses.find(c=>c.id===second.id);
 assert.equal(record.name,'新的课程名称');assert.equal(record.teachingStartDate,'2027-01-01');assert.equal(record.courseGroupId,first.courseGroupId);
});
test('class teacher authorization applies to courses in that class only',()=>{
 const {s,teacher,other,student}=setup(),admin=activeUser(s,'A001'),cls=s.classes.find(c=>c.id==='C01');
 const next=saveClass(s,admin,{...cls,teacherIds:['T001','T002']});assert.notEqual(next,s);
 const inClass=next.courses.filter(c=>c.classId===cls.id);assert.ok(inClass.length>1);
 assert.ok(inClass.every(c=>courseIds(next,other).includes(c.id)));
 assert.deepEqual(next.courses.filter(c=>c.classId!==cls.id&&courseIds(next,other).includes(c.id)).map(c=>c.id),s.courses.filter(c=>c.classId!==cls.id&&courseIds(s,other).includes(c.id)).map(c=>c.id));
 assert.equal(saveClass(next,teacher,{...cls,teacherIds:['T001']}),next);
 assert.equal(scopedState(next,student).courses.some(c=>c.id===inClass[0].id),true);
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
 s={...s,courses:[...s.courses,{...s.courses[0],id:999,courseGroupId:undefined,classId:'C03',courseIntro:'旧简介',teachingStatus:'已结束',teachingHistory:[{from:'进行中',to:'已结束',actorId:'T001',time:'2026-01-01'}]}]};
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

test('link diagnostics match save rules and accept equivalent academic year separators',()=>{
 const {s,teacher}=setup(),anchor=s.courses[0];
 const cls={id:'C03',name:'三班',orgId:s.classes[0].orgId,teacherId:teacher.id,studentIds:[]};
 const existing={...anchor,id:999,classId:cls.id,courseGroupId:undefined,academicYear:anchor.academicYear.replace(/[–—]/g,'-')};
 const input={...s,classes:[...s.classes,cls],courses:[...s.courses,existing]};
 assert.equal(courseTeachingLinkIssue(input,teacher,anchor,existing),'');
 assert.notEqual(saveCourseTeachingPlans(input,teacher,anchor.id,[{classId:cls.id,start:'',end:'',existingCourseId:999}]),input);
 const later={...existing,academicYear:'2027–2028',semester:'第二学期'};
 const laterInput={...input,courses:[...s.courses,later]};
 assert.equal(courseTeachingLinkIssue(laterInput,teacher,anchor,later),'');
 const linked=saveCourseTeachingPlans(laterInput,teacher,anchor.id,[{classId:cls.id,start:'',end:'',existingCourseId:999}]);
 const linkedCourse=linked.courses.find(c=>c.id===999);
 assert.equal(linkedCourse.academicYear,'2027–2028');assert.equal(linkedCourse.semester,'第二学期');
 const edited=updateCourseInformation(linked,teacher,anchor.id,{name:anchor.name,academicYear:'2028–2029',semester:'第二学期',courseIntro:anchor.courseIntro||'',teachingStatus:anchor.teachingStatus});
 assert.equal(edited.courses.find(c=>c.id===999).academicYear,'2027–2028');
 assert.match(courseTeachingLinkIssue(input,teacher,anchor,{...existing,teachingCancellation:{time:'',actorId:teacher.id,reason:'取消'}}),/已取消/);
 const restricted={...existing,teacherIds:[]};
 const restrictedInput={...input,courses:[...s.courses,restricted]};
 assert.equal(courseTeachingLinkIssue(restrictedInput,teacher,anchor,restricted),'');
 const granted=saveCourseTeachingPlans(restrictedInput,teacher,anchor.id,[{classId:cls.id,start:'',end:'',existingCourseId:999}]);
 assert.ok(courseIds(granted,teacher).includes(999));
 const noClass={...restrictedInput,classes:restrictedInput.classes.map(c=>c.id===cls.id?{...c,teacherId:'T002',teacherIds:['T002']}:c)};
 assert.match(courseTeachingLinkIssue(noClass,teacher,anchor,restricted),/班授课授权/);
 assert.equal(saveCourseTeachingPlans(noClass,teacher,anchor.id,[{classId:cls.id,start:'',end:'',existingCourseId:999}]),noClass);
 const grouped={...input,courses:[...input.courses,{...existing,id:1000,courseGroupId:'other-group'}]};
 assert.match(courseTeachingLinkIssue(grouped,teacher,anchor,{...existing,courseGroupId:'other-group'}),/其他班级/);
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
