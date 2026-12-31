import {assignmentCourseKey} from './assignment-items.ts';
import type {Course,Store,User} from './identity.ts';
import {teachingQuestionLimit} from '../shared/teaching-limits.mjs';
import {isGeneratedStudyInsight,studyInsightPromptPrefix,studyInsightPromptSeparator} from './identity.ts';
import {classStudyReport,classStudyScope,classStudyWindows,publishedGradeSummary,teacherCourseActivity,teacherQuizSummary} from './class-study-analysis.ts';
import type {ClassStudyDays} from './class-study-analysis.ts';


const insightSeparator=studyInsightPromptSeparator;
const maxQuestion=teachingQuestionLimit('学情分析');
const currentPrefix=studyInsightPromptPrefix;
export {isGeneratedStudyInsight};
export class StudyInsightDraftStaleError extends Error{constructor(){super('匿名学情汇总已过期或范围已变化，未发送。请重新生成并核对当前数据。')}}
export type StudyInsightDraft={courseId:number;classId:string;days:ClassStudyDays;prompt:string};
export function validStudyInsightDraft(value:unknown):value is StudyInsightDraft{
 if(!value||typeof value!=='object')return false;
 const draft=value as Partial<StudyInsightDraft>;
 return typeof draft.courseId==='number'&&Number.isSafeInteger(draft.courseId)&&typeof draft.classId==='string'&&!!draft.classId&&classStudyWindows.includes(draft.days as ClassStudyDays)&&typeof draft.prompt==='string'&&draft.prompt.length<=maxQuestion&&draft.prompt.startsWith(currentPrefix)&&isGeneratedStudyInsight(draft.prompt);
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
 while(prompt.length>maxQuestion&&report.knowledgePoints.length){report.knowledgePoints.pop();report.otherKnowledgePointCount++;prompt=instruction+insightSeparator+JSON.stringify(report)}
 if(prompt.length>maxQuestion)return {hasData:false,summary:'当前课程匿名汇总超出教学问题长度限制',prompt:''};
 return {hasData:true,summary:r.total+' 位学生 · '+r.active+' 人近 '+days+' 天活跃 · '+r.quiz.answered+' 道最近自测作答 · '+r.grades.published+' 项已发布成绩 · '+r.pending+' 项待复习',prompt};
}

export type TeacherStudyInsightTarget={kind:'class'}|{kind:'student';studentId:string};

// The workspace keeps the selected class and learner locally. The model gets
// only counts and numbered observations from the same authorized teacher view.
export function teacherAIStudyInsightMultiScopePrompt(store:Store,user:User,course:Course,
 selectedCourses:Course[]=[course],target:TeacherStudyInsightTarget={kind:'class'},now=new Date()){
 const unavailable={hasData:false,summary:'暂无可分析的授权课程学习记录',prompt:'',data:{}};
 const {teacher,courses}=classStudyScope(store,user);
 const anchor=courses.find(c=>c.id===course.id&&c.classId===course.classId);
 if(!teacher||!anchor||!selectedCourses.length||!Number.isFinite(now.getTime()))return unavailable;
 const selected=new Map<number,Course>();
 for(const requested of selectedCourses){
  const current=courses.find(c=>c.id===requested.id&&c.classId===requested.classId&&assignmentCourseKey(c)===assignmentCourseKey(anchor));
  if(!current)return unavailable;
  selected.set(current.id,current);
 }
 const rows=[...selected.values()].flatMap(c=>{
  const activity=teacherCourseActivity(store,teacher,c.id,store.works,now);
  return [...activity.values()].filter(row=>target.kind==='class'||row.id===target.studentId);
 });
 const sampleSize=new Set(rows.map(row=>row.id)).size;
 if(!sampleSize)return unavailable;
 const quiz=teacherQuizSummary(rows.flatMap(row=>row.latest));
 const {published,scores,average}=publishedGradeSummary(rows.flatMap(row=>row.works));
 const pendingReview=rows.reduce((n,row)=>n+row.reviews.filter(r=>r.status==='待复习'||r.status==='复习中').length,0);
 const completedResources=rows.reduce((n,row)=>n+row.completedResources,0);
 if(!quiz.answered&&!published.length&&!pendingReview&&!completedResources)return unavailable;
 const single=target.kind==='student';
 const knowledgePoints=quiz.points.slice(0,8).map((p,i)=>({index:i+1,recognized:p.recognized,attempts:p.answered,
  correct:p.correct,incorrect:p.answered-p.correct,accuracy:p.accuracy,studentCoverage:p.studentCoverage,enough:p.enough}));
 const data={
  analysisTarget:{type:single?'student':'class'},sampleSize,
  recordCounts:{studentRecords:sampleSize,quizAttempts:quiz.answered,publishedGrades:published.length,pendingReview,completedResources},
  quiz:{answered:quiz.answered,correct:quiz.correct,incorrect:quiz.answered-quiz.correct,
   accuracy:quiz.answered?Math.round(quiz.correct/quiz.answered*100):null,knowledgePoints,otherKnowledgePointCount:quiz.points.length-knowledgePoints.length},
  publishedGrades:{count:published.length,valid:scores.length,average:average===null?null:Number(average.toFixed(1))},
  review:{pending:pendingReview,completed:rows.reduce((n,row)=>n+row.reviews.filter(r=>
   r.status==='已完成复习'||r.status==='待自测验证'||r.status==='已通过自测').length,0)}
 };
 const summary=(single?'个人记录':sampleSize+' 位学生')+' · '+quiz.answered+' 道最近自测作答 · '+published.length+' 项已发布成绩 · '+pendingReview+' 项待复习';
 const instruction=single
  ?'请分析这门课的个人学习记录。用“你”直接称呼学生，分为“学习记录概览”“知识点表现”“你可以先做什么”“给教师的支持建议”。不推断人格、能力、动机或心理状态。'
  :'请分析这门课的班级学习情况。分为“班级数据观察”“教学建议”“建议操作”。待复习数不等于未掌握人数，不推断学生个人情况或原因。';
 const prompt=instruction+'只描述当前工作台可见的匿名统计，标明样本量及局限。自测按每门课每位学生每题最近一次作答统计，只统计已发布成绩。知识点按编号引用，样本不足或未关联题库时只建议继续观察。不要猜测人员、班级、课程或知识点名称。所有建议须由教师复核。';
 return {hasData:true,summary,prompt,data};
}
