import {officialExperiments as assignmentFixtureTemplates} from '../src/experiments.ts';
import {localDay} from '../src/course-lifecycle.ts';
const experimentDueDate=localDay(new Date(Date.now()+7*86400000));
// These legacy fixtures exercise teacher-assigned experiments.
for(const t of assignmentFixtureTemplates)t.teacherOnly=true;
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';

import {saveAvatarProfile as createTestAvatar} from '../src/personal-avatar.ts';
import {bindSkill as bindTestSkill} from '../src/student-skills.ts';
import {saveTrainingProduct as saveTestProduct,changeTrainingProduct as changeTestProduct,productsFor as testProducts} from '../src/training-commerce.ts';
function publishTestCourse(store,teacher,courseIds){
 let next=store;
 next=createTestAvatar(next,teacher,{name:'测试课程分身',intro:'课程辅导',visibility:'仅自己'});
 const avatar=next.personal[teacher.id].avatars.at(-1).id;
 next=bindTestSkill(next,teacher,'builtin-outline',avatar,true);
 for(const courseId of courseIds){
  next=saveTestProduct(next,teacher,{name:'课程服务'+courseId,description:'课程辅导简介',avatarId:avatar,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'1',freeCourseIds:[],courseId}});
  next=changeTestProduct(next,teacher,testProducts(next,teacher)[0].id,'submit');
 }
 return next;
}
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,canPage,scopedState,updateScoped,classesFor,publishAssignment,grantPoints,publishNotice,saveUser,saveClass,registerStudent} from '../src/identity.ts';
const setup=()=>{const s=seedStore();return {s,a:activeUser(s,'S001'),b:activeUser(s,'S002'),c:activeUser(s,'S003'),t1:activeUser(s,'T001'),t2:activeUser(s,'T002'),admin:activeUser(s,'A001'),limited:activeUser(s,'A002')}};
test('role routes and restricted administration',()=>{const {s,a,t1,admin,limited}=setup();assert.equal(canPage(a,'学生端','我的课程'),true);assert.equal(canPage(a,'管理端','模型管理'),false);assert.equal(canPage(t1,'学生端','我的分身'),false);assert.equal(canPage(admin,'管理端','模型管理'),true);assert.equal(canPage(limited,'管理端','模型管理'),false);assert.equal(canPage(limited,'管理端','用户管理'),true);assert.equal(scopedState(s,limited).courses.length,0)});
test('students see only own records, new student has no avatar',()=>{const {s,a,b,c}=setup();const aa=scopedState(s,a),bb=scopedState(s,b);assert.deepEqual(aa.courses.map(c=>c.id),[1,3,4]);assert.deepEqual(bb.courses.map(c=>c.id),[2]);assert.ok(aa.works.every(w=>w.studentId===a.id));assert.ok(bb.works.every(w=>w.studentId===b.id));assert.equal(aa.avatars[0].name,'甲的学习伙伴');assert.equal(bb.avatars[0].name,'乙的实训伙伴');assert.equal(scopedState(s,c).avatars.length,0);assert.equal(scopedState(s,c).works.filter(w=>w.status==='已发布').length,0)});
test('teachers are scoped to assigned classes and cannot read private notes or avatars',()=>{const {s,t1,t2,admin}=setup();assert.deepEqual(classesFor(s,t1).map(c=>c.id),['C01']);assert.deepEqual(classesFor(s,t2).map(c=>c.id),['C02']);assert.ok(scopedState(s,t1).works.every(w=>w.courseId===1));assert.ok(scopedState(s,t2).works.every(w=>w.courseId===2));for(const u of [t1,t2,admin]){assert.equal(scopedState(s,u).notes.length,0);assert.equal(scopedState(s,u).avatars.length,0)}});
test('student scoped edits preserve other user and cannot edit course material',()=>{const {s,a,b}=setup();const next=updateScoped(s,a,d=>({...d,notes:['new note',...d.notes],courses:d.courses.map(c=>({...c,materials:[]})),points:d.points-1,ledger:[{id:99,amount:-1,reason:'demo'},...d.ledger]}));assert.equal(next.personal[a.id].points,99);assert.equal(next.personal[b.id].points,100);assert.deepEqual(next.personal[b.id],s.personal[b.id]);assert.deepEqual(next.courses,s.courses);assert.equal(updateScoped(s,a,d=>({...d,points:-1})),s)});
test('teacher assignment distributes to authorized members only and grades flow back',()=>{let {s,a,b,t1,t2}=setup();assert.equal(publishAssignment(s,t1,2,'bad','bad'),s);s=publishAssignment(s,t1,1,'新作业','题目');const rows=s.works.filter(w=>w.title==='新作业');assert.deepEqual(rows.map(w=>w.studentId),['S001','S003']);assert.equal(scopedState(s,b).works.some(w=>w.title==='新作业'),false);const w=rows[0];s=updateScoped(s,a,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,answer:'作答',status:'待批阅'}:x)}));assert.equal(s.works.find(x=>x.id===w.id).status,'待批阅');const prev=s;s=updateScoped(s,t2,d=>({...d,works:[...d.works,{...w,status:'已发布',score:100}]}));assert.deepEqual(s.works,prev.works);s=updateScoped(s,t1,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,score:88,comment:'评语',status:'待发布'}:x)}));s=updateScoped(s,t1,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,status:'已发布'}:x)}));assert.equal(scopedState(s,a).works.find(x=>x.id===w.id).score,88)});
test('teacher cannot issue points or notifications to other classes',()=>{let {s,a,b,c,t1}=setup();assert.equal(grantPoints(s,t1,'C02',20,2,'unauthorized'),s);assert.equal(publishNotice(s,t1,['C02'],'标题','bad'),s);s=grantPoints(s,t1,'C01',20.1256,1,'identity-grant');assert.equal(scopedState(s,a).points,120.1256);assert.equal(scopedState(s,c).points,120.1256);assert.equal(scopedState(s,b).points,100);s=publishNotice(s,t1,['C01'],'班级标题','班级通知');assert.ok(scopedState(s,a).notices.includes('班级通知'));assert.ok(!scopedState(s,b).notices.includes('班级通知'))});
test('admin membership withdrawal changes scope and protected old role access',()=>{let {s,a,t1,t2,admin,limited}=setup();const cls=s.classes[0];assert.equal(saveClass(s,limited,{...cls,studentIds:[]}),s);s=saveClass(s,admin,{...cls,teacherId:t2.id,studentIds:['S003']});assert.equal(scopedState(s,a).courses.length,0);assert.equal(scopedState(s,a).works.length,0);assert.equal(scopedState(s,t1).courses.length,0);assert.ok(scopedState(s,t2).courses.some(c=>c.id===1));assert.equal(grantPoints(s,t1,'C01',20,1,'withdrawn'),s);assert.equal(scopedState(s,a).avatars[0].name,'甲的学习伙伴')});
test('account disable, restricted mutation, duplicate identity and new registration',()=>{let {s,a,admin,limited}=setup();assert.equal(saveUser(s,limited,{...a,name:'changed'}),s);assert.equal(saveUser(s,admin,{...a,phone:s.users[1].phone}),s);assert.equal(saveUser(s,admin,{...admin,status:'停用'}),s);s=saveUser(s,admin,{...a,status:'停用'});assert.equal(activeUser(s,a.id),undefined);assert.equal(updateScoped(s,a,d=>({...d,notes:['bad']})),s);assert.equal(registerStudent(s,'19900000002'),s);assert.equal(registerStudent(s,'12345678901'),s);s=registerStudent(s,'13812345678');const u=s.users.find(x=>x.phone==='13812345678');assert.ok(u);assert.equal(scopedState(s,u).courses.length,0);assert.equal(scopedState(s,u).avatars.length,0);assert.equal(scopedState(s,u).points,0)});
test('teacher cannot read students personal or other-class usage ledger',()=>{let {s,a,t1,t2,admin}=setup();s=saveClass(s,admin,{...s.classes[1],studentIds:['S002','S001']});s=updateScoped(s,a,d=>({...d,points:d.points-3,ledger:[{id:91,amount:-1,reason:'私用'},{id:92,amount:-1,reason:'课程甲',classId:'C01',courseId:1},{id:93,amount:-1,reason:'课程乙',classId:'C02',courseId:2},...d.ledger]}));assert.ok(scopedState(s,t1).ledger.some(l=>l.reason==='课程甲'));assert.ok(!scopedState(s,t1).ledger.some(l=>['私用','课程乙'].includes(l.reason)));assert.ok(scopedState(s,t2).ledger.some(l=>l.reason==='课程乙'));assert.ok(!scopedState(s,t2).ledger.some(l=>['私用','课程甲'].includes(l.reason)));assert.ok(scopedState(s,admin).ledger.some(l=>l.reason==='私用'))});

import {publicHash,parsePublic,publicProfile,createLead,recordVisit,ownLeads,followLead,leadStats} from '../src/consultation.ts';
test('public profile only exposes public fields; private, revoked and disabled profiles fail',()=>{const {s,a,admin}=setup(),route=parsePublic(publicHash(a.id,101));assert.equal(publicProfile(s,route),null);let p=updateScoped(s,a,d=>({...d,avatars:d.avatars.map(x=>({...x,visibility:'公开',consultation:true}))}));assert.deepEqual(Object.keys(publicProfile(p,route)).sort(),['consultation','id','intro','name','providerKind','providerName']);p=saveUser(p,admin,{...a,status:'停用'});assert.equal(publicProfile(p,route),null)});
test('legacy avatar consultation is closed and historical leads remain private',()=>{
 const {s,a,b,t1}=setup(),route={ownerId:a.id,avatarId:101},input={requestId:'legacy',name:'测试',contactType:'电子邮箱',contact:'test@example.com',need:'咨询',consent:true};
 const published=updateScoped(s,a,d=>({...d,avatars:d.avatars.map(x=>({...x,visibility:'公开',consultation:true}))}));
 assert.equal(publicProfile(published,route).consultation,false);
 assert.ok(createLead(published,route,input).error);
 const history={...published,leads:[{id:'legacy',requestId:'old',ownerId:a.id,avatarId:101,avatarName:'旧分身',name:'测试',contactType:'电子邮箱',contact:'test@example.com',need:'咨询',source:'分身主页',createdAt:new Date().toISOString(),consentAt:new Date().toISOString(),status:'待跟进',followups:[]}]};
 assert.equal(ownLeads(history,a).length,1);assert.equal(ownLeads(history,b).length,0);assert.equal(ownLeads(history,t1).length,0);
 assert.equal(followLead(history,b,'legacy','跟进中','无权'),history);
 assert.equal(ownLeads(followLead(history,a,'legacy','跟进中','已联系'),a)[0].status,'跟进中');
});
test('public visits count only for available profiles and deduplicate repeated event',()=>{let {s,a,b}=setup();const route={ownerId:a.id,avatarId:101};assert.equal(recordVisit(s,route,'event1'),s);s=updateScoped(s,a,d=>({...d,avatars:d.avatars.map(x=>({...x,visibility:'公开'}))}));s=recordVisit(s,route,'event1');assert.equal(recordVisit(s,route,'event1'),s);assert.equal(leadStats(s,a).visits,1);assert.equal(leadStats(s,b).visits,0)});

import {campusTestUser} from '../src/identity.ts';
test('campus fixture credentials require correct password, active identity and matching role',()=>{let {s,a,admin}=setup();assert.equal(campusTestUser(s,'学生端','S001','Student@2026')?.id,'S001');assert.equal(campusTestUser(s,'教师端','T001','Teacher@2026')?.id,'T001');assert.equal(campusTestUser(s,'管理端','A001','Admin@2026')?.id,'A001');assert.equal(campusTestUser(s,'学生端','T001','Teacher@2026'),undefined);assert.equal(campusTestUser(s,'学生端','S001','wrong'),undefined);s=saveUser(s,admin,{...a,status:'停用'});assert.equal(campusTestUser(s,'学生端','S001','Student@2026'),undefined)});

import {studentGrade} from '../src/identity.ts';
test('third-year student fixture shows academic year and only assigned courses',()=>{const {s,a,b}=setup();assert.equal(studentGrade(a,2026),'大三');assert.equal(studentGrade(a,2027),'大四');assert.equal(a.admissionYear,2024);const courses=scopedState(s,a).courses;assert.equal(courses.length,3);assert.ok(courses.every(c=>c.academicYear==='2026–2027'&&c.semester==='第一学期'&&c.courseIntro));assert.deepEqual(scopedState(s,b).courses.map(c=>c.id),[2])});

import {addCourse,teacherCourseQA,saveCourseQA,removeCourseQA} from '../src/identity.ts';
import {addCourseForClasses} from '../src/identity.ts';
test('multi-class course creation is authorized and atomic',()=>{
 const {s,t1}=setup();s.classes.push({...classesFor(s,t1)[0],id:'C99',name:'测试二班',studentIds:[]});
 const ids=classesFor(s,t1).map(c=>c.id),meta={academicYear:'2026–2027',semester:'第一学期',courseIntro:'简介'};
 assert.ok(ids.length>=2);
 assert.equal(addCourseForClasses(s,t1,[ids[0],'unauthorized'],'多班测试',meta),s);
 const next=addCourseForClasses(s,t1,ids.slice(0,2),'多班测试',meta),courses=next.courses.filter(c=>c.name==='多班测试');
 assert.equal(courses.length,2);assert.ok(courses[0].courseGroupId);assert.equal(courses[0].courseGroupId,courses[1].courseGroupId);
 assert.ok(courses.every(c=>c.teachingStatus==='未开始'));
 assert.equal(addCourseForClasses(next,t1,ids.slice(0,2),'多班测试',meta),next);
});
test('course creation stores validated semester and introduction',()=>{const {s,t1}=setup();const bad=addCourse(s,t1,'C01','课程新例',{academicYear:'2026–2029',semester:'第一学期',courseIntro:'简介'});assert.equal(bad,s);const next=addCourse(s,t1,'C01','课程新例',{academicYear:'2026-2027',semester:'第一学期',courseIntro:'简介'});const c=next.courses.find(c=>c.name==='课程新例');assert.equal(c.academicYear,'2026–2027');assert.equal(c.courseIntro,'简介');assert.equal(addCourse(next,t1,'C01','课程新例'),next)});
test('teacher QA management records versions and scopes each course',()=>{let {s,t1,t2,a}=setup();const input={question:'什么是智能体？',answer:'能够依据目标执行任务的系统。',tags:['基础'],enabled:true};assert.equal(saveCourseQA(s,t2,1,input),s);assert.equal(saveCourseQA(s,a,1,input),s);s=saveCourseQA(s,t1,1,input);const row=teacherCourseQA(s,t1,1)[0];assert.equal(row.version,1);assert.equal(teacherCourseQA(s,t2,1).length,0);assert.equal(teacherCourseQA(s,a,1).length,0);assert.equal(saveCourseQA(s,t1,1,input),s);s=saveCourseQA(s,t1,1,{...input,id:row.id,enabled:false});const revised=teacherCourseQA(s,t1,1)[0];assert.equal(revised.version,2);assert.equal(revised.history[0].enabled,true);assert.equal(revised.enabled,false);assert.equal(removeCourseQA(s,t2,1,row.id),s);s=removeCourseQA(s,t1,1,row.id);assert.equal(teacherCourseQA(s,t1,1).length,0)});

import {materialSections,relocateMaterial,cleanMaterialOutline} from '../src/course-materials.ts';
test('course materials keep book and chapter grouping during renaming and preserve scope',()=>{const {s,a,t1,t2}=setup();const course=scopedState(s,t1).courses.find(c=>c.id===1);const name=course.materials[0];assert.ok(materialSections(course).books.length);const changed=relocateMaterial(course,name,'新资料.pdf','教材A','第一章');assert.ok(materialSections(changed).books.some(b=>b.book==='教材A'&&b.chapters.some(ch=>ch.chapter==='第一章'&&ch.files.includes('新资料.pdf'))));assert.equal(changed.materials.includes(name),false);assert.equal(relocateMaterial(course,name,course.materials[1],'教材A','第一章'),course);assert.equal(relocateMaterial(course,name,'新资料.pdf','教材A',''),course);assert.deepEqual(cleanMaterialOutline(['新资料.pdf'],{'不存在.pdf':{book:'其他',chapter:'第一章'}}),{});const next=updateScoped(s,t1,d=>({...d,courses:d.courses.map(c=>c.id===course.id?changed:c)}));assert.ok(scopedState(next,a).courses.find(c=>c.id===1).materials.includes('新资料.pdf'));assert.equal(scopedState(next,t2).courses.some(c=>c.id===1),false);const denied=updateScoped(next,a,d=>({...d,courses:d.courses.map(c=>c.id===1?{...c,materialOutline:{}}:c)}));assert.deepEqual(denied.courses,next.courses)});

import {studyInterventionsFor,sendStudyIntervention,completeStudyIntervention} from '../src/identity.ts';
test('follow-up interventions retain authorized student and parent',()=>{
 let {s,t1,t2,a}=setup();const input={courseId:1,studentId:'S001',kind:'定向答疑',message:'请复习'};
 s=sendStudyIntervention(s,t1,input);const parent=studyInterventionsFor(s,a)[0];
 assert.equal(sendStudyIntervention(s,t1,{...input,parentId:parent.id}),s);
 s=completeStudyIntervention(s,a,parent.id,'还有疑问');
 assert.equal(sendStudyIntervention(s,t2,{...input,parentId:parent.id}),s);
 assert.equal(sendStudyIntervention(s,t1,{...input,studentId:'全部',parentId:parent.id}),s);
 s=sendStudyIntervention(s,t1,{...input,message:'继续答疑',parentId:parent.id});
 assert.equal(studyInterventionsFor(s,a)[0].parentId,parent.id);
 assert.equal(sendStudyIntervention(s,t1,{...input,message:'重复后续',parentId:parent.id}),s);
});
test('teaching intervention is course scoped and student feedback is isolated',()=>{let {s,t1,t2,a,b}=setup();const input={courseId:1,studentId:'S001',kind:'复习资料',message:'复习第一章',material:s.courses.find(c=>c.id===1).materials[0]};assert.equal(sendStudyIntervention(s,t2,input),s);assert.equal(sendStudyIntervention(s,a,input),s);assert.equal(sendStudyIntervention(s,t1,{...input,studentId:'S002'}),s);assert.equal(sendStudyIntervention(s,t1,{...input,material:'未授权资料'}),s);s=sendStudyIntervention(s,t1,input);const record=studyInterventionsFor(s,a)[0];assert.ok(record);assert.equal(studyInterventionsFor(s,b).length,0);assert.equal(studyInterventionsFor(s,t2).length,0);assert.equal(completeStudyIntervention(s,b,record.id,'完成'),s);s=completeStudyIntervention(s,a,record.id,'已复习，仍有一个问题');assert.equal(studyInterventionsFor(s,t1)[0].feedback,'已复习，仍有一个问题');assert.ok(studyInterventionsFor(s,a)[0].completedAt);assert.equal(completeStudyIntervention(s,a,record.id,'重复反馈'),s);s=sendStudyIntervention(s,t1,{...input,studentId:'全部'});assert.equal(studyInterventionsFor(s,t1).length,3)});

