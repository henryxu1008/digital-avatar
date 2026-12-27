import type {Course,Store,User} from './identity';
import {scopedState} from './identity';
import {studyEvidence} from './study-evidence';
import {reviewRows} from './study-review';
import {quizSummary} from './course-quiz';

export type TeacherStudyInsightTarget={kind:'class'}|{kind:'student';studentId:string};

export function teacherAIStudyInsightPrompt(store:Store,user:User,course:Course,selectedCourses:Course[]=[course],target:TeacherStudyInsightTarget={kind:'class'}){
 const scopedCourses=selectedCourses.length?selectedCourses:[course],courseIds=new Set(scopedCourses.map(c=>c.id));
 const eligibleIds=[...new Set(scopedCourses.flatMap(c=>store.classes.find(x=>x.id===c.classId)?.studentIds||[]))].filter(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'));
 const studentIds=target.kind==='student'&&eligibleIds.includes(target.studentId)?[target.studentId]:target.kind==='student'?[]:eligibleIds;
 const perStudent=studentIds.flatMap(id=>scopedCourses.map(c=>({evidence:studyEvidence(store,user,id,c.id),reviews:reviewRows(store,user,id,[c.id])})));
 const attempts=perStudent.flatMap(x=>x.evidence.attempts),quiz=quizSummary(attempts);
 const published=scopedState(store,user).works.filter(w=>courseIds.has(w.courseId)&&w.status==='已发布'&&studentIds.includes(w.studentId));
 const pendingReview=perStudent.reduce((n,x)=>n+x.reviews.filter(r=>r.status==='待复习'||r.status==='复习中').length,0);
 const averageScore=published.length?published.reduce((n,w)=>n+w.score,0)/published.length:null;
 const pointMap=new Map<string,{point:string;total:number;correct:number}>();
 for(const row of perStudent)for(const point of quizSummary(row.evidence.attempts).points){
  const old=pointMap.get(point.point)||{point:point.point,total:0,correct:0};old.total+=point.total;old.correct+=point.correct;pointMap.set(point.point,old);
 }
 const knowledgePoints=[...pointMap.values()].sort((a,b)=>a.correct/a.total-b.correct/b.total||b.total-a.total).slice(0,8).map(p=>({point:p.point,attempts:p.total,correct:p.correct,incorrect:p.total-p.correct,accuracy:Math.round(p.correct/p.total*100)}));
 const classNames=[...new Set(scopedCourses.map(c=>store.classes.find(x=>x.id===c.classId)?.name||c.classId))];
 const single=target.kind==='student';
 const studentName=single?store.users.find(item=>item.id===studentIds[0]&&item.role==='学生端')?.name||'该学生':'';
 const completedResources=perStudent.reduce((n,x)=>n+x.evidence.completed,0);
 const recordCounts={studentRecords:studentIds.length,quizAttempts:quiz.answered,publishedGrades:published.length,pendingReview,completedResources};
 const report=single?{
  course:course.name,analysisTarget:{type:'student',name:studentName,classes:classNames},scope:'指定学生的个人学习记录（不含学号或账号）',classes:classNames,sampleSize:studentIds.length,recordCounts,
  quiz:{answered:quiz.answered,correct:quiz.correct,incorrect:quiz.answered-quiz.correct,accuracy:quiz.answered?Math.round(quiz.correct/quiz.answered*100):null,knowledgePoints},
  publishedGrades:{count:published.length,average:averageScore===null?null:Number(averageScore.toFixed(1)),scores:published.map(w=>w.score)},
  review:{pending:pendingReview,completed:perStudent.reduce((n,x)=>n+x.reviews.filter(r=>r.status==='已完成复习'||r.status==='待自测验证'||r.status==='已通过自测').length,0)},completedResources
 }:{
  course:course.name,analysisTarget:{type:'class',classes:classNames},classes:classNames,studentCount:studentIds.length,sampleSize:studentIds.length,recordCounts,
  quiz:{answered:quiz.answered,correct:quiz.correct,accuracy:quiz.answered?Math.round(quiz.correct/quiz.answered*100):null,knowledgePoints},
  publishedGrades:{count:published.length,average:averageScore===null?null:Number(averageScore.toFixed(1))},pendingReview
 };
 const hasData=quiz.answered>0||published.length>0||pendingReview>0||completedResources>0;
 const summary=single
  ?`${classNames.join('、')} · 个人记录 · ${quiz.answered} 次自测作答 · ${published.length} 项已发布成绩 · ${pendingReview} 项待复习`
  :`${classNames.join('、')} · ${studentIds.length} 位学生 · ${quiz.answered} 次自测作答 · ${published.length} 项已发布成绩 · ${pendingReview} 项待复习`;
 const prompt=single
  ?'请分析这门课的个人学习记录。回答开头写出学生姓名，并用学生容易理解、尊重且直接面向学生的语气反馈（使用“你”来称呼），分为“学习记录概览”“知识点表现”“你可以先做什么”“给教师的支持建议”。只陈述记录能够支持的事实，标明样本量和局限；不要推断人格、能力、动机或心理状态，也不要给学生贴标签。'
  :'请分析这门课的班级学习情况。回答开头明确写出所分析的班级名称，分为“班级数据观察”“教学建议”“建议操作”。说明统计范围、样本量和数据事实；待复习数不等于未掌握人数，不推断任何学生个人情况或数据背后的原因。知识点样本较少时只建议继续观察，平均成绩只描述已发布成绩。建议必须对应数据；数据不足时说明缺少哪些记录。';
 return {hasData,summary,prompt,data:report};
}
