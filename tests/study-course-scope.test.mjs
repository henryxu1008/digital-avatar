import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {
 activeUser,recordCourseChat,courseIds,sendStudyIntervention,studyInterventionsFor,
 completeStudyIntervention,unlinkCourseTeachingPlan,saveCourseTeachingPlans,
} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {courseServiceEntry,prepareCourseTurn,completeCourseTurn} from '../src/market-conversations.ts';
import {classStudyReport,classStudyScope} from '../src/class-study-analysis.ts';
import {studyEvidence,studentLearningSummary} from '../src/study-evidence.ts';
import {teacherAIStudyInsightPrompt} from '../src/teacher-ai-study-insight.ts';

function courseService(){
 let s=legacySeedStore();
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),principal={userId:student.id};
 s=saveAvatarProfile(s,teacher,{name:'课程分身',intro:'课程辅导',visibility:'仅自己'});
 const avatarId=s.personal[teacher.id].avatars[0].id;
 s=bindSkill(s,teacher,'builtin-outline',avatarId,true);
 const policy={category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[],courseId:1};
 s=saveTrainingProduct(s,teacher,{name:'课程辅导服务',description:'课堂答疑',avatarId,skillId:'builtin-outline',price:'1',policy});
 s=changeTrainingProduct(s,teacher,productsFor(s,teacher)[0].id,'submit');
 const entry=courseServiceEntry(s,student,1);
 const prepare=store=>prepareCourseTurn(store,principal,[],entry.key,'PRIVATE_STUDENT_QUESTION',undefined,undefined,'课堂答疑');
 return {s,teacher,student,principal,prepare};
}

test('completed course service turns count once in student, class and AI summaries, including zero-cost turns',()=>{
 const {s,teacher,student,principal,prepare}=courseService(),turn=prepare(s);
 const evidence=store=>studyEvidence(store,teacher,student.id,1);
 assert.ok(turn);
 assert.equal(evidence(s).questions,0);
 const failed=completeCourseTurn(s,principal,[],turn,undefined,{text:'',inputTokens:3,outputTokens:1});
 assert.equal(failed,s);
 assert.equal(evidence(failed).questions,0);
 const paid=completeCourseTurn(s,principal,[],turn);
 assert.ok(paid.serviceUsage[0].points>0);
 assert.equal(completeCourseTurn(paid,principal,[],turn),paid);
 assert.equal(evidence(paid).questions,1);
 const free=completeCourseTurn(paid,principal,[],prepare(paid),undefined,{text:'PRIVATE_REPLY',inputTokens:0,outputTokens:0});
 assert.equal(free.serviceUsage[0].points,0);
 assert.equal(free.personal[student.id].ledger.length,paid.personal[student.id].ledger.length);
 assert.equal(evidence(free).questions,2);
 assert.equal(studentLearningSummary(free,student,[1]).questions,2);
 const now=new Date(free.serviceUsage[0].time),report=classStudyReport(free,teacher,'C01',1,7,now);
 assert.equal(report.active,1);
 assert.equal(report.trend.reduce((n,d)=>n+d.questions,0),2);
 const {prompt}=teacherAIStudyInsightPrompt(free,teacher,free.courses[0],7,now);
 assert.equal(JSON.parse(prompt.split('匿名课程学情数据：')[1]).activity.questions,2);
 assert.doesNotMatch(prompt,/PRIVATE_STUDENT_QUESTION|PRIVATE_REPLY/);
});

test('question evidence joins independent sources by their own IDs, without cross-course or cross-student counts',()=>{
 const {s,teacher,student,principal,prepare}=courseService();
 const completed=completeCourseTurn(s,principal,[],prepare(s));
 const next=recordCourseChat(completed,student,{courseId:1,q:'本地提问',mode:'课堂答疑',sources:[s.courses[0].materials[0]]});
 const usage=next.serviceUsage[0],time=next.personal.S001.courseChats[0].time;
 const row={...usage,time:new Date(time).toISOString()};
 next.serviceUsage=[row,{...row},{...row,id:'other-course',courseId:4},{...row,id:'other-student',buyerId:'S003'},
  {...row,id:'invalid-time',time:'invalid'},{...row,id:''},{...row,id:'unrelated',courseId:undefined}];
 next.personal.S001.ledger.unshift({id:time+1,courseId:1,amount:-1,reason:'智能体对话：历史首页课程提问'});
 const e=studyEvidence(next,teacher,student.id,1);
 assert.equal(e.questions,3);
 assert.equal(e.events.filter(x=>x.kind==='提问').length,3);
 assert.equal(studyEvidence(next,teacher,'S003',1).questions,1);
 assert.equal(studyEvidence(next,teacher,student.id,4).questions,1);
 assert.equal(studyEvidence(next,activeUser(next,'T002'),student.id,1).questions,0);
 assert.equal(studyEvidence(next,activeUser(next,'S003'),student.id,1).questions,0);
});

test('unlinking a course rejects new, stale and follow-up interventions but preserves readable teacher history',()=>{
 let s=legacySeedStore();
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const input={courseId:1,studentId:student.id,kind:'复习资料',message:'复习建议'};
 s=sendStudyIntervention(s,teacher,input);
 const parent=studyInterventionsFor(s,student)[0];
 s=completeStudyIntervention(s,student,parent.id,'有疑问');
 const detached=unlinkCourseTeachingPlan(s,teacher,1);
 assert.ok(courseIds(detached,teacher).includes(1));
 assert.ok(!courseIds(detached,student).includes(1));
 assert.deepEqual(studyInterventionsFor(detached,teacher),studyInterventionsFor(s,teacher));
 assert.deepEqual(studyInterventionsFor(detached,student),[]);
 for(const target of [input,{...input,studentId:'全部'},{...input,parentId:parent.id}])
  assert.ok(sendStudyIntervention(detached,teacher,target)===detached,'no new record or audit after unlink');
 assert.ok(!classStudyScope(detached,teacher).courses.some(c=>c.id===1));
 assert.equal(classStudyReport(detached,teacher,'C01',1),null);
 assert.equal(teacherAIStudyInsightPrompt(detached,teacher,s.courses[0]).hasData,false);
 const restored=saveCourseTeachingPlans(detached,teacher,1,[{classId:'C01',start:'',end:''}]);
 assert.equal(studyInterventionsFor(restored,student).length,1);
 assert.equal(classStudyReport(restored,teacher,'C01',1).total,2);
 const followUp=sendStudyIntervention(restored,teacher,{...input,parentId:parent.id});
 assert.equal(studyInterventionsFor(followUp,student)[0].parentId,parent.id);
 const sent=sendStudyIntervention(followUp,teacher,{...input,studentId:'全部'});
 assert.equal(studyInterventionsFor(sent,student).length,3);
 assert.equal(studyInterventionsFor(sent,activeUser(sent,'S003')).length,1);
});