import {teacherQuestions,saveQuestion,studentQuestions,submitQuiz,visibleQuizAttempts,quizSummary} from '../src/course-quiz.ts';
test('course quiz authoring, authorization, answer snapshots and correction feedback',()=>{let {s,a,b,t1,t2}=setup();const input={point:'知识点测试',question:'测试题？',options:['答案A','答案B'],correct:1,explanation:'答案B正确',enabled:false,material:s.courses[0].materials[0]};assert.equal(saveQuestion(s,t2,1,input),s);assert.equal(saveQuestion(s,a,1,input),s);s=saveQuestion(s,t1,1,input);let q=teacherQuestions(s,t1,1).find(q=>q.question===input.question);assert.ok(q);assert.equal(studentQuestions(s,a,1).some(x=>x.id===q.id),false);s=saveQuestion(s,t1,1,{...q,enabled:true});q=teacherQuestions(s,t1,1).find(x=>x.id===q.id);assert.equal(studentQuestions(s,a,1).find(x=>x.id===q.id).correct,undefined);assert.equal(studentQuestions(s,b,1).length,0);assert.equal(submitQuiz(s,b,1,q.id,q.version,0,'attempt1'),s);assert.equal(submitQuiz(s,a,1,q.id,q.version-1,0,'attempt1'),s);s=submitQuiz(s,a,1,q.id,q.version,0,'attempt1');assert.equal(quizSummary(visibleQuizAttempts(s,a,1)).wrong.length,1);assert.equal(visibleQuizAttempts(s,b,1).length,0);assert.equal(visibleQuizAttempts(s,t2,1).length,0);assert.equal(submitQuiz(s,a,1,q.id,q.version,1,'attempt1'),s);s=submitQuiz(s,a,1,q.id,q.version,1,'attempt2');assert.equal(quizSummary(visibleQuizAttempts(s,a,1)).wrong.length,0);assert.equal(quizSummary(visibleQuizAttempts(s,t1,1)).correct,1);s=saveQuestion(s,t1,1,{...q,correct:0,explanation:'更新解析'});assert.equal(visibleQuizAttempts(s,a,1).find(x=>x.id==='attempt2').correct,1)});

import {templatesFor,saveExperimentTemplate,assignExperiment,experimentAssignmentsFor,experimentRunsFor,studentExperimentAction,reviewExperiment,finalizeExperimentReview} from '../src/experiments.ts';
test('experiment library and assignment follow course scope and preserve template snapshots',()=>{let {s,a,b,t1,t2,admin}=setup();assert.equal(templatesFor(s,t1).filter(t=>!t.courseId).length,20);assert.equal(assignExperiment(s,t2,1,'E06',experimentDueDate),s);assert.equal(assignExperiment(s,a,1,'E06',experimentDueDate),s);assert.equal(assignExperiment(s,t1,1,'E06','2026-02-31'),s);s=assignExperiment(s,t1,1,'E06',experimentDueDate);const assignment=experimentAssignmentsFor(s,a)[0];assert.equal(assignment.templateId,'E06');assert.equal(experimentRunsFor(s,t1).length,2);assert.equal(experimentRunsFor(s,b).length,0);assert.equal(experimentRunsFor(s,t2).length,0);assert.equal(assignExperiment(s,t1,1,'E06',experimentDueDate),s);const original=templatesFor(s,admin).find(t=>t.id==='E06');s=saveExperimentTemplate(s,admin,{...original,title:'自测实验新版'});assert.equal(experimentAssignmentsFor(s,a)[0].title,assignment.title);assert.equal(saveExperimentTemplate(s,t1,{...original,title:'非法覆盖'}),s);s=saveExperimentTemplate(s,t1,{...original,id:undefined,courseId:1,title:'课程专属自测'});assert.ok(templatesFor(s,t1,1).some(t=>t.title==='课程专属自测'));assert.equal(templatesFor(s,t2).some(t=>t.title==='课程专属自测'),false)});
test('experiment starts, submits, returns for revision and completes with isolated records',()=>{let {s,a,b,t1,t2}=setup();s=assignExperiment(s,t1,1,'E06',experimentDueDate);const run=experimentRunsFor(s,a)[0];assert.equal(studentExperimentAction(s,b,run.id,'start'),s);assert.equal(studentExperimentAction(s,a,run.id,'submit','成果'),s);s=studentExperimentAction(s,a,run.id,'start');assert.equal(experimentRunsFor(s,a)[0].status,'进行中');s=studentExperimentAction(s,a,run.id,'submit','第一版实验记录');assert.equal(reviewExperiment(s,t2,run.id,true,'通过'),s);s=reviewExperiment(s,t1,run.id,false,'请补充错题记录');assert.equal(experimentRunsFor(s,a)[0].status,'需补充');s=studentExperimentAction(s,a,run.id,'submit','第二版实验记录');s=reviewExperiment(s,t1,run.id,true,'验收通过');s=finalizeExperimentReview(s,activeUser(s,'A001'),run.id,true,'平台通过');const completed=experimentRunsFor(s,a)[0];assert.equal(completed.status,'已验收');assert.equal(completed.submissions.length,2);assert.equal(studentExperimentAction(s,a,run.id,'submit','重复提交'),s);assert.equal(experimentRunsFor(s,b).length,0)});

import {classGroupsFor,saveStudentGroup,removeStudentGroup} from '../src/class-groups.ts';
test('class group scope, unique membership and non-destructive deletion',()=>{let {s,t1,t2,a}=setup();const input={classId:'C01',name:'第一组',studentIds:['S001']};assert.equal(saveStudentGroup(s,t2,input),s);assert.equal(saveStudentGroup(s,a,input),s);assert.equal(saveStudentGroup(s,t1,{...input,studentIds:['S002']}),s);s=saveStudentGroup(s,t1,input);const g=classGroupsFor(s,t1,'C01')[0];assert.ok(g);assert.equal(classGroupsFor(s,t2,'C01').length,0);assert.equal(saveStudentGroup(s,t1,{...input,name:'第二组'}),s);assert.equal(saveStudentGroup(s,t1,{...input,name:'第一组',studentIds:['S003']}),s);s=saveStudentGroup(s,t1,{...input,id:g.id,studentIds:['S001','S003']});assert.equal(classGroupsFor(s,t1,'C01')[0].studentIds.length,2);assert.equal(removeStudentGroup(s,t2,'C01',g.id),s);const users=s.users,works=s.works;s=removeStudentGroup(s,t1,'C01',g.id);assert.equal(classGroupsFor(s,t1,'C01').length,0);assert.equal(s.users,users);assert.equal(s.works,works)});

import {notesFor,saveLearningNote,migrateLegacyNotes,removeLearningNote,saveCourseChatNote,noteSourceAllowed,saveAgentChatNote,noteAgentOriginalAllowed,noteSections,migrateDemoLearningNotes} from '../src/learning-notes.ts';
test('learning notes preserve course chapter snapshots, private ownership and old content',()=>{let {s,a,b,t1,admin}=setup();const original=[...s.personal[a.id].notes],other=s.personal[b.id];s=migrateLegacyNotes(s,a);assert.deepEqual(notesFor(s,a).map(n=>n.content),original);assert.equal(migrateLegacyNotes(s,a),s);assert.equal(s.personal[b.id],other);assert.equal(notesFor(s,t1).length,0);assert.equal(notesFor(s,admin).length,0);const material=s.courses.find(c=>c.id===1).materials[0];const input={title:'课堂学习',content:'课堂知识要点',courseId:1,material};assert.equal(saveLearningNote(s,b,input),s);assert.equal(saveLearningNote(s,activeUser(s,'T002'),input),s);s=saveLearningNote(s,a,input);const n=notesFor(s,a)[0];assert.equal(n.courseId,1);assert.equal(n.material,material);assert.ok(n.chapter);assert.equal(notesFor(s,b).some(x=>x.id===n.id),false);assert.equal(removeLearningNote(s,b,n.id),s);s=saveLearningNote(s,a,{...input,id:n.id,title:'修改标题'});assert.equal(notesFor(s,a)[0].title,'修改标题');assert.equal(notesFor(s,a)[0].chapter,n.chapter);assert.equal(saveLearningNote(s,a,{...input,id:n.id,material:'其他未授权资料'}),s);s=removeLearningNote(s,a,n.id);assert.equal(notesFor(s,a).length,original.length)});

test('course-tagged teaching points validate scope and idempotent batch',()=>{let {s,a,b,c,t1,t2}=setup();assert.equal(grantPoints(s,t1,'C01',10,2,'test-course-batch'),s);assert.equal(grantPoints(s,t2,'C01',10,1,'test-course-batch'),s);s=grantPoints(s,t1,'C01',10.1256,1,'test-course-batch');assert.equal(scopedState(s,a).points,110.1256);assert.equal(scopedState(s,c).points,110.1256);assert.equal(scopedState(s,b).points,100);assert.ok(scopedState(s,a).ledger.some(l=>l.courseId===1&&l.classId==='C01'&&l.grantId==='test-course-batch'));assert.equal(grantPoints(s,t1,'C01',10.1256,1,'test-course-batch'),s);assert.ok(!scopedState(s,t2).ledger.some(l=>l.grantId==='test-course-batch'))});

import {knowledgeFor,saveKnowledge,removeKnowledge,addKnowledgeEntry,setKnowledgeEntryEnabled,removeKnowledgeEntry,searchKnowledge} from '../src/personal-knowledge.ts';
test('personal avatar knowledge requires explicit snapshot selection and respects enabled state',()=>{let {s,a,b,t1}=setup();assert.equal(knowledgeFor(s,a).length,0);assert.equal(saveKnowledge(s,activeUser(s,'A001'),{name:'管理员越权',intro:''}),s);s=saveKnowledge(s,a,{name:'学习资料库',intro:''});const k=knowledgeFor(s,a)[0];assert.equal(knowledgeFor(s,b).length,0);assert.equal(knowledgeFor(s,t1).length,0);s=migrateLegacyNotes(s,a);const n=notesFor(s,a)[0];assert.equal(knowledgeFor(s,a)[0].entries.length,0);assert.equal(addKnowledgeEntry(s,b,k.id,{sourceType:'学习笔记',sourceId:n.id}),s);s=addKnowledgeEntry(s,a,k.id,{sourceType:'学习笔记',sourceId:n.id});const e=knowledgeFor(s,a)[0].entries[0];assert.equal(e.content,n.content);assert.equal(addKnowledgeEntry(s,a,k.id,{sourceType:'学习笔记',sourceId:n.id}),s);assert.equal(searchKnowledge(s,a,k.id,n.title).length,1);s=setKnowledgeEntryEnabled(s,a,k.id,e.id,false);assert.equal(searchKnowledge(s,a,k.id,n.title).length,0);s=removeKnowledgeEntry(s,a,k.id,e.id);assert.equal(notesFor(s,a)[0].content,n.content);s=removeKnowledge(s,a,k.id);assert.equal(knowledgeFor(s,a).length,0);assert.equal(notesFor(s,a)[0].content,n.content)});

import {memoriesFor,memorySettings,setMemorySettings,saveMemory,removeMemory,recallMemory,memoryDistillTasksFor} from '../src/avatar-memory.ts';
test('S-25 memory scope, settings, edit/delete and ownership isolation',()=>{
 let {s,a,b,c,t1,admin}=setup();const avatar=s.personal[a.id].avatars[0].id,other=s.personal[b.id].avatars[0].id;
 const input={scope:'用户级',title:'学习偏好',content:'实验关键词',enabled:true};
 assert.equal(memorySettings(s,a).enabled,false);
 assert.equal(saveMemory(s,activeUser(s,'A001'),input),s);assert.equal(saveMemory(s,admin,input),s);
 assert.equal(saveMemory(s,a,{...input,scope:'分身级',avatarId:other}),s);
 assert.equal(saveMemory(s,c,{...input,scope:'会话级',avatarId:avatar,sessionId:'会话甲'}),s);
 s=saveMemory(s,a,input);const first=memoriesFor(s,a)[0];
 assert.equal(saveMemory(s,a,input),s);
 s=saveMemory(s,a,{...input,scope:'分身级',avatarId:avatar,title:'分身事实'});
 s=saveMemory(s,a,{...input,scope:'会话级',avatarId:avatar,sessionId:'会话甲',title:'会话事实'});
 assert.equal(recallMemory(s,a,avatar,'实验关键词').length,0);
 s=setMemorySettings(s,a,true);
 assert.equal(recallMemory(s,a,avatar,'实验关键词').length,2);
 assert.equal(recallMemory(s,a,avatar,'实验关键词','会话甲').length,3);
 assert.equal(recallMemory(s,a,avatar,'实验关键词','会话乙').length,2);
 assert.equal(memoriesFor(s,b).length,0);assert.equal(memoriesFor(s,t1).length,0);assert.equal(memoriesFor(s,admin).length,0);
 assert.equal(removeMemory(s,b,first.id),s);
 assert.equal(saveMemory(s,b,{...input,id:first.id}),s);
 s=saveMemory(s,a,{...input,id:first.id,content:'修改后的事实'});
 assert.equal(recallMemory(s,a,avatar,'实验关键词','会话甲').length,2);
 assert.equal(recallMemory(s,a,avatar,'修改后的事实').length,1);
 s=setMemorySettings(s,a,false,avatar);
 assert.equal(recallMemory(s,a,avatar,'实验关键词','会话甲').length,0);
 s=setMemorySettings(s,a,true,avatar);
 s=removeMemory(s,a,first.id);
 assert.equal(recallMemory(s,a,avatar,'修改后的事实').length,0);
 s=setMemorySettings(s,a,false);
 assert.equal(recallMemory(s,a,avatar,'实验关键词','会话甲').length,0);
 assert.equal(memoriesFor(s,a).length,2);
});

import {skillsFor,saveSkill,bindSkill,removeSkill,testSkillInput,migrateDemoSkills,skillConfigError,skillAvailability} from '../src/student-skills.ts';
test('S-26 student skill configuration is owner scoped, builtins read only, input validation never executes',()=>{
 let {s,a,b,t1,admin}=setup();const avatar=s.personal[a.id].avatars[0].id,other=s.personal[b.id].avatars[0].id;
 const input={name:'接口结构实验',description:'样例',kind:'HTTPAPI',fields:[{name:'count',type:'number',required:true}],outputSchema:'{"type":"object"}',config:'POST /demo',avatarIds:[],enabled:true};
 assert.ok(skillsFor(s,t1).some(k=>k.kind==='builtin'));assert.equal(skillsFor(s,admin).length,0);
 assert.equal(saveSkill(s,admin,input),s);assert.equal(saveSkill(s,a,{...input,kind:'builtin'}),s);
 assert.equal(saveSkill(s,a,{...input,config:'GET https://example.com'}),s);assert.equal(saveSkill(s,a,{...input,config:'GET //example'}),s);assert.match(skillConfigError(s,a,{...input,name:'学习提纲整理'}),/名称已存在/);assert.match(skillConfigError(s,a,{...input,fields:[input.fields[0],input.fields[0]]}),/不能重复/);
 assert.equal(saveSkill(s,a,{...input,kind:'agent',config:String(other)}),s);
 s=saveSkill(s,a,input);const k=skillsFor(s,a).find(k=>k.name===input.name);
 assert.ok(k);assert.equal(skillsFor(s,b).some(x=>x.id===k.id),false);
 assert.equal(bindSkill(s,a,k.id,other,true),s);assert.equal(bindSkill(s,b,k.id,other,true),s);
 s=bindSkill(s,a,k.id,avatar,true);assert.deepEqual(skillsFor(s,a).find(x=>x.id===k.id).avatarIds,[avatar]);
 assert.equal(testSkillInput(s,a,k.id,'{}').ok,false);assert.equal(testSkillInput(s,a,k.id,'{"count":1e999}').ok,false);assert.equal(testSkillInput(s,a,k.id,'{"count":"3"}').ok,false);
 assert.equal(testSkillInput(s,a,k.id,'{"count":3,"unknown":1}').ok,false);const receipt=testSkillInput(s,a,k.id,'{"count":3}');assert.equal(receipt.ok,true);assert.equal(receipt.result.executed,false);
 assert.equal(testSkillInput(s,b,k.id,'{"count":3}').ok,false);
 s=saveSkill(s,a,{...input,id:k.id,enabled:false});assert.equal(testSkillInput(s,a,k.id,'{"count":3}').ok,false);
 assert.equal(removeSkill(s,b,k.id),s);assert.equal(removeSkill(s,a,'builtin-outline'),s);
 s=removeSkill(s,a,k.id);assert.equal(skillsFor(s,a).some(x=>x.id===k.id),false);
});

