import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {classStudyReport,classStudyScope} from '../src/class-study-analysis.ts';
import {teacherAIStudyInsightPrompt} from '../src/teacher-ai-study-insight.ts';

const now=new Date(2026,11,25,12);
const day=n=>{const d=new Date(now);d.setDate(d.getDate()-n);return d.toISOString()};
function fixture(){
 const s=legacySeedStore(),teacher=s.users.find(u=>u.id==='T001'),c=s.courses.find(c=>c.id===1),q=s.quizQuestions.find(q=>q.id==='seed-q1');
 s.users.push({...s.users.find(u=>u.id==='S001'),id:'S004',name:'PRIVATE_ROSTER_NAME'}, {...s.users.find(u=>u.id==='S001'),id:'S005',name:'DISABLED_NAME',status:'停用'});
 s.classes[0].studentIds.push('S001','S004','S005');
 s.quizQuestions.push({...q,id:'another-q',question:'第二道题'});
 const a=(id,studentId,questionId,selected,createdAt,extra={})=>({id,studentId,courseId:1,questionId,version:1,point:q.point,material:q.material,question:'PRIVATE_STUDENT_QUESTION',options:q.options,selected,correct:0,explanation:'PRIVATE_ANSWER',createdAt,...extra});
 s.quizAttempts=[
  a('old','S001',q.id,1,day(2)),a('latest','S001',q.id,0,day(0)),a('second','S001','another-q',1,day(0)),
  a('third','S003',q.id,1,day(4)),a('fourth','S003','another-q',0,day(12)),
  a('studio','S001','studio:private',1,day(0),{point:'PRIVATE_STUDENT_FOCUS'}),
  a('foreign','S002',q.id,0,day(0),{point:'FOREIGN_POINT'}),a('off','S005',q.id,0,day(0)),
  a('other-course','S001',q.id,0,day(0),{courseId:3,point:'OTHER_COURSE_DATA'}),
 ];
 s.works=s.works.map(w=>w.id===1?{...w,status:'待批阅',submittedAt:day(0)}:w);
 const sample=s.works.find(w=>w.id===4);
 s.works.push({...sample,id:5,studentId:'S004',score:0,submittedAt:day(12)},
  {...sample,id:6,status:'待发布',score:100,submittedAt:undefined},
  {...sample,id:7,studentId:'S002',score:99},{...sample,id:8,studentId:'S005',score:99},
  {...sample,id:9,courseId:3,studentId:'S001',score:100});
 return {s,teacher,c};
}

test('class single-course report uses active roster, work denominator and latest answer sample',()=>{
 const {s,teacher,c}=fixture(),r=classStudyReport(s,teacher,c.classId,c.id,7,now);
 assert.equal(r.total,3);assert.deepEqual(r.students.map(s=>s.id),['S001','S003','S004']);
 assert.deepEqual(r.submission,{assigned:5,submitted:4,rate:80});
 assert.deepEqual(r.quiz,{answered:5,correct:2,accuracy:40,participants:2,notParticipated:1});
 assert.equal(r.active,2);assert.equal(r.trend.length,7);
 assert.equal(r.trend.at(-1).active,1);
 assert.equal(r.trend.at(-1).quizzes,3);
 assert.equal(r.trend.at(-1).submissions,1);
 assert.deepEqual(r.grades,{published:2,valid:2,average:27.5,bands:[{label:'<60',count:2},{label:'60–<70',count:0},{label:'70–<80',count:0},{label:'80–<90',count:0},{label:'90–100',count:0}]});
 assert.equal(r.knowledge[0].point,s.quizQuestions[0].point);
 assert.deepEqual([r.knowledge[0].answered,r.knowledge[0].correct,r.knowledge[0].studentCoverage,r.knowledge[0].enough],[4,2,2,true]);
 assert.deepEqual([r.knowledge[1].recognized,r.knowledge[1].answered,r.knowledge[1].enough],[false,1,false]);
 assert.ok(!JSON.stringify(r.knowledge).includes('PRIVATE_STUDENT_FOCUS'));
 const longer=classStudyReport(s,teacher,c.classId,c.id,14,now);
 assert.equal(longer.active,3);assert.equal(longer.trend.length,14);
 assert.deepEqual(longer.quiz,r.quiz);
 assert.equal(classStudyReport(s,teacher,c.classId,c.id,30,now).trend.length,30);
});

