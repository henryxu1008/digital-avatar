import type {Course,Store,User} from './identity.ts';
import {classStudyReport} from './class-study-analysis.ts';
import type {ClassStudyDays} from './class-study-analysis.ts';

// The same aggregate powers the class panel and the teaching-model draft.
// Do not include roster, user IDs, personal chat, answers, free-text student
// focus, materials or even class/course names in the automatically filled text.
export function teacherAIStudyInsightPrompt(store:Store,user:User,course:Course,days:ClassStudyDays=7,now=new Date()){
 const r=classStudyReport(store,user,course.classId,course.id,days,now);
 if(!r||!r.hasData)return {hasData:false,summary:'暂无可分析的授权课程学习记录',prompt:''};
 const report={scope:'单个授权班级课程｜当前工作台可见记录（可能仅本浏览器）',
  studentCount:r.total,activity:{days,from:r.from,to:r.to,activeStudents:r.active,dayActive:r.trend.map(d=>d.active),questions:r.trend.reduce((n,d)=>n+d.questions,0),quizEvents:r.trend.reduce((n,d)=>n+d.quizzes,0),resources:r.trend.reduce((n,d)=>n+d.resources,0),submissionEvents:r.trend.reduce((n,d)=>n+d.submissions,0)},
  history:{submission:r.submission,quiz:r.quiz,publishedGrades:{...r.grades,average:r.grades.average===null?null:Number(r.grades.average.toFixed(1))},pendingReview:r.pending},
  knowledgePoints:r.knowledge.slice(0,6).map((p,i)=>({index:i+1,recognized:p.recognized,answered:p.answered,correct:p.correct,accuracy:p.accuracy,studentCoverage:p.studentCoverage,enough:p.enough})),otherKnowledgePointCount:Math.max(0,r.knowledge.length-6)};
 return {hasData:true,summary:r.total+' 位学生 · '+r.active+' 人近 '+days+' 天活跃 · '+r.quiz.answered+' 道最近自测作答 · '+r.grades.published+' 项已发布成绩 · '+r.pending+' 项待复习',
  prompt:'请根据以下匿名汇总数据分析课程学情，按「数据观察」「教学建议」「建议操作」分节。明确数据仅来自当前工作台可见的一个班级课程，学习行为按指定日期统计，作业、自测及已发布成绩为全部可见历史；自测是每位学生每题最近作答。只描述数据与样本量，不推断个人能力、未掌握人数、排名或原因，不把无记录当作低表现。知识点编号对应班级学情页观察条目，不猜名称；样本不足或未关联题库只建议继续观察。建议由教师复核，不能直接更改成绩或发布干预。\n\n匿名课程学情数据：'+JSON.stringify(report)};
}