import {productsFor,saveTrainingProduct,changeTrainingProduct,validCapability} from '../src/training-commerce.ts';
test('S-31 training product draft uses own enabled bound skill and requires review',()=>{
 let {s,a,b,t1,admin}=setup();const avatar=s.personal[a.id].avatars[0].id,other=s.personal[b.id].avatars[0].id;
 const d={name:'学习提纲服务',description:'交付一份主题提纲',avatarId:avatar,skillId:'builtin-outline',price:'10.25',policy:{category:'经济学与管理学',inputRate:'10.25',outputRate:'10.25',freeCourseIds:[]}};
 assert.equal(saveTrainingProduct(s,a,d),s);
 s=bindSkill(s,a,'builtin-outline',avatar,true);
 assert.equal(saveTrainingProduct(s,a,{...d,avatarId:other}),s);assert.equal(saveTrainingProduct(s,a,{...d,price:'0'}),s);assert.equal(saveTrainingProduct(s,a,{...d,price:'1.12345'}),s);
 assert.equal(saveTrainingProduct(s,t1,d),s);assert.equal(saveTrainingProduct(s,admin,d),s);
 s=saveTrainingProduct(s,a,d);const p=productsFor(s,a)[0];assert.equal(p.status,'草稿');assert.equal(p.price,'10.2500');assert.equal(productsFor(s,b).length,0);assert.equal(s.trainingTransactions?.length ?? 0,0);
 assert.equal(changeTrainingProduct(s,b,p.id,'submit'),s);assert.equal(validCapability(s,a,p),true);
 s=changeTrainingProduct(s,a,p.id,'submit');assert.equal(productsFor(s,a)[0].status,'待审核');
 assert.equal(saveTrainingProduct(s,a,{...d,id:p.id}),s);assert.equal(changeTrainingProduct(s,a,p.id,'remove'),s);
 s=changeTrainingProduct(s,a,p.id,'withdraw');assert.equal(productsFor(s,a)[0].status,'草稿');
 s=bindSkill(s,a,'builtin-outline',avatar,false);assert.equal(validCapability(s,a,p),false);assert.equal(changeTrainingProduct(s,a,p.id,'submit'),s);
 s=changeTrainingProduct(s,a,p.id,'remove');assert.equal(productsFor(s,a).length,0);
});

import {directoryFor,filterDirectory,subcategories,createAgentGroup,authorizedGroup,setAgentCategory} from '../src/agent-directory.ts';
test('shared directory isolates private avatars and separates courses from public agents',()=>{
 const initial=setup(),{a,b,t1}=initial;const s=publishTestCourse(initial.s,t1,[1,3,4]);
 const platform=[{id:'code',name:'代码助手',category:'工程实训',intro:'示例',tags:[],glyph:'码',tone:'blue'},{id:'course-1',courseId:1,name:'课程助教',category:'课程助教',intro:'',tags:[],glyph:'课',tone:'blue'}];
 let rows=directoryFor(s,a,platform);
 assert.deepEqual(rows.map(x=>x.id),['personal-101','code','course-assistant-1','course-assistant-3','course-assistant-4']);
 assert.deepEqual(directoryFor(s,t1,platform).filter(a=>!a.id.startsWith('personal-')).map(a=>a.id),['code','course-assistant-1','course-assistant-3','course-assistant-4']);
 s.personal[b.id].avatars[0].visibility='公开';
 s.personal[t1.id].avatars.push({id:301,name:'教师分身',intro:'测试',identity:'教师',style:'',visibility:'公开'});
 rows=directoryFor(s,a,platform);
 assert.equal(filterDirectory(rows,'学生分身','全部','').length,0);
 assert.equal(filterDirectory(rows,'教师分身','全部','').length,0);
 assert.deepEqual(subcategories(rows,'智能体'),['工程实训','课程专属商品']);
 assert.equal(filterDirectory(rows,'我的分身','主分身','').length,1);
 assert.equal(createAgentGroup(rows,['personal-101','personal-101']),undefined);
 const group=createAgentGroup(rows,['personal-101','shared-S002-201']);
 assert.equal(group,undefined);
 s.personal[b.id].avatars[0].visibility='仅自己';
 assert.equal(group,undefined);
});

test('admin application category change flows to student directory without exposing private avatars',()=>{const initial=setup(),{a,admin,limited,t1}=initial;const s=publishTestCourse(initial.s,t1,[1,3,4]);const catalog=[{id:'code',name:'代码助手',category:'工程实训',intro:'',tags:[],glyph:'码',tone:'blue'}];assert.equal(setAgentCategory(s,a,catalog,'code','编程练习'),s);assert.equal(setAgentCategory(s,limited,catalog,'code','编程练习'),s);const next=setAgentCategory(s,admin,catalog,'code','编程练习');assert.notEqual(next,s);assert.deepEqual(subcategories(directoryFor(next,a,catalog),'智能体'),['编程练习','课程专属商品']);});

import {categoryTree,childrenOf,categoryId,saveCategoryNode,bindCategory,deleteCategoryNode,selectedTrail} from '../src/agent-category-tree.ts';
import {filterTreeDirectory,adminDirectory} from '../src/agent-directory.ts';
test('configured multi-level categories and stable node binding across directory surfaces',()=>{
 const {s,a,b,admin,limited}=setup();
 const catalog=[{id:'code',name:'Python 实训伙伴',category:'工程实训',intro:'',tags:[],glyph:'码',tone:'blue'},{id:'prompt',name:'提示词工程导师',category:'工程实训',intro:'',tags:[],glyph:'研',tone:'blue'}];
 let next=s;const parent=categoryId('智能体',['工程实训']),leaf=categoryId('智能体',['工程实训','编程开发']);
 assert.equal(childrenOf(categoryTree(next,catalog),'智能体',parent).length,2);
 assert.equal(filterTreeDirectory(directoryFor(next,a,catalog),'智能体',[parent], '').length,2);
 assert.deepEqual(filterTreeDirectory(directoryFor(next,a,catalog),'智能体',[parent,leaf],'').map(x=>x.id),['code']);
 assert.equal(adminDirectory(next,admin,catalog).some(x=>x.id==='shared-S002-201'),false);
 assert.equal(adminDirectory(next,limited,catalog).length,0);
 const input={kind:'智能体',parentId:leaf,name:'Python 基础',sort:0,enabled:true};
 assert.equal(saveCategoryNode(next,a,catalog,input),next);
 next=saveCategoryNode(next,admin,catalog,input);const deep=childrenOf(categoryTree(next,catalog),'智能体',leaf)[0];
 assert.ok(deep);assert.equal(bindCategory(next,a,catalog,{key:'code',kind:'智能体'},deep.id),next);
 next=bindCategory(next,admin,catalog,{key:'code',kind:'智能体'},deep.id);
 assert.deepEqual(filterTreeDirectory(directoryFor(next,a,catalog),'智能体',[parent,leaf,deep.id],'').map(x=>x.id),['code']);
 assert.equal(deleteCategoryNode(next,admin,catalog,deep.id,[]),next);
 assert.equal(saveCategoryNode(next,admin,catalog,{...categoryTree(next,catalog).find(n=>n.id===parent),parentId:deep.id}),next);
 next=saveCategoryNode(next,admin,catalog,{...deep,name:'Python 进阶'});
 assert.equal(directoryFor(next,a,catalog).find(x=>x.id==='code').categoryLabels.at(-1),'Python 进阶');
 next=saveCategoryNode(next,admin,catalog,{...deep,enabled:false});
 assert.deepEqual(selectedTrail(categoryTree(next,catalog),'智能体',[parent,leaf,deep.id]),[parent,leaf]);
 assert.equal(filterTreeDirectory(directoryFor(next,a,catalog),'智能体',[parent,leaf,deep.id],'').length,0);
 assert.equal(directoryFor(next,a,catalog).some(x=>x.id==='code'),true,'disabling display classification does not revoke usage rights');
 assert.equal(directoryFor(next,a,catalog).some(x=>x.id==='shared-'+b.id+'-201'),false);
});

import {migrateDemoCourseMetadata} from '../src/identity.ts';
test('legacy built-in course metadata backfill preserves configured values and authorization',()=>{
 const {s,a,t1,t2,b}=setup();
 const legacy={...s,courses:s.courses.slice(0,2).map(c=>c.id===1?{...c,academicYear:undefined,semester:undefined,courseIntro:undefined}:{...c,courseIntro:''})};
 const next=migrateDemoCourseMetadata(legacy);
 assert.equal(next.courses.length,2);
 assert.equal(next.courses[0].academicYear,'2026–2027');
 assert.ok(next.courses[0].courseIntro.includes('人工智能基本概念'));
 assert.equal(next.courses[1].courseIntro,'');
 assert.equal(next.classes,legacy.classes);assert.equal(next.personal,legacy.personal);
 assert.equal(migrateDemoCourseMetadata(next),next);
 const text='教师配置的课程简介';
 const edited=updateScoped(next,t1,d=>({...d,courses:d.courses.map(c=>({...c,courseIntro:text}))}));
 assert.equal(scopedState(edited,a).courses[0].courseIntro,text);
 assert.equal(scopedState(edited,b).courses[0].courseIntro,'');
 assert.equal(migrateDemoCourseMetadata(edited),edited);
 const denied=updateScoped(edited,a,d=>({...d,courses:d.courses.map(c=>({...c,courseIntro:'越权修改'}))}));
 assert.deepEqual(denied.courses,edited.courses);
 const other=updateScoped(edited,t2,d=>({...d,courses:[...d.courses,{...edited.courses[0],courseIntro:'越权修改'}]}));
 assert.equal(other.courses[0].courseIntro,text);
 const custom={...next,courses:[{...next.courses[0],name:'自定义课程',courseIntro:undefined}]};assert.equal(migrateDemoCourseMetadata(custom),custom);
});

import {recordCourseChat,visibleCourseChats,visibleCourseSummaryTasks} from '../src/identity.ts';
test('explicit authorized citation takes priority over matching QA',()=>{
 let {s,t1}=setup();const c=s.courses.find(c=>c.id===1),material=c.materials.find(m=>c.materialAssets?.[m]);assert.ok(material);
 s=saveCourseQA(s,t1,1,{question:'引用测试',answer:'标准答案',tags:[],enabled:true});
 const input={courseId:1,q:'引用测试',mode:'课堂答疑',sources:[material],preferDocument:true,documentHit:{material,assetId:c.materialAssets[material].id,label:'第 1 页',excerpt:'原文摘录'}};
 const next=recordCourseChat(s,t1,input);const chat=visibleCourseChats(next,t1,1).at(-1);assert.equal(chat.documentRef.excerpt,'原文摘录');assert.equal(chat.qaRef,undefined);
 const fallback=recordCourseChat(s,t1,{...input,documentHit:{...input.documentHit,assetId:'invalid'}});assert.ok(visibleCourseChats(fallback,t1,1).at(-1).qaRef);
});
test('course dialogue stores actual selected sources, reloads independently, rejects revoked sources',()=>{
 const {s,a,b,t1,admin}=setup();const course=s.courses.find(c=>c.id===1);
 const input={courseId:1,q:'人工智能是什么',mode:'课堂答疑',sources:course.materials.slice(0,2)};
 let next=recordCourseChat(s,a,input);
 assert.equal(next.personal[a.id].points,s.personal[a.id].points);
 assert.deepEqual(next.personal[a.id].ledger,s.personal[a.id].ledger);
 assert.deepEqual(visibleCourseChats(JSON.parse(JSON.stringify(next)),a,1)[0].sources,input.sources);
 assert.equal(visibleCourseChats(next,b,1).length,0);
 assert.equal(visibleCourseChats(next,t1,1).length,0);
 assert.equal(visibleCourseChats(next,a,3).length,0);
 assert.equal(recordCourseChat(next,a,{...input,sources:['未授权文件']}),next);
 next=updateScoped(next,t1,d=>({...d,courses:d.courses.map(c=>c.id===1?{...c,materials:c.materials.slice(1)}:c)}));
 assert.equal(visibleCourseChats(next,a,1).length,0);
 assert.equal(recordCourseChat(next,a,input),next);
 next=saveClass(next,admin,{...next.classes.find(c=>c.id==='C01'),studentIds:['S003']});
 assert.equal(visibleCourseChats(next,a,1).length,0);
 assert.equal(recordCourseChat(next,a,{...input,sources:course.materials.slice(1)}),next);
});
test('built-in demo outline matches teacher configuration and preserves explicit empty outline',()=>{
 const {s}=setup(),c=s.courses[0];
 assert.equal(Object.keys(c.materialOutline).length,3);
 assert.ok(c.assistantIntro&&c.assistantIntro!==c.welcome);
 const old={...s,courses:[{...c,materialOutline:undefined,assistantIntro:undefined}]};
 const next=migrateDemoCourseMetadata(old);assert.deepEqual(next.courses[0].materialOutline,c.materialOutline);assert.equal(next.courses[0].assistantIntro,c.assistantIntro);
 const custom={...s,courses:[{...c,materialOutline:{},assistantIntro:''}]};assert.equal(migrateDemoCourseMetadata(custom),custom);
});

import {ticketsFor,submitTicket,updateTicket,announcementsFor,saveAnnouncement} from '../src/service-linkage.ts';
import {canManageAdminPage} from '../src/admin-roles.ts';
test('student and teacher support requests go to full admin and results return only to owner',()=>{
 const {s,a,b,t1,admin,limited}=setup();
 const input={requestId:'support-1',kind:'在线咨询',subject:'课程资料问题',description:'请协助查看资料',courseId:1};
 assert.equal(submitTicket(s,b,input),s);
 assert.equal(submitTicket(s,admin,input),s);
 let next=submitTicket(s,a,input);const t=ticketsFor(next,a)[0];
 assert.equal(t.status,'待受理');assert.equal(ticketsFor(next,b).length,0);assert.equal(ticketsFor(next,limited).length,0);
 assert.equal(submitTicket(next,a,input),next);
 assert.equal(updateTicket(next,a,t.id,'处理中','越权受理'),next);
 assert.equal(updateTicket(next,limited,t.id,'处理中','越权受理'),next);
 next=updateTicket(next,admin,t.id,'处理中','已受理');
 next=updateTicket(next,a,t.id,'处理中','补充说明');
 next=updateTicket(next,admin,t.id,'已解决','处理完成');
 assert.equal(ticketsFor(next,a)[0].status,'已解决');
 assert.equal(updateTicket(next,b,t.id,'已关闭','越权关闭'),next);
 next=updateTicket(next,a,t.id,'已关闭','确认完成');
 assert.equal(ticketsFor(next,admin)[0].updates.length,4);
 assert.equal(updateTicket(next,admin,t.id,'处理中','重复处理'),next);
 next=submitTicket(next,t1,{...input,requestId:'teacher-1',subject:'教师教学问题'});
 assert.equal(ticketsFor(next,t1).length,1);
 assert.equal(ticketsFor(next,a).length,1);
 assert.equal(ticketsFor(next,admin).length,2);
});
test('announcement scopes follow active administrator policy',()=>{
 const {s,a,t1,admin,limited}=setup();
 const input={title:'教学公告',content:'公告内容',audience:'教师端',status:'草稿'};
 assert.equal(saveAnnouncement(s,limited,input),s);
 let next=saveAnnouncement(s,admin,input),id=announcementsFor(next,admin)[0].id;
 assert.equal(announcementsFor(next,t1).length,0);
 next=saveAnnouncement(next,admin,{...input,id,status:'已发布'});
 assert.equal(announcementsFor(next,t1).length,1);
 assert.equal(announcementsFor(next,a).length,0);
 next=saveAnnouncement(next,admin,{...input,id,status:'已停用'});
 assert.equal(announcementsFor(next,t1).length,0);
 assert.equal(canManageAdminPage(next,admin,'服务保障'),false);
});

import {resolvePublishedCourseQA} from '../src/identity.ts';
test('teacher published QA matches authorized course only and version changes reach student chat',()=>{
 const {s,a,b,t1,t2}=setup();
 const item={question:'人工智能是什么？',answer:'教师发布的第一版答案',tags:['基础'],enabled:true};
 let next=saveCourseQA(s,t1,1,item);const qa=teacherCourseQA(next,t1,1)[0],sources=next.courses.find(c=>c.id===1).materials.slice(0,1);
 assert.equal(resolvePublishedCourseQA(next,t1,1,'人工智能是什么').answer,item.answer);
 assert.equal(resolvePublishedCourseQA(next,b,1,item.question),undefined);
 assert.equal(resolvePublishedCourseQA(next,t2,1,item.question),undefined);
 const input={courseId:1,q:item.question,mode:'课堂答疑',sources};
 next=recordCourseChat(next,a,input);
 assert.equal(visibleCourseChats(next,a,1)[0].qaRef.version,1);
 assert.ok(visibleCourseChats(next,a,1)[0].a.includes(item.answer));
 next=saveCourseQA(next,t1,1,{...item,id:qa.id,answer:'第二版答案'});
 next=recordCourseChat(next,a,input);
 assert.equal(visibleCourseChats(next,a,1)[1].qaRef.version,2);
 assert.ok(visibleCourseChats(next,a,1)[1].a.includes('第二版答案'));
 next=saveCourseQA(next,t1,1,{...item,id:qa.id,enabled:false});
 assert.equal(resolvePublishedCourseQA(next,a,1,item.question),undefined);
 next=recordCourseChat(next,a,input);
 assert.equal(visibleCourseChats(next,a,1)[2].qaRef,undefined);
});

import {publishCourseMaterial,removeCourseMaterial} from '../src/identity.ts';
import {matchDocumentSections} from '../src/course-file-meta.ts';
test('course file publication checks ownership and links exact source version',()=>{
 const {s,a,b,t1,t2}=setup();
 const asset={id:'local-file-test',kind:'docx',originalName:'资料.docx',size:1024,publishedAt:'2026-12-17T00:00:00Z'};
 const input={courseId:1,name:'资料.docx',book:'测试教材',chapter:'第一章',asset};
 assert.equal(publishCourseMaterial(s,a,input),s);
 assert.equal(publishCourseMaterial(s,t2,input),s);
 let next=publishCourseMaterial(s,t1,input);assert.ok(scopedState(next,a).courses[0].materialAssets['资料.docx']);
 assert.equal(scopedState(next,b).courses.some(c=>c.id===1),false);
 assert.equal(publishCourseMaterial(next,t1,input),next);
 const hit=matchDocumentSections([{material:'资料.docx',assetId:asset.id,sections:[{label:'正文',text:'人工智能可以理解和生成自然语言。'}]}],'自然语言');
 assert.equal(hit.excerpt,'人工智能可以理解和生成自然语言。');
 next=recordCourseChat(next,a,{courseId:1,q:'自然语言',mode:'课堂答疑',sources:['资料.docx'],documentHit:hit});
 assert.equal(visibleCourseChats(next,a,1).at(-1).documentRef.assetId,asset.id);
 assert.equal(removeCourseMaterial(next,t2,1,'资料.docx'),next);
 const replaced=publishCourseMaterial(next,t1,{...input,original:'资料.docx',asset:{...asset,id:'replacement'}});
 assert.equal(visibleCourseChats(replaced,a,1).length,0);
 next=removeCourseMaterial(next,t1,1,'资料.docx');assert.equal(visibleCourseChats(next,a,1).length,0);assert.equal(scopedState(next,a).courses[0].materials.includes('资料.docx'),false);
});