test('scope requires current active teacher and exact assigned class/course; zero records are not zero performance',()=>{
 const {s,teacher,c}=fixture();
 assert.equal(classStudyReport(s,teacher,'C02',2,7,now),null);
 assert.equal(classStudyReport(s,teacher,'C02',c.id,7,now),null);
 assert.equal(classStudyReport(s,s.users.find(u=>u.id==='S001'),c.classId,c.id,7,now),null);
 assert.equal(classStudyReport(s,s.users.find(u=>u.id==='A001'),c.classId,c.id,7,now),null);
 assert.equal(classStudyReport(s,teacher,c.classId,4,7,now).quiz.accuracy,null);
 const empty=classStudyReport(s,teacher,c.classId,4,7,now);
 assert.equal(empty.hasData,false);assert.equal(empty.submission.rate,null);assert.equal(empty.grades.average,null);
 assert.equal(empty.quiz.notParticipated,3);
 const noEnrollment={...s,classes:s.classes.map(x=>x.id===c.classId?{...x,studentIds:[]}:x)};
 const noStudents=classStudyReport(noEnrollment,teacher,c.classId,c.id,7,now);
 assert.equal(noStudents.total,0);assert.equal(noStudents.quiz.accuracy,null);assert.equal(noStudents.submission.rate,null);
 // Assigned class is insufficient when the current course isn't assigned.
 const changed={...s,courses:s.courses.map(x=>x.id===1?{...x,teacherIds:[]}:x)};
 assert.equal(classStudyReport(changed,teacher,c.classId,c.id,7,now),null);
 const disabled={...s,users:s.users.map(u=>u.id===teacher.id?{...u,status:'停用'}:u)};
 assert.equal(classStudyScope(disabled,teacher).courses.length,0);
 assert.equal(classStudyReport(disabled,teacher,c.classId,c.id,7,now),null);
});

test('AI prefill is same selected scope/window, anonymized and does not include student data',()=>{
 const {s,teacher,c}=fixture(),r=classStudyReport(s,teacher,c.classId,c.id,14,now);
 const result=teacherAIStudyInsightPrompt(s,teacher,c,14,now);
 assert.equal(result.hasData,true);
 const report=JSON.parse(result.prompt.split('匿名课程学情数据：')[1]);
 assert.equal(report.studentCount,r.total);
 assert.equal(report.activity.days,14);assert.equal(report.activity.activeStudents,r.active);
 assert.deepEqual(report.activity.dayActive,r.trend.map(d=>d.active));
 assert.deepEqual(report.history.quiz,r.quiz);
 assert.deepEqual(report.history.submission,r.submission);
 assert.deepEqual(report.knowledgePoints.map(p=>[p.index,p.answered,p.studentCoverage,p.enough]),[[1,4,2,true],[2,1,1,false]]);
 for(const leak of ['PRIVATE_ROSTER_NAME','PRIVATE_STUDENT_FOCUS','PRIVATE_STUDENT_QUESTION','PRIVATE_ANSWER','S001','S003','C01',c.name,s.classes[0].name,s.quizQuestions[0].point,'FOREIGN_POINT','OTHER_COURSE_DATA'])assert.ok(!result.prompt.includes(leak),leak);
 assert.ok(result.prompt.length<=2000);
 assert.deepEqual(teacherAIStudyInsightPrompt(s,teacher,s.courses.find(c=>c.id===2),14,now),{hasData:false,summary:'暂无可分析的授权课程学习记录',prompt:''});
});
