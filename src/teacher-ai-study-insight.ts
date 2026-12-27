import type {Course,Store,User} from './identity.ts';
import {isCurrentStudyInsightText,studyInsightPromptPrefix,studyInsightPromptSeparator} from './identity.ts';
import {classStudyReport,classStudyWindows} from './class-study-analysis.ts';
import type {ClassStudyDays} from './class-study-analysis.ts';
import {scopedState} from './identity.ts';
import {studyEvidence} from './study-evidence.ts';
import {reviewRows} from './study-review.ts';
import {quizSummary} from './course-quiz.ts';

const insightSeparator=studyInsightPromptSeparator;
const currentPrefix=studyInsightPromptPrefix;
const legacyPrefix='请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。';
export const isGeneratedStudyInsight=(text:string)=>isCurrentStudyInsightText(text.trimStart())||text.trimStart().startsWith(legacyPrefix)&&text.includes(insightSeparator);
export class StudyInsightDraftStaleError extends Error{constructor(){super('匿名学情汇总已过期或范围已变化，未发送。请重新生成并核对当前数据。')}}
export type StudyInsightDraft={courseId:number;classId:string;days:ClassStudyDays;prompt:string};
export function validStudyInsightDraft(value:unknown):value is StudyInsightDraft{
 if(!value||typeof value!=='object')return false;
 const draft=value as Partial<StudyInsightDraft>;
 return typeof draft.courseId==='number'&&Number.isSafeInteger(draft.courseId)&&typeof draft.classId==='string'&&!!draft.classId&&classStudyWindows.includes(draft.days as ClassStudyDays)&&typeof draft.prompt==='string'&&draft.prompt.length<=2000&&draft.prompt.startsWith(currentPrefix)&&isGeneratedStudyInsight(draft.prompt);
}
export function studyInsightDraftCurrent(store:Store,user:User,course:Course,draft:StudyInsightDraft,now=new Date()){
 if(!validStudyInsightDraft(draft)||draft.courseId!==course.id||draft.classId!==course.classId)return false;
 const current=teacherAIStudyInsightPrompt(store,user,course,draft.days,now);
 return current.hasData&&current.prompt===draft.prompt;
}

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
 const instruction=currentPrefix+'，按「数据观察」「教学建议」「建议操作」分节。明确数据仅来自当前工作台可见的一个班级课程，学习行为按指定日期统计，作业、自测及已发布成绩为全部可见历史；自测是每位学生每题最近作答。只描述数据与样本量，不推断个人能力、未掌握人数、排名或原因，不把无记录当作低表现。知识点编号对应班级学情页观察条目，不猜名称；样本不足或未关联题库只建议继续观察。建议由教师复核，不能直接更改成绩或发布干预。';
 let prompt=instruction+insightSeparator+JSON.stringify(report);
 while(prompt.length>2000&&report.knowledgePoints.length){report.knowledgePoints.pop();report.otherKnowledgePointCount++;prompt=instruction+insightSeparator+JSON.stringify(report)}
 if(prompt.length>2000)return {hasData:false,summary:'当前课程匿名汇总超出教学问题长度限制',prompt:''};
 return {hasData:true,summary:r.total+' 位学生 · '+r.active+' 人近 '+days+' 天活跃 · '+r.quiz.answered+' 道最近自测作答 · '+r.grades.published+' 项已发布成绩 · '+r.pending+' 项待复习',prompt};
}

export type TeacherStudyInsightTarget={kind:'class'}|{kind:'student';studentId:string};

export function teacherAIStudyInsightMultiScopePrompt(store:Store,user:User,course:Course,selectedCourses:Course[]=[course],target:TeacherStudyInsightTarget={kind:'class'}){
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