test('course assistant uses published product and retains category and authorization',()=>{
 const {s,a,b,t1,t2,admin,limited}=setup(),catalog=[];
 let next=publishTestCourse(s,t1,[1]);
 const id='course-assistant-1',category=categoryId('智能体',['课程助教']);
 assert.equal(directoryFor(next,a,catalog).find(x=>x.id===id).name,'课程服务1');
 assert.equal(directoryFor(next,b,catalog).some(x=>x.id===id),false);
 assert.equal(directoryFor(next,t2,catalog).some(x=>x.id===id),false);
 assert.equal(adminDirectory(next,limited,catalog).length,0);
 assert.equal(adminDirectory(next,admin,catalog).find(x=>x.id===id).categoryIds[0],category);
 next=saveCategoryNode(next,admin,catalog,{kind:'智能体',parentId:category,name:'教学辅导',sort:0,enabled:true});
 const leaf=childrenOf(categoryTree(next,catalog),'智能体',category)[0];
 next=bindCategory(next,admin,catalog,{kind:'智能体',key:id},leaf.id);
 assert.deepEqual(directoryFor(next,a,catalog).find(x=>x.id===id).categoryLabels,['课程专属商品','教学辅导']);
 next=saveClass(next,admin,{...next.classes.find(c=>c.id==='C01'),studentIds:['S003']});
 assert.equal(directoryFor(next,a,catalog).some(x=>x.id===id),false);
});

import {createStudioTasks,studioTasksFor,studioTaskChats,studioRetryAllowed,startStudioTask,completeStudioTask,failStudioTask,deriveStudioOutput,updateStudioProgress} from '../src/studio-tasks.ts';
import {artifactsFor,removeArtifact,syncMissingArtifactRecords,saveArtifact} from '../src/learning-artifacts.ts';
test('Studio batch stores one artifact per successful task, supports retry without duplicate completion, checks source version',()=>{
 const {s,a,b,t1,admin}=setup(),course=s.courses.find(c=>c.id===1),material=course.materials[0],asset=course.materialAssets[material];
 const input={courseId:1,kinds:['记忆闪卡','音频播客'],materials:[material],mode:'课前预习',goal:'理解课程概念',difficulty:'基础',batchId:'studio-test-batch'};
 assert.equal(createStudioTasks(s,b,input),s);assert.equal(createStudioTasks(s,activeUser(s,'T002'),input),s);
 let next=createStudioTasks(s,a,input);assert.equal(studioTasksFor(next,a).length,2);assert.equal(createStudioTasks(next,a,input),next);
 const flash=studioTasksFor(next,a).find(t=>t.kind==='记忆闪卡'),audio=studioTasksFor(next,a).find(t=>t.kind==='音频播客');
 next=startStudioTask(next,a,flash.id);assert.equal(startStudioTask(next,a,flash.id),next);
 const output=deriveStudioOutput(flash,[{name:material,assetId:asset.id,sections:[{label:'第 1 页',text:'Artificial intelligence studies reasoning and learning.'}]}]);
 next=completeStudioTask(next,a,flash.id,output);assert.equal(artifactsFor(next,a).length,1);assert.equal(completeStudioTask(next,a,flash.id,output),next);assert.equal(artifactsFor(next,b).length,0);
 const item=artifactsFor(next,a)[0];assert.equal(item.taskId,flash.id);assert.equal(item.sourceVersions[material],asset.id);
 next=updateStudioProgress(next,a,item.id,{mastered:[0]});assert.deepEqual(artifactsFor(next,a)[0].studyProgress.mastered,[0]);
 next=startStudioTask(next,a,audio.id);assert.throws(()=>deriveStudioOutput(audio,[]),/语音合成/);
 // A text-only completion, even with valid source cards, is not an audio artifact.
 assert.equal(completeStudioTask(next,a,audio.id,{...output,kind:audio.kind}),next);
 next=failStudioTask(next,a,audio.id,'语音服务未接入');next=startStudioTask(next,a,audio.id);assert.equal(studioTasksFor(next,a).find(t=>t.id===audio.id).attempts,2);assert.equal(artifactsFor(next,a).length,1);
 assert.equal(next.personal[a.id].points,s.personal[a.id].points);
 const revoked=saveClass(next,admin,{...next.classes.find(c=>c.id==='C01'),studentIds:['S003']});assert.equal(studioTasksFor(revoked,a).length,0);assert.equal(artifactsFor(revoked,a).length,0);assert.equal(updateStudioProgress(revoked,a,item.id,{mastered:[]}),revoked);
 const deleted=removeArtifact(next,a,item.id);assert.equal(artifactsFor(deleted,a).length,0);assert.equal(studioTasksFor(deleted,a).some(t=>t.id===flash.id),false);
});
test('teacher scene guidance is applied to the selected course and learning mode',()=>{
 const {s,a,t1}=setup(),course=s.courses.find(c=>c.id===1);
 const next=updateScoped(s,t1,d=>({...d,courses:d.courses.map(c=>c.id===1?{...c,sceneGuidance:{'课前预习':'先阅读第一章再列出问题。'}}:c)}));
 const result=recordCourseChat(next,a,{courseId:1,q:'本节如何学习',mode:'课前预习',sources:[course.materials[0]]});
 assert.ok(visibleCourseChats(result,a,1).at(-1).a.includes('先阅读第一章再列出问题。'));
});

test('assessment publication freezes question version, separates answer and unreleased grades, records timestamps and rejects duplicate batch',()=>{
 let {s,a,b,t1}=setup();const q=s.quizQuestions.find(q=>q.courseId===1&&q.enabled);const meta={kind:'测验',assignmentId:'assessment-test',dueAt:new Date(Date.now()+86400000).toISOString(),sourceQuestion:{id:q.id,version:q.version}};
 const next=publishAssignment(s,t1,1,'知识测验',q.question,meta);assert.notEqual(next,s);assert.equal(publishAssignment(next,t1,1,'知识测验',q.question,meta),next);
 const w=next.works.find(w=>w.assignmentId===meta.assignmentId&&w.studentId===a.id);assert.equal(w.kind,'测验');assert.equal(w.sourceQuestion.version,q.version);assert.ok(w.referenceAnswer&&w.publishedAt&&w.dueAt);assert.equal(scopedState(next,a).works.find(x=>x.id===w.id).referenceAnswer,undefined);assert.equal(scopedState(next,b).works.some(x=>x.assignmentId===meta.assignmentId),false);
 s=updateScoped(next,a,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,answer:'我的作答',status:'待批阅'}:x)}));assert.ok(s.works.find(x=>x.id===w.id).submittedAt);
 s=updateScoped(s,t1,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,score:91,comment:'教师复核',status:'待发布'}:x)}));assert.equal(scopedState(s,a).works.find(x=>x.id===w.id).score,0);assert.equal(scopedState(s,a).works.find(x=>x.id===w.id).comment,'');
 s=updateScoped(s,t1,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,status:'已发布'}:x)}));assert.equal(scopedState(s,a).works.find(x=>x.id===w.id).score,91);assert.ok(s.works.find(x=>x.id===w.id).resultPublishedAt);
});

import {studyEvidence,studentLearningSummary} from '../src/study-evidence.ts';
test('learning evidence merges studio attempts and home course questions without treating generation as completion',()=>{
 const {s,a,b,t1,t2}=setup(),course=s.courses.find(c=>c.id===1),material=course.materials[0],asset=course.materialAssets[material];
 const input={courseId:1,kinds:['自测题','记忆闪卡'],materials:[material],mode:'课前预习',goal:'',difficulty:'基础',batchId:'study-evidence-test'};
 let next=createStudioTasks(s,a,input);for(const task of studioTasksFor(next,a)){next=startStudioTask(next,a,task.id);next=completeStudioTask(next,a,task.id,deriveStudioOutput(task,[{name:material,assetId:asset.id,sections:[{label:'第 1 页',text:'Artificial intelligence studies reasoning and learning.'}]}]))}
 assert.equal(studentLearningSummary(next,a,[1]).completed,0);assert.equal(studentLearningSummary(next,a,[1]).quiz.answered,0);
 const item=artifactsFor(next,a).find(a=>a.kind==='自测题');next=updateStudioProgress(next,a,item.id,{answers:Object.fromEntries(item.studio.quiz.map((q,i)=>[i,q.answer]))});
 assert.equal(studentLearningSummary(next,a,[1]).quiz.correct,item.studio.quiz.length);assert.equal(studentLearningSummary(next,a,[1]).completed,1);
 next=recordCourseChat(next,a,{courseId:1,q:'学习问题',mode:'课后复习',sources:[material]});
 next={...next,personal:{...next.personal,[a.id]:{...next.personal[a.id],ledger:[{id:Date.now()+10,courseId:1,classId:course.classId,amount:-1,reason:'智能体对话：'+course.assistantName},...next.personal[a.id].ledger]}}};
 assert.equal(studyEvidence(next,a,a.id,1).questions,2);assert.equal(studyEvidence(next,t1,a.id,1).completed,1);
 assert.equal(studyEvidence(next,t2,a.id,1).questions,0);assert.equal(studyEvidence(next,b,a.id,1).attempts.length,0);
});

import {saveAvatarProfile,saveSoul,ownAvatar,defaultSoul,saveAvatarCapabilities,mountedKnowledge,testAvatar,createAvatarShare,avatarShares,claimAvatarShare,shareAccess,revokeAvatarShare,removePersonalAvatar} from '../src/personal-avatar.ts';
test('personal avatar creates main and secondary avatars with structured soul and controlled memory',()=>{
 let {s,a,b,c,t1}=setup();assert.equal(saveAvatarProfile(s,activeUser(s,'A001'),{name:'越权',intro:'',visibility:'仅自己'}),s);
 s=saveAvatarProfile(s,c,{name:'首个分身',intro:'学习助手',visibility:'仅自己'});const id=s.personal[c.id].avatars[0].id;assert.equal(ownAvatar(s,c,id).values,defaultSoul.values);assert.equal(memorySettings(s,c).enabled,false);
 s=saveAvatarProfile(s,c,{name:'第二分身',intro:'',visibility:'仅自己'});const second=s.personal[c.id].avatars[1].id;assert.equal(s.personal[c.id].avatars[0].id,id);assert.equal(removePersonalAvatar(s,c,id),s);
 assert.equal(saveSoul(s,b,id,defaultSoul),s);s=saveSoul(s,c,id,{...defaultSoul,style:'严谨简洁'});assert.ok(testAvatar(s,c,id,'测试问题').answer.includes('严谨简洁'));
 s=saveAvatarCapabilities(s,c,id,[],[second]);assert.equal(saveAvatarCapabilities(s,c,second,[],[id]),s);
 assert.equal(saveAvatarCapabilities(s,c,id,['无效库'],[]),s);
 s=saveAvatarProfile(s,c,{id:second,name:'第二分身',intro:'',visibility:'授权访问'});s=createAvatarShare(s,c,second,{expiresAt:new Date(Date.now()+86400000).toISOString(),limit:1,permission:'浏览'});const t=avatarShares(s,c,second)[0];assert.ok(shareAccess(s,c.id,second,t.id,a.id));assert.equal(shareAccess(s,c.id,second,t.id,a.id,'对话'),undefined);
 s=claimAvatarShare(s,c.id,second,t.id,a.id);assert.equal(claimAvatarShare(s,c.id,second,t.id,a.id),s);assert.equal(shareAccess(s,c.id,second,t.id,b.id),undefined);
 assert.equal(publicProfile(s,{ownerId:c.id,avatarId:second,ticket:t.id}),null);assert.ok(publicProfile(s,{ownerId:c.id,avatarId:second,ticket:t.id},a.id));
 s=revokeAvatarShare(s,c,second,t.id);assert.equal(shareAccess(s,c.id,second,t.id,a.id),undefined);
 s=removePersonalAvatar(s,c,second);assert.equal(ownAvatar(s,c,second),undefined);assert.deepEqual(ownAvatar(s,c,id).childAgentIds,[]);
});
test('avatar capability tests read only owned mounted and enabled knowledge and memory',()=>{
 let {s,a,b}=setup();s=saveKnowledge(s,a,{name:'我的资料',intro:''});const k=knowledgeFor(s,a)[0];s=addKnowledgeEntry(s,a,k.id,{sourceType:'手工文本',title:'验证词',content:'验证词的真实原文'});
 assert.equal(mountedKnowledge(s,a,101).length,0);s=saveAvatarCapabilities(s,a,101,[k.id],[]);assert.equal(mountedKnowledge(s,a,101).length,1);assert.equal(testAvatar(s,a,101,'验证词').hits.length,1);assert.equal(testAvatar(s,b,101,'验证词'),undefined);
 s=saveAvatarCapabilities(s,a,101,[],[]);assert.equal(testAvatar(s,a,101,'验证词').hits.length,0);assert.equal(knowledgeFor(s,a).length,1);
});

test('removing a secondary avatar clears only its platform skill bindings',()=>{
 let {s,a}=setup();
 const first=s.personal[a.id].avatars[0].id;
 s=saveAvatarProfile(s,a,{name:'第二分身',intro:'',visibility:'仅自己'});
 const second=s.personal[a.id].avatars.at(-1).id;
 s=bindSkill(s,a,'builtin-outline',first,true);
 s=bindSkill(s,a,'builtin-outline',second,true);
 assert.ok(skillsFor(s,a).find(k=>k.id==='builtin-outline').avatarIds.includes(second));
 s=removePersonalAvatar(s,a,second);
 assert.deepEqual(skillsFor(s,a).find(k=>k.id==='builtin-outline').avatarIds,[first]);
 assert.deepEqual(s.personal[a.id].skillBindings['builtin-outline'],[first]);
});

import {roomsFor,createRoom,sendRoomMessage,editRoom,setRoomAgents,setRoomRole,homeRoomFor} from '../src/discussion-rooms.ts';
test('shared group uses a single ID for home and group, legacy history survives, same-class members and revocation are checked',()=>{
 let {s,a,b,c,t1,admin}=setup();s=publishTestCourse(s,t1,[1]);const platform=[];
 const cls=s.classes.find(c=>c.id==='C01');const peer=s.users.find(u=>u.id!==a.id&&cls.studentIds.includes(u.id)&&u.role==='学生端');
 assert.ok(peer);const created=createRoom(s,a,platform,{name:'同班讨论',courseId:1,studentIds:[peer.id],agentIds:['personal-101','course-assistant-1']});assert.ok(created.id);s=created.store;
 assert.equal(roomsFor(s,b,platform).some(r=>r.id===created.id),false);assert.ok(roomsFor(s,peer,platform).some(r=>r.id===created.id));
 s=sendRoomMessage(s,a,platform,created.id,'首页消息');s=sendRoomMessage(s,peer,platform,created.id,'群聊消息');
 assert.deepEqual(roomsFor(s,a,platform).find(r=>r.id===created.id).messages.map(m=>m.q),['首页消息','群聊消息']);
 assert.equal(sendRoomMessage(s,b,platform,created.id,'越权'),s);assert.equal(editRoom(s,peer,platform,created.id,{name:'越权',studentIds:[],roles:{}}),s);
 s=setRoomRole(s,a,platform,created.id,'user:'+peer.id,'资料整理');assert.equal(roomsFor(s,peer,platform).find(r=>r.id===created.id).people.find(p=>p.id===peer.id).role,'资料整理');
 s=editRoom(s,a,platform,created.id,{name:'讨论调整',studentIds:[],roles:{}});assert.equal(roomsFor(s,peer,platform).some(r=>r.id===created.id),false);assert.equal(sendRoomMessage(s,peer,platform,created.id,'撤权后'),s);
 const legacy={id:'legacy-room',memberIds:['personal-101','course-assistant-1'],createdAt:new Date().toISOString(),messages:[{q:'旧消息',time:new Date().toISOString()}]};
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],agentGroups:[legacy]}}};
 assert.equal(roomsFor(s,a,platform).find(r=>r.id==='legacy-room').messages[0].q,'旧消息');s=sendRoomMessage(s,a,platform,'legacy-room','新消息');
 assert.equal(roomsFor(s,a,platform).filter(r=>r.id==='legacy-room').length,1);assert.deepEqual(roomsFor(s,a,platform).find(r=>r.id==='legacy-room').messages.map(m=>m.q),['旧消息','新消息']);
});
test('teacher group is visible to assigned students, tracks membership and does not expose removed group messages',()=>{
 let {s,a,b,t1}=setup();const cls=s.classes.find(c=>c.id==='C01'),ids=cls.studentIds.filter(id=>s.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'));assert.ok(ids.includes(a.id));
 s=saveStudentGroup(s,t1,{classId:cls.id,name:'教师授权讨论',studentIds:ids});const group=s.studentGroups.find(g=>g.name==='教师授权讨论');assert.ok(group);
 const id='class:'+group.id;assert.ok(roomsFor(s,a,[]).some(r=>r.id===id));assert.equal(roomsFor(s,b,[]).some(r=>r.id===id),false);
 s=sendRoomMessage(s,a,[],id,'小组讨论');assert.equal(roomsFor(s,a,[]).find(r=>r.id===id).messages.length,1);
 s=removeStudentGroup(s,t1,cls.id,group.id);assert.equal(roomsFor(s,a,[]).some(r=>r.id===id),false);assert.equal(sendRoomMessage(s,a,[],id,'撤销后'),s);
});

test('empty quiz bank uses authorized real course outline without inventing knowledge mastery',()=>{
 const {s,a,b}=setup(),c=s.courses.find(c=>c.id===1),next={...s,quizQuestions:[],quizAttempts:[]};
 const result=studentLearningSummary(next,a,[1]);assert.equal(result.quiz.answered,0);assert.equal(result.quiz.correct,0);assert.equal(result.knowledge.length>0,true);
 assert.ok(result.knowledge.every(p=>p.kind==='章节'&&p.total===0&&p.correct===0&&c.materials.includes(p.material)));
 assert.equal(studentLearningSummary(next,b,[1]).knowledge.length,0);
 assert.ok(studentLearningSummary(next,a,[3]).knowledge.every(p=>p.courseId===3));
});

import {navigation,parseRoute,pagesFor,routeHash} from '../src/navigation.ts';
import {resourceKindByPage,resourceLabel} from '../src/agent-directory.ts';
test('resource plaza preserves ten student modules and private knowledge and skills',()=>{
 assert.equal(navigation['学生端'].length,10);assert.equal(navigation['教师端'].length,8);
 assert.deepEqual(navigation['学生端'].find(g=>g.title==='资源广场').pages.map(p=>p.title),['资源广场']);
 assert.ok(navigation['学生端'].find(g=>g.title==='我的资源').pages.some(p=>p.title==='知识库'));
 assert.ok(navigation['学生端'].find(g=>g.title==='我的资源').pages.some(p=>p.title==='技能库'));
 for(const role of ['学生端','教师端']){assert.equal(parseRoute('#/'+encodeURIComponent(role)+'/'+encodeURIComponent('智能体广场')).page,'资源广场');for(const page of Object.keys(resourceKindByPage)){assert.equal(parseRoute(routeHash(role,page)).page,'资源广场');assert.ok(pagesFor(role).some(p=>p.title==='资源广场'));assert.equal(resourceLabel(resourceKindByPage[page]),page)}}
});

import {submitAssignmentItems,gradeAssignmentItems,assignmentMistakes} from '../src/assignment-items.ts';
test('structured assignment requires per-question answers and scores, protects unpublished grades and authorized reference answers',()=>{
 let {s,a,b,t1,t2}=setup();const questions=[{question:'第一题',max:40,referenceAnswer:'答案甲'},{question:'第二题',max:60,referenceAnswer:'答案乙',explanation:'解析'}];
 assert.equal(publishAssignment(s,t1,1,'无效总分','',{questions:[{question:'错误',max:99}]}),s);
 s=publishAssignment(s,t1,1,'逐题测验','',{kind:'测验',questions});const w=s.works.find(w=>w.studentId===a.id&&w.title==='逐题测验'),[one,two]=w.items;
 assert.equal(scopedState(s,a).works.find(x=>x.id===w.id).items[1].referenceAnswer,undefined);
 const answers={[one.id]:'我的答案甲',[two.id]:'我的答案乙'};
 assert.equal(submitAssignmentItems(s,b,w.id,answers),s);assert.equal(submitAssignmentItems(s,a,w.id,{[one.id]:'未答完整'}),s);
 assert.equal(updateScoped(s,a,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,answer:'绕过',status:'待批阅'}:x)})).works.find(x=>x.id===w.id).status,'待提交');
 s=submitAssignmentItems(s,a,w.id,answers);
 const grades={[one.id]:{awarded:40,comment:'',releaseAnswer:false},[two.id]:{awarded:48,comment:'缺少案例',releaseAnswer:true}};
 assert.equal(gradeAssignmentItems(s,t2,w.id,grades,''),s);
 assert.equal(gradeAssignmentItems(s,t1,w.id,{...grades,[two.id]:{awarded:48,comment:'',releaseAnswer:true}},''),s);
 s=gradeAssignmentItems(s,t1,w.id,grades,'加强练习');let v=scopedState(s,a).works.find(x=>x.id===w.id);assert.equal(v.items[1].awarded,undefined);assert.equal(v.items[1].referenceAnswer,undefined);assert.equal(assignmentMistakes(scopedState(s,a).works).length,0);
 s=updateScoped(s,t1,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,status:'已发布'}:x)}));v=scopedState(s,a).works.find(x=>x.id===w.id);assert.equal(v.score,88);assert.equal(v.items[0].referenceAnswer,undefined);assert.equal(v.items[1].referenceAnswer,'答案乙');assert.equal(assignmentMistakes(scopedState(s,a).works).length,1);assert.equal(assignmentMistakes(scopedState(s,b).works).length,0);
});

