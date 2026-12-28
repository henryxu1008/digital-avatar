import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {classStudyReport,classStudyScope} from '../src/class-study-analysis.ts';
import {recommendClassReview} from '../shared/study-policy.ts';
import {activeClassStudentIds,sendStudyIntervention} from '../src/identity.ts';
import {isGeneratedStudyInsight,studyInsightDraftCurrent,teacherAIStudyInsightMultiScopePrompt,teacherAIStudyInsightPrompt,validStudyInsightDraft} from '../src/teacher-ai-study-insight.ts';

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

test('retiring a practice label removes the class recommendation without erasing answers, participation or activity',()=>{
 const {s,teacher,c}=fixture();
 const report=store=>classStudyReport(store,teacher,c.classId,c.id,7,now);
 const before=report(s),attempts=structuredClone(s.quizAttempts);
 assert.equal(before.knowledge.some(recommendClassReview),true);
 for(const patch of [{enabled:false},{selfTestEnabled:false,assignmentEnabled:true},{point:''},{point:'   '},{type:'简答题'}]){
  const changed={...s,quizQuestions:s.quizQuestions.map(q=>q.id==='seed-q1'?{...q,...patch}:q)};
  const after=report(changed);
  assert.deepEqual(after.quiz,before.quiz);
  assert.deepEqual(after.trend,before.trend);
  assert.deepEqual(after.knowledge.map(k=>[k.recognized,k.answered,k.enough]),[[true,2,false],[false,3,false]]);
  assert.equal(after.knowledge.some(recommendClassReview),false);
  const prompt=teacherAIStudyInsightPrompt(changed,teacher,c,7,now).prompt;
  const insight=JSON.parse(prompt.split('匿名课程学情数据：')[1]);
  assert.deepEqual(insight.knowledgePoints.map(k=>[k.recognized,k.answered,k.enough]),[[true,2,false],[false,3,false]]);
  assert.deepEqual(changed.quizAttempts,attempts);
 }
 const legacy={...s,quizQuestions:s.quizQuestions.map(q=>({...q,selfTestEnabled:undefined,assignmentEnabled:false}))};
 assert.deepEqual(report(legacy).knowledge,before.knowledge);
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
 const draft={courseId:c.id,classId:c.classId,days:14,prompt:result.prompt};
 assert.equal(validStudyInsightDraft(draft),true);assert.equal(studyInsightDraftCurrent(s,teacher,c,draft,now),true);
 const removed={...s,classes:s.classes.map(x=>x.id===c.classId?{...x,studentIds:x.studentIds.filter(id=>id!=='S003')}:x)};
 assert.equal(studyInsightDraftCurrent(removed,teacher,c,draft,now),false);
 assert.equal(studyInsightDraftCurrent(s,teacher,c,{...draft,classId:'C02'},now),false);
 assert.equal(studyInsightDraftCurrent(s,teacher,c,{...draft,days:7},now),false);
 assert.equal(isGeneratedStudyInsight('请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。\n\n匿名课程学情数据：{"point":"PRIVATE_STUDENT_FOCUS"}'),true);
 assert.equal(isGeneratedStudyInsight('教师手工提问：如何设计课堂活动？'),false);
});

test('invalid and future quiz attempts never count as latest answers or learning activity; class recipients deduplicate',()=>{
 const {s,teacher,c}=fixture(),base=s.quizAttempts.find(a=>a.id==='latest');
 s.quizAttempts=[{...base,id:'valid',createdAt:day(1),selected:0},{...base,id:'future',createdAt:day(-1),selected:1},
  {...base,id:'out-of-bounds',createdAt:day(0),selected:999},{...base,id:'invalid-date',createdAt:'not a date',selected:1},{...base,id:'bad-options',createdAt:day(0),options:['','甲'],selected:1}];
 const r=classStudyReport(s,teacher,c.classId,c.id,7,now);
 assert.deepEqual(r.quiz,{answered:1,correct:1,accuracy:100,participants:1,notParticipated:2});
 assert.equal(r.trend.reduce((n,d)=>n+d.quizzes,0),1);
 assert.deepEqual(activeClassStudentIds(s,c.classId),['S001','S003','S004']);
 const input={courseId:c.id,studentId:'全部',kind:'复习资料',message:'合成测试复习建议'};
 const next=sendStudyIntervention(s,teacher,input);
 assert.notEqual(next,s);assert.deepEqual(next.studyInterventions.map(t=>t.studentId),['S001','S003','S004']);
 assert.equal(sendStudyIntervention(s,teacher,{...input,studentId:'S005'}),s);
 assert.equal(sendStudyIntervention(s,teacher,{...input,courseId:2}),s);
});

test('multi-class and individual prompts share scoped activity without sending names, text, IDs or raw score lists',()=>{
 const {s,teacher,c}=fixture();
 const sibling={...c,id:80,classId:'CLASS_PRIVATE',name:'COURSE_PRIVATE'};
 s.classes.push({...s.classes[0],id:sibling.classId,name:'CLASS_NAME_PRIVATE',studentIds:['S001']});
 s.courses.push(sibling);
 s.users.find(u=>u.id==='S001').name='LEARNER_NAME_PRIVATE';
 s.quizAttempts.push({...s.quizAttempts[1],courseId:sibling.id,id:'sibling-attempt',selected:1});
 const generate=(courses,target,user=teacher)=>teacherAIStudyInsightMultiScopePrompt(s,user,c,courses,target,now);
 const aggregate=generate([c,sibling,c],{kind:'class'}),personal=generate([sibling,c],{kind:'student',studentId:'S001'});
 assert.equal(aggregate.data.sampleSize,3);
 assert.equal(aggregate.data.quiz.answered,6,'count each course once, including a shared question in both sections');
 assert.equal(aggregate.data.quiz.correct,2);
 assert.equal(aggregate.data.publishedGrades.count,2);
 assert.equal(aggregate.data.publishedGrades.average,27.5);
 assert.equal(personal.data.sampleSize,1);
 assert.equal(personal.data.quiz.answered,4);
 assert.equal(personal.data.quiz.correct,1);
 for(const result of [aggregate,personal]){
  assert.equal(result.hasData,true);
  assert.match(result.prompt,/^请分析这门课的(?:个人学习记录|班级学习情况)/);
  const body=JSON.stringify(result);
  for(const text of ['S001','PRIVATE',c.name,s.classes[0].name,s.quizQuestions[0].point,s.quizQuestions[0].material].filter(Boolean))
   assert.equal(body.includes(text),false,text);
  assert.ok(result.data.quiz.knowledgePoints.length);
  assert.ok(result.data.quiz.knowledgePoints.every(p=>Number.isInteger(p.index)&&!('point' in p)));
  assert.ok(!('scores' in result.data.publishedGrades));
 }
 for(const result of [generate([c,s.courses.find(x=>x.id===2)]),generate([c,{...sibling,classId:c.classId}]),generate([]),
   generate([c],{kind:'student',studentId:'S005'}),generate([c],{kind:'student',studentId:'S002'}),
   generate([c],{kind:'class'},s.users.find(u=>u.id==='S001'))]){
  assert.equal(result.hasData,false);
  assert.deepEqual(result.data,{});
  assert.equal(result.prompt,'');
 }
});
