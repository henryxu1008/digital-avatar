import type {Course,Store,User} from './identity';
import {scopedState} from './identity';
import {studyEvidence} from './study-evidence';
import {reviewRows} from './study-review';
import {quizSummary} from './course-quiz';

export function teacherAIStudyInsightPrompt(store:Store,user:User,course:Course){
 const cls=store.classes.find(x=>x.id===course.classId);
 const studentIds=(cls?.studentIds||[]).filter(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'));
 const perStudent=studentIds.map(id=>({evidence:studyEvidence(store,user,id,course.id),reviews:reviewRows(store,user,id,[course.id])}));
 const attempts=perStudent.flatMap(x=>x.evidence.attempts),quiz=quizSummary(attempts);
 const published=scopedState(store,user).works.filter(w=>w.courseId===course.id&&w.status==='已发布'&&studentIds.includes(w.studentId));
 const pendingReview=perStudent.reduce((n,x)=>n+x.reviews.filter(r=>r.status==='待复习'||r.status==='复习中').length,0);
 const averageScore=published.length?published.reduce((n,w)=>n+w.score,0)/published.length:null;
 const pointMap=new Map<string,{point:string;total:number;correct:number}>();
 for(const row of perStudent)for(const point of quizSummary(row.evidence.attempts).points){
  const old=pointMap.get(point.point)||{point:point.point,total:0,correct:0};old.total+=point.total;old.correct+=point.correct;pointMap.set(point.point,old);
 }
 const knowledgePoints=[...pointMap.values()].sort((a,b)=>a.correct/a.total-b.correct/b.total||b.total-a.total).slice(0,6).map(p=>({point:p.point,attempts:p.total,accuracy:Math.round(p.correct/p.total*100)}));
 const report={course:course.name,class:cls?.name||course.classId,studentCount:studentIds.length,quiz:{answered:quiz.answered,correct:quiz.correct,accuracy:quiz.answered?Math.round(quiz.correct/quiz.answered*100):null,knowledgePoints},publishedGrades:{count:published.length,average:averageScore===null?null:Number(averageScore.toFixed(1))},pendingReview};
 return {
  hasData:quiz.answered>0||published.length>0||pendingReview>0,
  summary:`${studentIds.length} 位学生 · ${quiz.answered} 次自测作答 · ${published.length} 项已发布成绩 · ${pendingReview} 项待复习`,
  prompt:'请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。请在回答中按「数据观察」「教学建议」「建议操作」分节。数据观察须说明统计范围、样本量和数据事实；不把待复习数当成未掌握人数，不推断学生个人情况，不臆测数据背后的原因。知识点样本较少时只建议继续观察，不下结论；平均成绩只描述已发布成绩。建议必须对应输入中的数据。若数据不足，请指出还缺少哪些记录。\n\n匿名课程学情数据：'+JSON.stringify(report)
 };
}