import {snapshotQuestions,validItemAnswer,formatItemAnswer} from '../src/assignment-items.ts';
import {readAnswerDraft,writeAnswerDraft,removeAnswerDraft} from '../src/assignment-drafts.ts';
test('100 question paper, mixed types, per-student draft isolation, mark persistence and submission lock',()=>{
 let {s,a,b,t1}=setup();const c=s.courses.find(c=>c.id===1);
 const questions=Array.from({length:100},(_,i)=>({question:'试题 '+(i+1),max:1,type:i===0?'多选题':i===1?'判断题':i===2?'填空题':'简答题',options:i===0?['甲','乙','丙']:undefined}));
 assert.equal(snapshotQuestions(s,c,questions).length,100);
 s=publishAssignment(s,t1,1,'百题测验','',{questions});const w=s.works.find(w=>w.studentId===a.id&&w.title==='百题测验'),[first,second,third]=w.items;
 assert.equal(validItemAnswer(first,'["甲","乙"]'),true);assert.equal(validItemAnswer(first,'["甲","无效"]'),false);assert.equal(validItemAnswer(first,'[]'),false);assert.equal(formatItemAnswer(first,'["甲","乙"]'),'甲、乙');assert.equal(validItemAnswer(second,'正确'),true);assert.equal(validItemAnswer(third,'填空内容'),true);
 const map=new Map(),storage={getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const draft={['answer:'+first.id]:'["甲","乙"]',['mark:'+first.id]:'true',__current:'99',unrelated:'private'};
 assert.ok(writeAnswerDraft(storage,a.id,w,draft));assert.deepEqual(readAnswerDraft(storage,a.id,w),{['answer:'+first.id]:'["甲","乙"]',['mark:'+first.id]:'true',__current:'99'});assert.deepEqual(readAnswerDraft(storage,b.id,w),{});assert.equal(writeAnswerDraft(storage,b.id,w,draft),false);
 assert.equal(submitAssignmentItems(s,a,w.id,{[first.id]:'["甲"]'}),s);
 const all=Object.fromEntries(w.items.map((q,i)=>[q.id,i===0?'["甲","乙"]':i===1?'正确':'作答']));s=submitAssignmentItems(s,a,w.id,all);assert.equal(s.works.find(x=>x.id===w.id).status,'待批阅');assert.equal(submitAssignmentItems(s,a,w.id,all),s);assert.deepEqual(readAnswerDraft(storage,a.id,s.works.find(x=>x.id===w.id)),{});
 removeAnswerDraft(storage,a.id,w);assert.deepEqual(readAnswerDraft(storage,a.id,w),{});
});

import {knowledgeAvatarIds,addKnowledgeDocument,knowledgeEntryAllowed,knowledgeSegments,recordKnowledgeHits,addNoteToAvatarKnowledge} from '../src/personal-knowledge.ts';
test('independent knowledge without avatars, multiple mounts, legacy compatibility, source revocation and deletion cleanup',()=>{
 let {s,a,b,c}=setup();
 s=saveKnowledge(s,c,{name:'无分身资料库',intro:''});const standalone=knowledgeFor(s,c)[0];assert.ok(standalone);assert.deepEqual(knowledgeAvatarIds(s,c,standalone.id),[]);
 s=addKnowledgeEntry(s,c,standalone.id,{sourceType:'手工文本',title:'私人资料',content:'独立资料内容'});assert.equal(searchKnowledge(s,c,standalone.id,'独立').length,1);assert.equal(searchKnowledge(s,a,standalone.id,'独立').length,0);
 s=saveKnowledge(s,a,{name:'课程知识',intro:''});const k=knowledgeFor(s,a)[0];s=saveKnowledge(s,a,{name:'第二知识库',intro:''});const k2=knowledgeFor(s,a)[0];
 s=saveAvatarProfile(s,a,{name:'第二分身',intro:'',visibility:'仅自己'});const second=s.personal[a.id].avatars.at(-1).id;
 s=saveAvatarCapabilities(s,a,101,[k.id,k2.id],[]);s=saveAvatarCapabilities(s,a,second,[k.id],[]);assert.deepEqual(knowledgeAvatarIds(s,a,k.id),[101,second]);
 const course=s.courses.find(x=>x.id===1),name=course.materials[0],asset=course.materialAssets[name];
 const input={title:name,sections:[{label:'第一页',text:'资料原文'.repeat(500)}],asset,size:1000,fileType:'pdf',courseId:1,material:name};
 assert.equal(addKnowledgeDocument(s,b,k.id,input),s);s=addKnowledgeDocument(s,a,k.id,input);const e=knowledgeFor(s,a).find(x=>x.id===k.id).entries[0];assert.ok(knowledgeSegments(e).length>1);
 s=recordKnowledgeHits(s,a,k.id,'资料原文');assert.equal(knowledgeFor(s,a).find(x=>x.id===k.id).entries[0].hitCount,1);
 const revoked={...s,courses:s.courses.map(x=>x.id===1?{...x,materialAssets:{...x.materialAssets,[name]:{...asset,id:'replacement'}}}:x)};
 assert.equal(knowledgeEntryAllowed(revoked,a,k.id,e.id),false);assert.equal(searchKnowledge(revoked,a,k.id,'资料原文').length,0);
 s=removePersonalAvatar(s,a,second);assert.equal(knowledgeFor(s,a).length,2);assert.equal(searchKnowledge(s,a,k.id,'资料原文').length,1);
 s=removeKnowledge(s,a,k.id);assert.deepEqual(mountedKnowledge(s,a,101).map(x=>x.id),[k2.id]);assert.ok(s.audits.some(x=>x.action.includes('删除知识库')));
 const p=s.personal[a.id];const legacy={...k2,id:'legacy-kb',avatarId:101};s={...s,personal:{...s.personal,[a.id]:{...p,knowledgeBases:[legacy,...p.knowledgeBases],avatars:p.avatars.map(x=>({...x,knowledgeIds:undefined}))}}};assert.deepEqual(knowledgeAvatarIds(s,a,legacy.id),[101]);assert.equal(mountedKnowledge(s,a,101).some(x=>x.id===legacy.id),true);
});

import {avatarVisibilityOptions,avatarVisibilityLabel,canUsePrivateAvatarContext} from '../src/personal-avatar.ts';
test('avatar visibility labels preserve persisted values, share profiles never expose private context',()=>{
 let {s,a,b}=setup();
 assert.deepEqual(avatarVisibilityOptions.map(o=>o.label),['仅自己可用','授权用户可用','历史公开主页']);
 assert.equal(avatarVisibilityLabel('授权访问'),'授权用户可用');
 const profile={id:101,name:'甲的学习伙伴',intro:'公开简介',visibility:'授权访问'};
 s=saveAvatarProfile(s,a,profile);
 s=saveSoul(s,a,101,{...defaultSoul,identity:'不得展示的内部身份'});
 s=saveKnowledge(s,a,{name:'私人资料库',intro:''});const k=knowledgeFor(s,a)[0];
 s=addKnowledgeEntry(s,a,k.id,{sourceType:'手工文本',title:'私人资料',content:'私域测试关键词'});
 s=saveAvatarCapabilities(s,a,101,[k.id],[]);
 assert.equal(directoryFor(s,b,[]).some(d=>d.avatarId===101&&d.ownerId===a.id),false);
 assert.equal(publicProfile(s,{ownerId:a.id,avatarId:101}),null);
 s=createAvatarShare(s,a,101,{expiresAt:new Date(Date.now()+86400000).toISOString(),limit:1,permission:'浏览与对话'});const t=avatarShares(s,a,101)[0];
 const grant=shareAccess(s,a.id,101,t.id,b.id,'对话');assert.ok(grant);assert.deepEqual(Object.keys(grant.avatar).sort(),['consultation','id','intro','name']);assert.equal(grant.avatar.knowledgeIds,undefined);
 assert.equal(canUsePrivateAvatarContext(s,b,a.id,101),false);assert.equal(testAvatar(s,b,101,'私域测试关键词'),undefined);assert.equal(canUsePrivateAvatarContext(s,a,a.id,101),true);assert.ok(testAvatar(s,a,101,'私域测试关键词').hits.length);
 assert.equal(saveAvatarProfile(s,a,{...profile,visibility:'公开'}),s);s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],avatars:s.personal[a.id].avatars.map(x=>x.id===101?{...x,visibility:'公开'}:x)}}};assert.equal(directoryFor(s,b,[]).some(d=>d.avatarId===101&&d.ownerId===a.id),false);assert.equal(publicProfile(s,{ownerId:a.id,avatarId:101}).name,profile.name);assert.equal(canUsePrivateAvatarContext(s,b,a.id,101),false);
 s=saveAvatarProfile(s,a,{...profile,visibility:'仅自己'});assert.equal(publicProfile(s,{ownerId:a.id,avatarId:101}),null);assert.equal(shareAccess(s,a.id,101,t.id,b.id),undefined);assert.equal(directoryFor(s,b,[]).some(d=>d.ownerId===a.id&&d.avatarId===101),false);
});

import {setAvatarConsultation,saveAllAvatarCapabilities} from '../src/personal-avatar.ts';
test('legacy consultation toggle does not reopen avatar consultation',()=>{
 const {s,a,b}=setup(),route={ownerId:a.id,avatarId:101};
 assert.equal(setAvatarConsultation(s,b,101,true),s);
 const published=updateScoped(s,a,d=>({...d,avatars:d.avatars.map(x=>({...x,visibility:'公开'}))}));
 const toggled=setAvatarConsultation(published,a,101,true);
 assert.equal(publicProfile(toggled,route).consultation,false);
 assert.ok(createLead(toggled,route,{requestId:'x',name:'测试',contactType:'电子邮箱',contact:'test@example.com',need:'咨询',consent:true}).error);
});
test('save capabilities as a unit with invalid selections rejected and no partial writes',()=>{
 let {s,a,b}=setup();s=saveKnowledge(s,a,{name:'能力资源',intro:''});const k=knowledgeFor(s,a)[0];
 assert.equal(saveAllAvatarCapabilities(s,a,101,[k.id],[],['invalid-skill'],true),s);
 const next=saveAllAvatarCapabilities(s,a,101,[k.id],[],[],true);assert.notEqual(next,s);assert.equal(mountedKnowledge(next,a,101)[0].id,k.id);assert.ok(!memorySettings(next,a).disabledAvatarIds.includes(101));assert.equal(saveAllAvatarCapabilities(next,b,101,[k.id],[],[],true),next);
});

import {avatarShareStatus} from '../src/personal-avatar.ts';
test('avatar share status, quota, owner preview and revocation use the same rules',()=>{
 let {s,a,b}=setup();s=saveAvatarProfile(s,a,{id:101,name:'授权验收',intro:'',visibility:'授权访问'});
 s=createAvatarShare(s,a,101,{expiresAt:new Date(Date.now()+86400000).toISOString(),limit:1,permission:'浏览'});const t=avatarShares(s,a,101)[0];
 assert.equal(avatarShareStatus(t),'有效');assert.equal(claimAvatarShare(s,a.id,101,t.id,a.id),s);
 s=claimAvatarShare(s,a.id,101,t.id,b.id);const full=avatarShares(s,a,101)[0];
 assert.equal(avatarShareStatus(full),'名额已满');assert.ok(shareAccess(s,a.id,101,t.id,b.id));assert.equal(claimAvatarShare(s,a.id,101,t.id,b.id),s);
 assert.ok(shareAccess(s,a.id,101,t.id,a.id));assert.equal(claimAvatarShare(s,a.id,101,t.id,a.id),s);
 assert.equal(avatarShareStatus(full,Date.parse(t.expiresAt)),'已过期');assert.equal(avatarShareStatus({...t,expiresAt:'invalid'}),'已过期');
 s=revokeAvatarShare(s,a,101,t.id);assert.equal(avatarShareStatus(avatarShares(s,a,101)[0]),'已撤销');assert.equal(shareAccess(s,a.id,101,t.id,b.id),undefined);
});
test('saving other capabilities preserves disabled skill bindings and global memory preference',()=>{
 let {s,a}=setup();const input={name:'配置回归技能',description:'',kind:'HTTPAPI',fields:[],outputSchema:'{"type":"object"}',config:'GET /example',avatarIds:[],enabled:true};
 s=saveSkill(s,a,input);const k=skillsFor(s,a).find(x=>x.name===input.name);assert.ok(k);
 s=bindSkill(s,a,k.id,101,true);s=saveSkill(s,a,{...input,id:k.id,enabled:false});
 s=setMemorySettings(s,a,true,101);s=setMemorySettings(s,a,false);
 const next=saveAllAvatarCapabilities(s,a,101,[],[],[],false);
 assert.notEqual(next,s);assert.ok(skillsFor(next,a).find(x=>x.id===k.id).avatarIds.includes(101));assert.equal(testSkillInput(next,a,k.id,'{}').ok,false);
 assert.equal(memorySettings(next,a).enabled,false);assert.ok(!memorySettings(next,a).disabledAvatarIds.includes(101));
 const resumed=setMemorySettings(next,a,true);assert.equal(memorySettings(resumed,a).enabled,true);assert.ok(!memorySettings(resumed,a).disabledAvatarIds.includes(101));
});

test('mixed child and agent skill calls reject cycles, deleted targets retain disabled skill records',()=>{
 let {s,a}=setup();s=saveAvatarProfile(s,a,{name:'协作目标',intro:'',visibility:'仅自己'});const second=s.personal[a.id].avatars.at(-1).id;
 s=saveAvatarProfile(s,a,{name:'第三分身',intro:'',visibility:'仅自己'});const third=s.personal[a.id].avatars.at(-1).id;
 const input={name:'调用目标',description:'',kind:'agent',fields:[],outputSchema:'{"type":"object"}',config:String(second),avatarIds:[],enabled:true};
 s=saveSkill(s,a,input);const k=skillsFor(s,a).find(x=>x.name===input.name);assert.ok(k);
 s=bindSkill(s,a,k.id,101,true);assert.ok(skillsFor(s,a).find(x=>x.id===k.id).avatarIds.includes(101));
 s=saveAvatarCapabilities(s,a,second,[],[third]);assert.equal(saveAvatarCapabilities(s,a,third,[],[101]),s);
 assert.equal(bindSkill(s,a,k.id,third,true),s);
 assert.equal(saveSkill(s,a,{...input,id:k.id,config:'101'}),s);
 const next=removePersonalAvatar(s,a,second);assert.notEqual(next,s);const retained=skillsFor(next,a).find(x=>x.id===k.id);assert.ok(retained);assert.equal(retained.enabled,false);
 assert.equal(bindSkill(next,a,k.id,101,true),next);assert.equal(testSkillInput(next,a,k.id,'{}').ok,false);
 assert.notEqual(saveAllAvatarCapabilities(next,a,101,[],[],[],false),next);
});

import {migrateDemoAssignments} from '../src/demo-assignments.ts';
test('only untouched demo assignments become six-question fixtures; preserve historical records and drafts',()=>{
 const {s,a,b,t1}=setup(),next=migrateDemoAssignments(s);
 assert.equal(next.works.length,s.works.length);
 assert.ok(next.works.filter(w=>w.studentId==='S001').every(w=>w.items.length===6&&w.items.reduce((sum,q)=>sum+q.max,0)===100));
 const pending=next.works.find(w=>w.id===1),grade=next.works.find(w=>w.id===4);
 assert.equal(pending.status,'待提交');assert.equal(pending.items.every(q=>q.answer===undefined&&q.awarded===undefined),true);
 assert.equal(grade.score,55);assert.equal(grade.items.reduce((sum,q)=>sum+q.awarded,0),55);
 assert.equal(assignmentMistakes(scopedState(next,a).works).length,3);
 assert.equal(assignmentMistakes(scopedState(next,b).works).length,0);
 assert.equal(scopedState(next,a).works.find(w=>w.id===1).items[0].referenceAnswer,undefined);
 assert.ok(scopedState(next,t1).works.find(w=>w.id===1).items[0].referenceAnswer);
 assert.equal(migrateDemoAssignments(next),next);
 const old=s.works.find(w=>w.id===1),data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 assert.ok(writeAnswerDraft(storage,a.id,old,{answer:'真实草稿','mark:legacy':'true'}));
 assert.equal(migrateDemoAssignments(s,storage).works.find(w=>w.id===1),old);
 assert.equal(readAnswerDraft(storage,a.id,old).answer,'真实草稿');
 const changed={...s,works:s.works.map(w=>w.id===4?{...w,comment:'实际教师修改'}:w)};
 assert.equal(migrateDemoAssignments(changed).works.find(w=>w.id===4),changed.works.find(w=>w.id===4));
 const prefixed={...s,works:s.works.map(w=>w.id===4?{...w,answer:'【演示】 '+w.answer}:w)};
 assert.equal(migrateDemoAssignments(prefixed).works.find(w=>w.id===4).items.length,6);
});

import {sceneFor,learningScenes} from '../src/learning-scenes.ts';
test('five learning scenes expose distinct guidance, prompts and real task entry types',()=>{
 const modes=['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'];
 assert.deepEqual(Object.keys(learningScenes),modes);
 for(const mode of modes){const s=sceneFor({},mode);assert.equal(s.actions.length,3);assert.ok(s.guidance);assert.match(s.placeholder,new RegExp(mode));}
 assert.equal(sceneFor({sceneGuidance:{课前预习:'教师定制预习要求'}},'课前预习').guidance,'教师定制预习要求');
 assert.equal(sceneFor({},'无效场景').placeholder,sceneFor({},'课堂答疑').placeholder);
 assert.equal(sceneFor({},'课后复习').actions[2].kind,'quiz');assert.equal(sceneFor({},'考前冲刺').actions[1].kind,'wrong');assert.equal(sceneFor({},'作业辅导').actions[0].kind,'assignment');
});

import {reviewRows,saveReviewProgress} from '../src/study-review.ts';
test('formal deductions retain historical score and review progress is independent of mastery',()=>{
 const {s,a,b,t1,t2}=setup();let next=migrateDemoAssignments(s);
 const rows=reviewRows(next,a,a.id,[1]);assert.equal(rows.length,3);assert.ok(rows.every(r=>r.status==='待复习'));
 assert.equal(reviewRows(next,b,a.id,[1]).length,0);assert.equal(reviewRows(next,t2,a.id,[1]).length,0);assert.equal(reviewRows(next,t1,a.id,[1]).length,3);
 const r=rows[0],original=next.works;assert.equal(saveReviewProgress(next,b,r.id,'start'),next);assert.equal(saveReviewProgress(next,a,r.id,'finish'),next);
 next=saveReviewProgress(next,a,r.id,'start','2026-12-17T08:00:00Z');
 assert.equal(reviewRows(next,a,a.id,[1]).find(x=>x.id===r.id).status,'复习中');
 next=saveReviewProgress(next,a,r.id,'finish','2026-12-17T08:01:00Z');
 assert.equal(reviewRows(next,a,a.id,[1]).find(x=>x.id===r.id).status,r.testIds.length?'待自测验证':'已完成复习');
 assert.equal(next.works,original);assert.equal(next.works.find(w=>w.id===4).score,55);
});
test('self-test corrections retain history and renewed wrong answers reopen review',()=>{
 let {s,a,t1}=setup();const q=teacherQuestions(s,t1,1)[0];
 const wrong=(q.correct+1)%q.options.length;
 s=submitQuiz(s,a,1,q.id,q.version,wrong,'review-wrong');
 s={...s,quizAttempts:s.quizAttempts.map(x=>({...x,createdAt:'2026-12-17T08:00:00Z'}))};
 const row=reviewRows(s,a,a.id,[1]).find(r=>r.quizId===q.id);assert.ok(row);assert.equal(row.status,'待复习');
 s=saveReviewProgress(s,a,row.id,'start','2026-12-17T08:01:00Z');
 s=saveReviewProgress(s,a,row.id,'finish','2026-12-17T08:01:30Z');assert.equal(reviewRows(s,a,a.id,[1]).find(x=>x.id===row.id).status,'待自测验证');
 s=submitQuiz(s,a,1,q.id,q.version,q.correct,'review-correct');
 s={...s,quizAttempts:s.quizAttempts.map(x=>x.id==='review-correct'?{...x,createdAt:'2026-12-17T08:02:00Z'}:x)};
 assert.equal(reviewRows(s,a,a.id,[1]).find(x=>x.id===row.id).status,'已通过自测');
 s=submitQuiz(s,a,1,q.id,q.version,wrong,'review-wrong-again');
 s={...s,quizAttempts:s.quizAttempts.map(x=>x.id==='review-wrong-again'?{...x,createdAt:'2026-12-17T08:03:00Z'}:x)};
 assert.equal(reviewRows(s,a,a.id,[1]).find(x=>x.id===row.id).status,'待复习');
});

test('studio correction retains original wrong attempt and records verification without changing grades',()=>{
 const {s,a,t1}=setup(),course=s.courses.find(c=>c.id===1),material=course.materials[0],asset=course.materialAssets[material];
 let next=createStudioTasks(s,a,{courseId:1,kinds:['自测题'],materials:[material],mode:'课后复习',goal:'',difficulty:'基础',batchId:'studio-review-history'});
 const task=studioTasksFor(next,a)[0];next=startStudioTask(next,a,task.id);next=completeStudioTask(next,a,task.id,deriveStudioOutput(task,[{name:material,assetId:asset.id,sections:[{label:'第 1 页',text:'Artificial intelligence studies reasoning and learning.'}]}]));
 const item=artifactsFor(next,a).find(a=>a.kind==='自测题'),q=item.studio.quiz[0],wrong=q.options.find(v=>v!==q.answer);assert.ok(wrong);
 next=updateStudioProgress(next,a,item.id,{answers:{0:wrong}});
 const row=reviewRows(next,a,a.id,[1]).find(r=>r.studioArtifactId===item.id);assert.ok(row);assert.equal(row.status,'待复习');
 const works=next.works;
 next=updateStudioProgress(next,a,item.id,{answers:{0:q.answer}});
 assert.equal(reviewRows(next,a,a.id,[1]).find(r=>r.id===row.id).status,'已通过自测');
 assert.equal(studyEvidence(next,t1,a.id,1).attempts.filter(r=>r.questionId===row.quizId).length,2);
 assert.equal(next.works,works);
});
test('focused studio retest records only the selected question and preserves other answers',()=>{
 const {s,a}=setup(),course=s.courses.find(c=>c.id===1),material=course.materials[0],asset=course.materialAssets[material];
 let next=createStudioTasks(s,a,{courseId:1,kinds:['自测题'],materials:[material],mode:'课后复习',goal:'',difficulty:'基础',batchId:'focused-partial-history'});
 const task=studioTasksFor(next,a)[0];next=startStudioTask(next,a,task.id);
 const output=deriveStudioOutput(task,[{name:material,assetId:asset.id,sections:[{label:'第 1 页',text:'Artificial intelligence studies reasoning and learning.'}]}]);
 const first=output.quiz[0];output.quiz=[first,{...first,question:'第二题'}];
 next=completeStudioTask(next,a,task.id,output);const item=artifactsFor(next,a).find(x=>x.taskId===task.id);
 const wrong=first.options.find(x=>x!==first.answer);
 next=updateStudioProgress(next,a,item.id,{answers:{0:wrong,1:first.answer}});
 next=updateStudioProgress(next,a,item.id,{answers:{0:first.answer},partial:true});
 const progress=artifactsFor(next,a).find(x=>x.id===item.id).studyProgress;
 assert.deepEqual(progress.answers,{0:first.answer,1:first.answer});
 assert.deepEqual(progress.quizHistory.at(-1).answers,{0:first.answer});
 const evidence=studyEvidence(next,a,a.id,1).attempts.filter(x=>x.questionId.startsWith('studio:'+item.id+':'));
 assert.equal(evidence.filter(x=>x.questionId.endsWith(':0')).length,2);
 assert.equal(evidence.filter(x=>x.questionId.endsWith(':1')).length,1);
});

test('disabled or revised teacher quiz cannot serve as the original version retest',()=>{
 let {s,a,t1}=setup();const q=teacherQuestions(s,t1,1)[0];s=submitQuiz(s,a,1,q.id,q.version,(q.correct+1)%q.options.length,'original-version-wrong');
 const row=reviewRows(s,a,a.id,[1]).find(r=>r.quizId===q.id);assert.deepEqual(row.testIds,[q.id]);
 s=saveQuestion(s,t1,1,{...q,enabled:false});assert.equal(reviewRows(s,a,a.id,[1]).find(r=>r.id===row.id).testIds.length,0);
 assert.equal(submitQuiz(s,a,1,q.id,q.version,q.correct,'stale-version'),s);
});

test('course answer note snapshot is exact, private, nonduplicating and bound to authorized sources',()=>{
 let {s,a,b}=setup();const course=s.courses.find(c=>c.id===1),material=course.materials[0];
 s=recordCourseChat(s,a,{courseId:1,q:'学习方法',mode:'课堂答疑',sources:[material]});
 const chat=visibleCourseChats(s,a,1).at(-1);
 assert.ok(chat);assert.equal(saveCourseChatNote(s,b,1,chat.time),s);
 s=saveCourseChatNote(s,a,1,chat.time);const n=notesFor(s,a)[0];
 assert.equal(n.content,chat.a);assert.deepEqual(n.chatSnapshot,chat);assert.deepEqual(n.sourceMaterials,[material]);
 assert.equal(n.material,chat.documentRef?.material);assert.equal(saveCourseChatNote(s,a,1,chat.time),s);
 assert.equal(saveLearningNote(s,a,{id:n.id,title:n.title,content:n.content}),s);
 const revoked={...s,courses:s.courses.map(c=>c.id===1?{...c,materials:[]}:c)};
 assert.equal(noteSourceAllowed(revoked,a,n),false);assert.equal(notesFor(revoked,a)[0].content,n.content);
});
test('unlinked personal notes require no course, remain private and are not automatically indexed',()=>{
 let {s,a,b}=setup();s=saveLearningNote(s,a,{title:'自主学习',content:'个人学习方法'});
 const n=notesFor(s,a)[0];assert.equal(n.courseId,undefined);assert.equal(noteSourceAllowed(s,a,n),true);
 assert.equal(notesFor(s,b).some(x=>x.id===n.id),false);assert.equal(knowledgeFor(s,a).length,0);
});

test('personal agent notes preserve actual message and block unverifiable source reuse',()=>{
 let {s,a,b}=setup();const id='personal-101';
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],agentChats:{[id]:[{q:'个人学习问题',a:'实际回答',agentName:'学习伙伴',reusable:true},{q:'历史问题',a:'历史回答'},{q:'受限来源',a:'命中授权记忆',reusable:false}]}}}};
 assert.equal(saveAgentChatNote(s,b,id,0),s);
 s=saveAgentChatNote(s,a,id,0);let n=notesFor(s,a)[0];
 assert.equal(n.courseId,undefined);assert.equal(n.content,'实际回答');assert.equal(n.agentSnapshot.agentName,'学习伙伴');assert.equal(noteAgentOriginalAllowed(s,a,n),true);assert.equal(noteSourceAllowed(s,a,n),true);assert.equal(saveAgentChatNote(s,a,id,0),s);
 s=saveAgentChatNote(s,a,id,1);n=notesFor(s,a)[0];assert.equal(noteAgentOriginalAllowed(s,a,n),true);assert.equal(noteSourceAllowed(s,a,n),false);
 s=saveAgentChatNote(s,a,id,2);n=notesFor(s,a)[0];assert.equal(noteSourceAllowed(s,a,n),false);assert.equal(noteAgentOriginalAllowed(s,b,n),false);
});

test('explicit note grant remains limited to chosen avatar after base is shared',()=>{
 let {s,a,b}=setup();s=saveLearningNote(s,a,{title:'专属授权笔记',content:'唯一检索词'});
 const n=notesFor(s,a)[0];s=saveKnowledge(s,a,{name:'专属资料库',intro:''});const k=knowledgeFor(s,a)[0];
 assert.equal(addNoteToAvatarKnowledge(s,a,k.id,n.id,101),s);
 s=saveAvatarCapabilities(s,a,101,[k.id],[]);
 assert.equal(addNoteToAvatarKnowledge(s,b,k.id,n.id,101),s);
 assert.equal(addNoteToAvatarKnowledge(s,a,k.id,n.id,999),s);
 s=addNoteToAvatarKnowledge(s,a,k.id,n.id,101);
 assert.equal(knowledgeFor(s,a)[0].entries[0].targetAvatarId,101);
 assert.equal(addNoteToAvatarKnowledge(s,a,k.id,n.id,101),s);
 s=saveAvatarProfile(s,a,{name:'第二分身',intro:'',visibility:'仅自己'});
 const second=s.personal[a.id].avatars.at(-1).id;
 s=saveAvatarCapabilities(s,a,second,[k.id],[]);
 assert.equal(testAvatar(s,a,101,'唯一检索词').hits.length,1);
 assert.equal(testAvatar(s,a,second,'唯一检索词').hits.length,0);
 assert.equal(addNoteToAvatarKnowledge(s,a,k.id,n.id,second),s);
 s=removeLearningNote(s,a,n.id);assert.equal(testAvatar(s,a,101,'唯一检索词').hits.length,1);
});

test('multi-source notes retain every distinct textbook chapter across edits',()=>{
 let {s,a}=setup();const course=s.courses.find(c=>c.id===1),materials=course.materials.slice(0,2);
 s=saveLearningNote(s,a,{title:'两章总结',content:'综合知识点',courseId:1,origin:'Studio',sourceArtifactId:'fixture-multi-chapter',sourceMaterials:materials});
 const n=notesFor(s,a)[0];assert.equal(noteSections(n).length,2);
 assert.deepEqual(noteSections(n),materials.map(m=>course.materialOutline[m]));
 s=saveLearningNote(s,a,{id:n.id,title:n.title,content:'已编辑的总结',courseId:1});
 assert.deepEqual(noteSections(notesFor(s,a)[0]),noteSections(n));
 assert.deepEqual(noteSections({book:'旧教材',chapter:'旧章节'}),[{book:'旧教材',chapter:'旧章节'}]);
});

import {avatarMemoryEnabled,setAvatarMemoryEnabled,ensureMemorySession,finishMemorySession,editMemoryContent,setCourseMemoryEnabled,courseMemoryEnabled,addCourseLearningMemory,recallCourseMemory} from '../src/avatar-memory.ts';
test('per-avatar memory setting preserves legacy disabled effective permissions and session isolation',()=>{
 let {s,a,b}=setup();s=saveAvatarProfile(s,a,{name:'第二分身',intro:'学习助手',visibility:'仅自己'});const second=s.personal[a.id].avatars.at(-1).id;
 s=setMemorySettings(s,a,false);s=setAvatarMemoryEnabled(s,a,101,true);
 assert.equal(avatarMemoryEnabled(s,a,101),true);assert.equal(avatarMemoryEnabled(s,a,second),false);
 s=ensureMemorySession(s,a,101,'session-one');s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],agentChats:{'personal-101':[{q:'请记住：喜欢案例学习',a:'样例',sessionId:'session-one',memoryEligible:true},{q:'请记住：旧的未授权内容',a:'样例',sessionId:'session-one',memoryEligible:false},{q:'请记住：密码12345678',a:'样例',sessionId:'session-one',memoryEligible:true}]}}}};
 s=finishMemorySession(s,a,101,'session-two');const m=memoriesFor(s,a)[0];assert.equal(memoriesFor(s,a).length,1);assert.equal(m.source,'受控会话提取');assert.equal(m.content,'喜欢案例学习');
 assert.equal(recallMemory(s,a,101,'案例','session-two').length,1);assert.equal(recallMemory(s,a,second,'案例').length,0);assert.equal(memoriesFor(s,b).some(x=>x.id===m.id),false);
 assert.equal(editMemoryContent(s,b,m.id,'非法','非法'),s);s=editMemoryContent(s,a,m.id,m.title,'喜欢图示学习');assert.equal(recallMemory(s,a,101,'案例').length,0);assert.equal(recallMemory(s,a,101,'图示').length,1);
 s=setAvatarMemoryEnabled(s,a,101,false);assert.equal(recallMemory(s,a,101,'图示').length,0);s=removeMemory(s,a,m.id);assert.equal(memoriesFor(s,a).length,0);
});
test('course memory is explicitly enabled, evidence-scoped and deleted source cannot regenerate',()=>{
 let {s,a,b}=setup();assert.equal(courseMemoryEnabled(s,a,1),false);assert.equal(addCourseLearningMemory(s,a,1,'模型可靠性','attempt-one'),s);
 s=setCourseMemoryEnabled(s,a,1,true);s=addCourseLearningMemory(s,a,1,'模型可靠性','attempt-one');const m=memoriesFor(s,a)[0];assert.equal(m.courseId,1);assert.equal(m.source,'学习记录');
 assert.equal(recallCourseMemory(s,a,1).length,1);assert.equal(recallCourseMemory(s,a,3).length,0);assert.equal(recallCourseMemory(s,b,1).length,0);
 s=setAvatarMemoryEnabled(s,a,101,true);assert.equal(recallMemory(s,a,101,'模型可靠性').length,0);
 s=removeMemory(s,a,m.id);assert.equal(addCourseLearningMemory(s,a,1,'模型可靠性','attempt-one'),s);assert.equal(recallCourseMemory(s,a,1).length,0);
});

import {syncCourseLearningMemories,memoryEnginePreference,saveMemoryEnginePreference,memoryGovernanceRows,governMemory} from '../src/avatar-memory.ts';
test('learning memory stops recalling mastered points while retaining historical records and deleted evidence stays deleted',()=>{
 let {s,a}=setup();s=setCourseMemoryEnabled(s,a,1,true);
 s=syncCourseLearningMemories(s,a,1,[{point:'模型可靠性',ref:'one'},{point:'模型可靠性',ref:'two'}]);assert.equal(memoriesFor(s,a).length,1);assert.equal(recallCourseMemory(s,a,1).length,1);assert.equal(memoriesFor(s,a)[0].sourceRefs.length,2);
 s=syncCourseLearningMemories(s,a,1,[]);assert.equal(recallCourseMemory(s,a,1).length,0);assert.equal(memoriesFor(s,a).length,1);
 s=syncCourseLearningMemories(s,a,1,[{point:'模型可靠性',ref:'one'}]);assert.equal(recallCourseMemory(s,a,1).length,1);
 s=removeMemory(s,a,memoriesFor(s,a)[0].id);s=syncCourseLearningMemories(s,a,1,[{point:'模型可靠性',ref:'one'},{point:'模型可靠性',ref:'two'}]);assert.equal(memoriesFor(s,a).length,0);
});
test('authorized memory governance requires a reason, logs access, and rejects restricted admin or student',()=>{
 let {s,a,b}=setup();const admin=s.users.find(u=>u.id==='A001'),restricted=s.users.find(u=>u.id==='A002');
 s=saveMemory(s,a,{scope:'用户级',title:'测试记忆',content:'个人偏好',enabled:true});const m=memoriesFor(s,a)[0];
 assert.equal(memoryGovernanceRows(s,restricted,a.id).length,0);assert.equal(memoryGovernanceRows(s,b,a.id).length,0);
 assert.equal(governMemory(s,admin,a.id,m.id,'view',''),s);assert.equal(governMemory(s,restricted,a.id,m.id,'delete','测试'),s);
 let next=governMemory(s,admin,a.id,m.id,'view','教学验收');assert.equal(next.audits.length,s.audits.length+1);
 next=governMemory(next,admin,a.id,m.id,'edit','纠正事实',{title:m.title,content:'更新偏好'});assert.equal(memoriesFor(next,a)[0].content,'更新偏好');
 next=governMemory(next,admin,a.id,m.id,'delete','删除测试记录');assert.equal(memoriesFor(next,a).length,0);
 assert.equal(saveMemoryEnginePreference(next,restricted,{backend:'pgvector',vectorModel:'test'}),next);next=saveMemoryEnginePreference(next,admin,{backend:'独立记忆服务',vectorModel:'test'});assert.equal(memoryEnginePreference(next,admin).backend,'独立记忆服务');assert.equal(memoryEnginePreference(next,b),undefined);
});

import {captureCurrentSessionMemory,memoryConversationSources} from '../src/avatar-memory.ts';
test('session-scoped memories recall only within their actual session and resolve original conversation',()=>{
 let {s,a,b}=setup();s=setAvatarMemoryEnabled(s,a,101,true);s=ensureMemorySession(s,a,101,'scope-session');
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],agentChats:{'personal-101':[{q:'请记住会话级：当前论文方向',a:'样例',sessionId:'scope-session',memoryEligible:true}]}}}};
 s=captureCurrentSessionMemory(s,a,101);const m=memoriesFor(s,a)[0];
 assert.equal(m.scope,'会话级');assert.equal(recallMemory(s,a,101,'论文','scope-session').length,1);assert.equal(recallMemory(s,a,101,'论文','other-session').length,0);
 assert.equal(memoryConversationSources(s,a,m)[0].question,'请记住会话级：当前论文方向');assert.deepEqual(memoryConversationSources(s,b,m),[]);
 s=finishMemorySession(s,a,101,'next-session');assert.equal(memoriesFor(s,a).length,1);assert.equal(recallMemory(s,a,101,'论文','next-session').length,0);
});

import {parseMemoryRequest} from '../src/avatar-memory.ts';
test('explicit memory instructions accept common punctuation and preserve scope without inferring facts',()=>{
 assert.deepEqual(parseMemoryRequest('请记住：我喜欢案例学习'),{scope:'分身级',content:'我喜欢案例学习'});
 assert.deepEqual(parseMemoryRequest('帮我记住，我喜欢案例学习'),{scope:'分身级',content:'我喜欢案例学习'});
 assert.deepEqual(parseMemoryRequest('请你帮我记住 用户级：使用图示学习'),{scope:'用户级',content:'使用图示学习'});
 assert.deepEqual(parseMemoryRequest('请记住会话级：本次论文方向'),{scope:'会话级',content:'本次论文方向'});
 assert.equal(parseMemoryRequest('我喜欢案例学习'),undefined);
 assert.equal(parseMemoryRequest('请记住：我的密码是12345678'),undefined);
 assert.equal(parseMemoryRequest('请记住：'),undefined);
 assert.equal(parseMemoryRequest('请记住：'+'长'.repeat(401)),undefined);
});



test('knowledge rejects repeated uploaded document content even with a new local asset id',()=>{let {s,a}=setup();s=saveKnowledge(s,a,{name:'去重验证',intro:''});const k=knowledgeFor(s,a)[0];const input={title:'same.pdf',sections:[{label:'正文',text:'相同文件内容'}],size:100,fileType:'pdf',asset:{id:'asset-one',kind:'pdf',originalName:'same.pdf',size:100,publishedAt:'2026-01-01'}};s=addKnowledgeDocument(s,a,k.id,input);assert.equal(knowledgeFor(s,a)[0].entries.length,1);assert.equal(addKnowledgeDocument(s,a,k.id,{...input,asset:{...input.asset,id:'asset-two'}}),s);});

test('course note knowledge snapshots respect original material versions',()=>{let {s,a}=setup();const course=s.courses.find(c=>c.id===1),material=course.materials[0],asset=course.materialAssets[material];s=saveLearningNote(s,a,{title:'课程版本笔记',content:'版本关联内容',courseId:1,material});const note=notesFor(s,a)[0];assert.equal(note.sourceVersions[material],asset.id);s=saveKnowledge(s,a,{name:'笔记版本库',intro:''});const k=knowledgeFor(s,a)[0];s=addKnowledgeEntry(s,a,k.id,{sourceType:'学习笔记',sourceId:note.id});const e=knowledgeFor(s,a)[0].entries[0];assert.equal(knowledgeEntryAllowed(s,a,k.id,e.id),true);const changed={...s,courses:s.courses.map(c=>c.id===1?{...c,materialAssets:{...c.materialAssets,[material]:{...asset,id:'replaced-note-source'}}}:c)};assert.equal(knowledgeEntryAllowed(changed,a,k.id,e.id),false);assert.equal(searchKnowledge(changed,a,k.id,'版本关联内容').length,0);});

test('historical unversioned course snapshots cannot silently authorize current files',()=>{let {s,a}=setup();const course=s.courses.find(c=>c.id===1),material=course.materials[0];s=saveLearningNote(s,a,{title:'历史资料',content:'历史原文',courseId:1,material});const note=notesFor(s,a)[0];s=saveKnowledge(s,a,{name:'历史核验',intro:''});const k=knowledgeFor(s,a)[0];s=addKnowledgeEntry(s,a,k.id,{sourceType:'学习笔记',sourceId:note.id});const e=knowledgeFor(s,a)[0].entries[0],p=s.personal[a.id];const legacy={...s,personal:{...s.personal,[a.id]:{...p,learningNotes:p.learningNotes.map(n=>({...n,sourceVersions:undefined})),knowledgeBases:[{...k,entries:[{...e,sourceVersions:undefined}]}]}}};assert.equal(knowledgeEntryAllowed(legacy,a,k.id,e.id),false);assert.equal(searchKnowledge(legacy,a,k.id,'历史原文').length,0);assert.equal(addKnowledgeEntry(legacy,a,k.id,{sourceType:'学习笔记',sourceId:note.id}),legacy);});

test('Studio retry action only appears for recoverable failed tasks',()=>{
 const base={kind:'课件PPT',status:'失败'};
 assert.equal(studioRetryAllowed({...base,error:'读取超时'}),true);
 assert.equal(studioRetryAllowed({...base,error:'选定资料没有可提取文本，可能是扫描件或图片型文档。'}),false);
 assert.equal(studioRetryAllowed({...base,kind:'音频播客',error:'语音服务未接入'}),false);
 assert.equal(studioRetryAllowed({...base,status:'已完成'}),false);
});


test('historical submitted experiments register once, reflect feedback and remain isolated',()=>{
 let {s,a,b,t1}=setup();s=assignExperiment(s,t1,1,'E06',experimentDueDate);const run=experimentRunsFor(s,a)[0];
 assert.equal(syncMissingArtifactRecords(s,a),s);s=studentExperimentAction(s,a,run.id,'start');s=studentExperimentAction(s,a,run.id,'submit','历史实验成果');
 s=syncMissingArtifactRecords(s,a);const item=artifactsFor(s,a).find(x=>x.kind==='实验成果');assert.ok(item);assert.equal(item.sourceId,run.id);assert.equal(item.createdAt,experimentRunsFor(s,a)[0].submittedAt);assert.equal(syncMissingArtifactRecords(s,a),s);assert.equal(artifactsFor(s,b).length,0);
 s=reviewExperiment(s,t1,run.id,false,'补充记录');assert.match(artifactsFor(s,a).find(x=>x.id===item.id).content,/补充记录/);
 s=studentExperimentAction(s,a,run.id,'submit','补充后成果');s=saveArtifact(s,a,'实验成果',run.id);const rows=artifactsFor(s,a).filter(x=>x.kind==='实验成果');assert.equal(rows.length,1);assert.equal(rows[0].id,item.id);assert.match(rows[0].content,/上次教师反馈/);
});


test('course quiz report is restored once and updated without duplicating the artifact',()=>{
 let {s,a,b,t1}=setup();s=saveQuestion(s,t1,1,{point:'复习',question:'报告测试题',options:['A','B'],correct:1,explanation:'B正确',enabled:true});const q=teacherQuestions(s,t1,1).find(x=>x.question==='报告测试题');assert.ok(q);
 s=submitQuiz(s,a,1,q.id,q.version,0,'artifact-quiz-1');s=syncMissingArtifactRecords(s,a);const report=artifactsFor(s,a).find(x=>x.kind==='自测报告');assert.ok(report);assert.match(report.content,/当前错题：1/);assert.equal(syncMissingArtifactRecords(s,a),s);
 s=submitQuiz(s,a,1,q.id,q.version,1,'artifact-quiz-2');s=saveArtifact(s,a,'自测报告','1');const reports=artifactsFor(s,a).filter(x=>x.kind==='自测报告');assert.equal(reports.length,1);assert.equal(reports[0].id,report.id);assert.match(reports[0].content,/当前错题：0/);assert.equal(artifactsFor(s,b).length,0);
});


test('course summary and Studio task context only use actual authorized prior conversation turns',()=>{
 let {s,a,b,admin}=setup();const course=s.courses.find(c=>c.id===1),first=course.materials[0],second=course.materials[1];
 s=recordCourseChat(s,a,{courseId:1,q:'第一章的学习问题',mode:'课前预习',sources:[first]});
 s=recordCourseChat(s,a,{courseId:1,q:'另一份资料的问题',mode:'课堂答疑',sources:[second]});
 const summaries=visibleCourseSummaryTasks(s,a);assert.equal(summaries.length,2);assert.match(summaries[0].content,/第一章的学习问题/);assert.equal(visibleCourseSummaryTasks(s,b).length,0);
 s=createStudioTasks(s,a,{courseId:1,kinds:['记忆闪卡'],materials:[first],mode:'课前预习',goal:'',difficulty:'基础',batchId:'context-test'});const task=studioTasksFor(s,a).find(t=>t.batchId==='context-test');assert.ok(task);assert.equal(studioTaskChats(s,a,task.id).length,1);assert.equal(studioTaskChats(s,a,task.id)[0].q,'第一章的学习问题');assert.deepEqual(studioTaskChats(s,b,task.id),[]);
 s=recordCourseChat(s,a,{courseId:1,q:'生成之后的问题',mode:'课前预习',sources:[first]});assert.equal(studioTaskChats(s,a,task.id).length,1);
 const revoked=saveClass(s,admin,{...s.classes.find(c=>c.id==='C01'),studentIds:['S003']});assert.deepEqual(visibleCourseSummaryTasks(revoked,a),[]);assert.deepEqual(studioTaskChats(revoked,a,task.id),[]);
});



test('memory task receipts reuse the existing authorized session lifecycle',()=>{
 let {s,a,b}=setup();const id=s.personal[a.id].avatars[0].id,key='personal-'+id;
 s=setMemorySettings(s,a,true);s=ensureMemorySession(s,a,id,'receipt-session');
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],agentChats:{[key]:[{q:'请记住：未授权的事实',a:'',sessionId:'receipt-session',memoryEligible:false},{q:'请记住：我喜欢图表复习',a:'',sessionId:'receipt-session',memoryEligible:true}]}}}};
 s=finishMemorySession(s,a,id,'next-session');const task=memoryDistillTasksFor(s,a)[0];assert.ok(task);assert.equal(task.status,'已完成');assert.equal(task.memoryIds.length,1);assert.equal(memoryDistillTasksFor(s,b).length,0);assert.equal(recallMemory(s,a,id,'未授权').length,0);
 s=removeMemory(s,a,task.memoryIds[0]);assert.equal(recallMemory(s,a,id,'图表').length,0);s=finishMemorySession(s,a,id,'third-session');assert.equal(memoryDistillTasksFor(s,a).length,1);
});
import {parseExecutionSnapshot,loadVerifiedExecutionFile,submitExecution,cancelExecution} from '../src/execution-service.ts';
test('execution service contract rejects cross-account, duplicate or unverified artifacts',async()=>{
 const bytes=new TextEncoder().encode('实际文件'),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');
 const file={id:'F1',taskId:'T1',name:'result.txt',mime:'text/plain',size:bytes.length,sha256};
 const receipt={id:'T1',backend:'Python',workspace:'临时实例',status:'已完成',createdAt:'2026-12-17T00:00:00Z',logs:['done'],files:[file]};
 const snapshot={principalId:'S001',backends:['Python'],receipts:[receipt]};
 assert.equal(parseExecutionSnapshot(snapshot,'S001').receipts[0].files[0].id,'F1');
 assert.throws(()=>parseExecutionSnapshot(snapshot,'S002'),/身份不一致/);
 assert.throws(()=>parseExecutionSnapshot({...snapshot,receipts:[receipt,receipt]},'S001'),/重复/);
 assert.throws(()=>parseExecutionSnapshot({...snapshot,receipts:[{...receipt,status:'失败'}]},'S001'));
 const transport=async(url,init)=>{assert.equal(init.credentials,'same-origin');return url.endsWith('/snapshot')?Response.json(snapshot):new Response(bytes,{headers:{'Content-Length':String(bytes.length)}})};
 assert.deepEqual((await loadVerifiedExecutionFile('S001','F1',transport)).bytes,bytes);
 await assert.rejects(loadVerifiedExecutionFile('S002','F1',transport),/身份不一致/);
 await assert.rejects(loadVerifiedExecutionFile('S001','missing',transport),/失去授权/);
 const corrupt=async(url)=>url.endsWith('/snapshot')?Response.json(snapshot):new Response(new Uint8Array(bytes.length),{headers:{'Content-Length':String(bytes.length)}});
 await assert.rejects(loadVerifiedExecutionFile('S001','F1',corrupt),/校验失败/);
 const submitted=await submitExecution('S001',{idempotencyKey:'test-key',backend:'Python',workspace:'临时实例',script:'print(1)'},async(url,init)=>{assert.equal(init.headers['Idempotency-Key'],'test-key');assert.equal(JSON.parse(init.body).principalId,undefined);return Response.json(snapshot)});
 assert.equal(submitted.receipts[0].id,'T1');
});

test('demo learning-note fixtures are one-time, scoped, non-destructive and free',()=>{
 let {s,a,b,c}=setup();const originalPoints=s.personal[a.id].points,originalLedger=s.personal[a.id].ledger;
 s=migrateDemoLearningNotes(s);const notes=notesFor(s,a);
 assert.equal(notes.length,6);assert.equal(notesFor(s,b).length,0);assert.equal(notesFor(s,c).length,0);
 assert.ok(notes.every(n=>n.title.startsWith('【演示】')));
 assert.ok(notes.some(n=>n.courseId===undefined));assert.ok(notes.some(n=>noteSections(n).length===2));
 const linked=notes.find(n=>n.chatSnapshot);assert.ok(linked);assert.equal(noteSourceAllowed(s,a,linked),true);
 assert.equal(s.personal[a.id].points,originalPoints);assert.deepEqual(s.personal[a.id].ledger,originalLedger);
 assert.equal(migrateDemoLearningNotes(s),s);
 s=removeLearningNote(s,a,linked.id);assert.equal(migrateDemoLearningNotes(s),s);
 let own=setup();own.s=saveLearningNote(own.s,own.a,{title:'我的已有笔记',content:'保留原内容'});
 own.s=migrateDemoLearningNotes(own.s);assert.equal(notesFor(own.s,own.a).length,1);
 assert.equal(notesFor(own.s,own.a)[0].title,'我的已有笔记');
});

import {migrateDemoArtifacts} from '../src/demo-artifacts.ts';
test('demo artifacts are labeled, authorized, one-time and do not charge points',()=>{let {s,a,b,c}=setup();const points=s.personal[a.id].points,ledger=s.personal[a.id].ledger;s=migrateDemoArtifacts(s);const rows=artifactsFor(s,a),tasks=studioTasksFor(s,a);assert.equal(rows.length,6);assert.ok(rows.every(r=>r.title.startsWith('【演示】')));assert.equal(tasks.length,8);assert.equal(tasks.filter(t=>t.status==='失败').length,2);assert.equal(artifactsFor(s,b).length,0);assert.equal(artifactsFor(s,c).length,0);assert.equal(s.personal[a.id].points,points);assert.deepEqual(s.personal[a.id].ledger,ledger);assert.equal(migrateDemoArtifacts(s),s);});

import {migrateDemoMemories} from '../src/demo-memories.ts';
test('memory demonstration migration generates sourced records once without changing real data or preferences',()=>{
 const {s,a,b,c,admin}=setup();let base=migrateDemoAssignments(s);
 base=saveMemory(base,a,{scope:'用户级',title:'已有记忆',content:'保留现有用户内容',enabled:true});
 base=setAvatarMemoryEnabled(base,a,101,false);
 const prior=memoriesFor(base,a)[0],oldSettings=base.personal[a.id].memorySettings;
 const migrated=migrateDemoMemories(base),ma=memoriesFor(migrated,a),mb=memoriesFor(migrated,b);
 assert.equal(migrated.works,base.works);assert.equal(migrated.quizAttempts,base.quizAttempts);
 assert.equal(migrated.personal[a.id].ledger,base.personal[a.id].ledger);assert.equal(migrated.personal[a.id].points,base.personal[a.id].points);
 assert.deepEqual(migrated.personal[a.id].memorySettings,oldSettings);assert.equal(migrated.personal[c.id],base.personal[c.id]);
 assert.ok(ma.some(m=>m.id===prior.id&&m.content===prior.content));assert.equal(ma.filter(m=>m.title.startsWith('【演示】')).length,8);assert.equal(mb.length,0);
 assert.deepEqual(new Set(ma.filter(m=>m.title.startsWith('【演示】')).map(m=>m.scope)),new Set(['用户级','分身级','会话级']));
 for(const m of ma.filter(m=>m.source==='受控会话提取'))assert.ok(memoryConversationSources(migrated,a,m).length);
 for(const m of ma.filter(m=>m.courseId===1))assert.ok(reviewRows(migrated,a,a.id,[1]).some(r=>(m.sourceRefs||[m.sourceRef]).includes('course:1:'+r.id)));
 assert.ok(memoryGovernanceRows(migrated,admin,a.id).some(m=>m.title==='【演示】学习方式偏好'));assert.equal(memoryGovernanceRows(migrated,admin,b.id).some(m=>m.title==='【演示】学习方式偏好'),false);
 assert.equal(migrateDemoMemories(migrated),migrated);
 const removed=removeMemory(migrated,a,ma.find(m=>m.title==='【演示】学习方式偏好').id);assert.equal(migrateDemoMemories(removed),removed);
 const fresh=migrateDemoMemories(migrateDemoAssignments(s));assert.equal(avatarMemoryEnabled(fresh,a,101),true);assert.equal(avatarMemoryEnabled(fresh,b,201),false);assert.ok(recallMemory(fresh,a,101,'实际案例').some(m=>m.scope==='用户级'));assert.equal(recallMemory(fresh,b,201,'任务流程').length,0);
});

import {addDemoKnowledgeFixtures} from '../src/demo-knowledge-fixtures.ts';
test('demo knowledge fixtures are isolated, idempotent, searchable and preserve deletion',()=>{let {s,a,b,t1}=setup();s=saveKnowledge(s,a,{name:'原有个人库',intro:''});const original=knowledgeFor(s,a)[0];assert.equal(addDemoKnowledgeFixtures(s,b),s);assert.equal(addDemoKnowledgeFixtures(s,t1),s);const next=addDemoKnowledgeFixtures(s,a);assert.equal(knowledgeFor(next,a).length,4);assert.equal(knowledgeFor(next,a)[0],original);assert.equal(next.personal[b.id],s.personal[b.id]);const k=knowledgeFor(next,a).find(x=>x.id==='demo-kb-v1-mixed');assert.ok(k.entries.length>10);assert.deepEqual(knowledgeAvatarIds(next,a,k.id),[101]);assert.equal(searchKnowledge(next,a,k.id,'检索增强生成').length,2);assert.equal(searchKnowledge(next,a,k.id,'旧版复习方法').length,0);for(const id of ['expired','unverified'])assert.equal(knowledgeEntryAllowed(next,a,k.id,'demo-kb-v1-'+id),false);assert.equal(addDemoKnowledgeFixtures(next,a),next);const removed=removeKnowledge(next,a,k.id);assert.equal(addDemoKnowledgeFixtures(removed,a),removed);assert.ok(notesFor(removed,a).some(n=>n.id==='demo-kb-v1-note'));});

test('S-26 demo skill fixtures are isolated, one-time, and removable with linked avatars',()=>{
 let {s,a,b}=setup();const before=s.personal[b.id];s=migrateDemoSkills(s);assert.equal(s.personal[b.id],before);assert.equal(migrateDemoSkills(s),s);
 const rows=skillsFor(s,a);assert.deepEqual(new Set(rows.map(x=>x.kind)),new Set(['builtin','HTTPAPI','script','agent']));
 const disabled=rows.find(x=>x.id==='demo-skill-disabled-v1');assert.ok(disabled);assert.equal(testSkillInput(s,a,disabled.id,'{"topic":"test"}').ok,false);
 s=removeSkill(s,a,disabled.id);assert.equal(migrateDemoSkills(s),s);assert.ok(!skillsFor(s,a).some(x=>x.id===disabled.id));
});

test('S-26/S-31 pending product protects skills while drafts allow deletion',()=>{
 let {s,a,b}=setup();const avatar=s.personal[a.id].avatars[0].id;
 const config={name:'商品关联专项',description:'仅用于验收',kind:'HTTPAPI',config:'GET /demo',fields:[],outputSchema:'{"type":"object"}',avatarIds:[],enabled:true};
 s=saveSkill(s,a,config);const k=skillsFor(s,a).find(x=>x.name===config.name);assert.ok(k);
 s=bindSkill(s,a,k.id,avatar,true);
 assert.match(skillConfigError(s,a,{...config,id:k.id,kind:'script',config:'print(1)',backend:'Python'}),/请先解除关联/);
 s=saveTrainingProduct(s,a,{name:'关联测试商品',description:'验收用',avatarId:avatar,skillId:k.id,price:'1'});
 const p=productsFor(s,a).find(x=>x.skillId===k.id);assert.ok(p);
 assert.match(skillConfigError(s,a,{...config,id:k.id,kind:'script',config:'print(1)',backend:'Python'}),/请先解除关联/);
 s=saveSkill(s,a,{...config,id:k.id,enabled:false});assert.equal(validCapability(s,a,p),false);assert.equal(changeTrainingProduct(s,a,p.id,'submit'),s);assert.equal(productsFor(s,b).length,0);
 s=saveSkill(s,a,{...config,id:k.id,enabled:true});assert.equal(validCapability(s,a,p),true);
 const pending={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],trainingProducts:s.personal[a.id].trainingProducts.map(x=>x.id===p.id?{...x,status:'待审核'}:x)}}};
 assert.equal(removeSkill(pending,a,k.id),pending);
 s=bindSkill(s,a,k.id,avatar,false);
 assert.match(skillConfigError(s,a,{...config,id:k.id,kind:'script',config:'print(1)',backend:'Python'}),/请先解除关联/);
 s=removeSkill(s,a,k.id);assert.ok(!skillsFor(s,a).some(x=>x.id===k.id));
});

test('S-26 invalid agent target is distinct from a disabled valid skill and cannot be mounted or tested',()=>{
 let {s,a}=setup();const config={name:'目标分身检查',description:'验收',kind:'agent',config:'101',fields:[],outputSchema:'{"type":"object"}',avatarIds:[],enabled:true};
 s=saveSkill(s,a,config);const k=skillsFor(s,a).find(x=>x.name===config.name);assert.ok(k);assert.equal(skillAvailability(s,a,k),'已启用');assert.equal(bindSkill(s,a,k.id,101,true),s);
 const p=s.personal[a.id];const stale={...s,personal:{...s.personal,[a.id]:{...p,avatars:[],skills:p.skills.map(x=>({...x,enabled:false}))}}};
 const invalid=skillsFor(stale,a).find(x=>x.id===k.id);assert.equal(skillAvailability(stale,a,invalid),'目标失效');assert.match(testSkillInput(stale,a,k.id,'{}').message,/目标分身已失效/);
 const stopped=saveSkill(s,a,{...config,id:k.id,enabled:false});assert.equal(skillAvailability(stopped,a,skillsFor(stopped,a).find(x=>x.id===k.id)),'已停用');
});

import {migrateDemoExperiments} from '../src/experiments.ts';
test('student demo experiments show five scoped states, preserve existing records and official templates',()=>{
 const {s,a,b,t1,t2,admin}=setup();
 const demo=migrateDemoExperiments(s);
 assert.equal(experimentRunsFor(demo,a).length,5);
 assert.deepEqual(new Set(experimentRunsFor(demo,a).map(r=>r.status)),new Set(['待开始','进行中','待验收','需补充','已验收']));
 assert.equal(experimentRunsFor(demo,b).length,0);
 assert.equal(experimentRunsFor(demo,t1).length,5);
 assert.equal(experimentRunsFor(demo,t2).length,0);
 assert.ok(experimentAssignmentsFor(demo,a).every(x=>x.demo));
 assert.equal(templatesFor(demo,admin).length,20);
 assert.equal(migrateDemoExperiments(demo),demo);
 const real=assignExperiment(s,t1,1,'E06','2027-01-15');
 assert.equal(migrateDemoExperiments(real),real);
 const other={...s,users:s.users.map(u=>u.id==='S001'?{...u,phone:'19900009999'}:u)};
 assert.equal(migrateDemoExperiments(other),other);
 const more=assignExperiment(demo,t1,1,'E15','2027-01-15');
 assert.equal(experimentRunsFor(more,a).length,6);
});

import {askExperimentQuestion,answerExperimentQuestion} from '../src/experiments.ts';
import {experimentEvidenceOptions,submitExperimentWithArtifacts} from '../src/learning-artifacts.ts';
test('experiment questions, explicit evidence and revision history remain scoped to one authorized student',()=>{
 let {s,a,b,c,t1,t2}=setup();s=assignExperiment(s,t1,1,'E06','2027-01-15');
 const run=experimentRunsFor(s,a)[0];
 assert.equal(askExperimentQuestion(s,b,run.id,'越权问题'),s);
 assert.equal(askExperimentQuestion(s,a,run.id,'   '),s);
 s=askExperimentQuestion(s,a,run.id,'如何核验错题？');
 const question=experimentRunsFor(s,a)[0].questions[0];
 assert.equal(askExperimentQuestion(s,a,run.id,'如何核验错题？'),s);
 assert.equal(answerExperimentQuestion(s,t2,run.id,question.id,'越权答复'),s);
 assert.equal(answerExperimentQuestion(s,c,run.id,question.id,'学生不能回复'),s);
 s=answerExperimentQuestion(s,t1,run.id,question.id,'请记录本次自测的错题。');
 assert.equal(experimentRunsFor(s,a)[0].questions[0].answer,'请记录本次自测的错题。');
 assert.equal(answerExperimentQuestion(s,t1,run.id,question.id,'重复答复'),s);
 const artifact=(id,courseId)=>({id,courseId,kind:'学习笔记快照',sourceId:id,title:id,content:'本人选定的成果',materials:[],createdAt:'2026-12-17T00:00:00Z'});
 s={...s,personal:{...s.personal,S001:{...s.personal.S001,learningArtifacts:[artifact('own-evidence',1),artifact('other-course',4)]},S002:{...s.personal.S002,learningArtifacts:[artifact('other-owner',2)]}}};
 assert.deepEqual(experimentEvidenceOptions(s,a,run.id).map(x=>x.id),['own-evidence']);
 s=studentExperimentAction(s,a,run.id,'start');
 assert.equal(submitExperimentWithArtifacts(s,a,run.id,'结果',['other-owner']),s);
 assert.equal(submitExperimentWithArtifacts(s,a,run.id,'结果',['other-course']),s);
 s=submitExperimentWithArtifacts(s,a,run.id,'第一次成果',['own-evidence','own-evidence']);
 assert.equal(experimentRunsFor(s,a)[0].evidence.length,1);
 assert.equal(experimentRunsFor(s,a)[0].submissions[0].evidence[0].content,'本人选定的成果');
 assert.ok(artifactsFor(s,a).some(x=>x.kind==='实验成果'&&x.sourceId===run.id));
 assert.equal(experimentRunsFor(s,b).length,0);
 s=reviewExperiment(s,t1,run.id,false,'补充对照结果');
 s=submitExperimentWithArtifacts(s,a,run.id,'第二次成果',[]);
 s=reviewExperiment(s,t1,run.id,true,'通过');
 s=finalizeExperimentReview(s,activeUser(s,'A001'),run.id,true,'平台通过');
 const done=experimentRunsFor(s,a)[0];
 assert.equal(done.status,'已验收');assert.equal(done.reviews.length,3);
 assert.equal(done.reviews[0].feedback,'补充对照结果');
 assert.equal(done.submissions[0].evidence.length,1);
 assert.equal(done.submissions[1].evidence.length,0);
 assert.equal(askExperimentQuestion(s,a,run.id,'已完成'),s);
});

import {archiveCourseExperimentTemplate} from '../src/experiments.ts';
test('teacher archives only own custom experiments; assigned runs keep immutable teaching snapshots',()=>{
 let {s,a,b,t1,t2,admin}=setup();
 const official=templatesFor(s,t1).find(t=>t.id==='E01');
 assert.equal(archiveCourseExperimentTemplate(s,t1,official.id),s);
 s=saveExperimentTemplate(s,t1,{id:undefined,courseId:1,title:'课程自建实验测试',references:'授权资料',guide:'实际步骤',acceptance:'核验结果',enabled:true});
 const own=templatesFor(s,t1,1).find(t=>t.title==='课程自建实验测试');
 assert.ok(own);
 assert.equal(archiveCourseExperimentTemplate(s,t2,own.id),s);
 s=assignExperiment(s,t1,1,own.id,'2027-01-15');
 const assigned=experimentAssignmentsFor(s,a).find(x=>x.templateId===own.id);
 assert.ok(assigned);
 s=archiveCourseExperimentTemplate(s,t1,own.id);
 assert.equal(templatesFor(s,t1,1).some(t=>t.id===own.id),false);
 assert.equal(templatesFor(s,admin).length,20);
 assert.equal(archiveCourseExperimentTemplate(s,t1,own.id),s);
 assert.equal(experimentAssignmentsFor(s,a).find(x=>x.id===assigned.id).title,assigned.title);
 assert.ok(experimentRunsFor(s,a).some(r=>r.assignmentId===assigned.id));
 assert.equal(saveExperimentTemplate(s,t1,{...own,title:'非法恢复'}),s);
 assert.equal(experimentAssignmentsFor(s,b).length,0);
});

test('sandbox capability negotiation, terminal states, exact receipt and authorized cancel',async()=>{
 const task={id:'T1',backend:'Python',workspace:'临时实例',status:'执行中',experimentRunId:'E17-run',createdAt:'2026-12-17T00:00:00Z',logs:[],files:[]};
 const snapshot={principalId:'S001',backends:['Python'],capabilities:{parameters:true,cancel:true,experimentLink:true},receipts:[task]};
 assert.throws(()=>parseExecutionSnapshot({...snapshot,capabilities:{cancel:'yes'}},'S001'),/能力声明无效/);
 assert.throws(()=>parseExecutionSnapshot({...snapshot,submittedTaskId:'missing'},'S001'),/提交任务标识无效/);
 for(const status of ['已取消','已超时'])assert.equal(parseExecutionSnapshot({...snapshot,receipts:[{...task,status}]},'S001').receipts[0].status,status);
 const input={idempotencyKey:'retry-1',backend:'Python',workspace:'临时实例',script:'print(1)',parameters:{limit:3},experimentRunId:'E17-run'};
 const result=await submitExecution('S001',input,async(url,init)=>{assert.deepEqual(JSON.parse(init.body),{backend:input.backend,workspace:input.workspace,script:input.script,parameters:input.parameters,experimentRunId:input.experimentRunId});return Response.json({...snapshot,submittedTaskId:'T1'})});
 assert.equal(result.submittedTaskId,'T1');
 await assert.rejects(submitExecution('S001',{...input,experimentRunId:'other-run'},async()=>Response.json({...snapshot,submittedTaskId:'T1'})),/请求不一致/);
 await assert.rejects(submitExecution('S001',{...input,parameters:[]},async()=>{assert.fail('invalid parameters must not be submitted')}),/JSON 对象/);
 let writes=0;
 const transport=async(url,init)=>{if(init.method==='POST'){writes++;assert.ok(url.endsWith('/tasks/T1/cancel'));return Response.json({...snapshot,receipts:[{...task,status:'已取消'}]})}return Response.json(snapshot)};
 assert.equal((await cancelExecution('S001','T1',transport)).receipts[0].status,'已取消');
 await assert.rejects(cancelExecution('S002','T1',transport),/身份不一致/);
 await assert.rejects(cancelExecution('S001','T2',transport),/不可取消/);
 await assert.rejects(cancelExecution('S001','T1',async()=>Response.json({...snapshot,capabilities:{cancel:false}})),/不可取消/);
 await assert.rejects(cancelExecution('S001','T1',async()=>Response.json({...snapshot,receipts:[{...task,status:'已完成'}]})),/不可取消/);
 assert.equal(writes,1);
});

import {deleteStudioTask} from '../src/studio-tasks.ts';
test('deleting a studio record removes only its own artifact and refuses active or foreign tasks',()=>{
 const {s,a,b}=setup(),course=s.courses.find(c=>c.id===1),material=course.materials[0],asset=course.materialAssets[material];
 let next=createStudioTasks(s,a,{courseId:1,kinds:['记忆闪卡'],materials:[material],mode:'课前预习',goal:'',difficulty:'基础',batchId:'delete-record'});
 const task=studioTasksFor(next,a).find(t=>t.batchId==='delete-record');
 next=startStudioTask(next,a,task.id);
 assert.equal(deleteStudioTask(next,a,task.id),next);
 const output=deriveStudioOutput(task,[{name:material,assetId:asset.id,sections:[{label:'第1页',text:'Artificial intelligence studies reasoning and learning.'}]}]);
 next=completeStudioTask(next,a,task.id,output);
 assert.equal(deleteStudioTask(next,b,task.id),next);
 const removed=deleteStudioTask(next,a,task.id);
 assert.notEqual(removed,next);assert.equal(studioTasksFor(removed,a).some(t=>t.id===task.id),false);
 assert.equal(artifactsFor(removed,a).some(x=>x.taskId===task.id),false);
 assert.equal(deleteStudioTask(removed,a,task.id),removed);
});
