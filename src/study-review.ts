import {upstreamPracticeEnabled} from '../shared/upstream-questions.ts';
import {quizAttemptIsCorrect,quizAttemptAnswer,quizAttemptExpectedAnswer} from './quiz-attempt.ts';
import {studyTime} from './study-time.ts';
import type {Store,User,Work} from './identity.ts';
import {activeUser,courseIds,scopedState} from './identity.ts';
import {assignmentMistakes,formatItemAnswer,studentWork} from './assignment-items.ts';
import {studyEvidence} from './study-evidence.ts';
import {studentQuestions} from './course-quiz.ts';
import {artifactsFor} from './learning-artifacts.ts';
import type {QuizAttempt,QuizQuestion} from './course-quiz.ts';
export type ReviewRecord={startedAt:string;reviewedAt?:string};
export type ReviewStatus='待复习'|'复习中'|'已完成复习'|'待自测验证'|'已通过自测';
export type ReviewRow={id:string;courseId:number;material?:string;point?:string;title:string;source:'作业与测验'|'自主自测';sourceTitle:string;answer:string;reference?:string;explanation:string;grade?:string;workId?:number;workItemId?:string;quizId?:string;quizVersion?:number;studioArtifactId?:string;status:ReviewStatus;testIds:string[]};
export function reviewRows(s:Store,viewer:User,studentId:string,cids:number[],attemptFilter?:(attempt:QuizAttempt)=>boolean):ReviewRow[]{
 const v=activeUser(s,viewer.id),u=activeUser(s,studentId);
 if(!v||u?.role!=='学生端'||!(v.role==='教师端'||v.role==='学生端'&&v.id===u.id))return [];
 const allowed=cids.filter(cid=>courseIds(s,v).includes(cid)&&courseIds(s,u).includes(cid));
 const works=scopedState(s,u).works,rows:ReviewRow[]=[];
 for(const cid of allowed){
 const evidence=studyEvidence(s,v,u.id,cid).attempts,attempts=attemptFilter?evidence.filter(attemptFilter):evidence,questions=studentQuestions(s,u,cid);
 rows.push(...courseReviewRows(s,u,cid,attempts,works.filter(w=>w.courseId===cid),questions));
 }
 const order:Record<ReviewStatus,number>={'待复习':0,'复习中':1,'待自测验证':2,'已完成复习':3,'已通过自测':4};
 return rows.sort((a,b)=>order[a.status]-order[b.status]);
}

// Reuse the already partitioned and time-bounded course snapshot. Teachers
// need review counts only, never the student's answers or Studio links.
export function reviewRowsForStudy(s:Store,teacher:User,studentId:string,cid:number,attempts:QuizAttempt[],works:Work[],questions:QuizQuestion[]){
 const v=activeUser(s,teacher.id),u=activeUser(s,studentId);
 if(v?.role!=='教师端'||u?.role!=='学生端'||!courseIds(s,v).includes(cid)||!courseIds(s,u).includes(cid))return [];
 return courseReviewRows(s,u,cid,attempts.filter(a=>a.courseId===cid&&a.studentId===studentId),
  works.filter(w=>w.courseId===cid&&w.studentId===studentId).map(studentWork),
  questions.filter(q=>q.courseId===cid&&upstreamPracticeEnabled(q)),true).map(({status})=>({status}));
}

type ReviewQuestion=Pick<QuizQuestion,'id'|'version'|'point'|'material'>;
function courseReviewRows(s:Store,u:User,cid:number,attempts:QuizAttempt[],works:Work[],questions:ReviewQuestion[],summary=false){
 const records=s.personal[u.id]?.reviewRecords||{},rows:ReviewRow[]=[];
 const versions=new Map(questions.map(q=>[q.id,q.version]));
 const groups=new Map<string,{last:QuizAttempt;time:number;wrong?:QuizAttempt;wrongTime:number}>();
 for(const a of attempts){
  const time=studyTime(a.createdAt);
  if(!Number.isFinite(time))continue;
  const key=a.questionId+':'+a.version,group=groups.get(key)??{last:a,time,wrongTime:-Infinity};
  if(time>group.time){group.last=a;group.time=time}
  if(!quizAttemptIsCorrect(a)&&time>group.wrongTime){group.wrong=a;group.wrongTime=time}
  groups.set(key,group);
 }
 const latest=(id:string,version=versions.get(id))=>groups.get(id+':'+version);
 const status=(id:string,testIds:string[],since?:string,quizVersion?:number):ReviewStatus=>{
 const r=records[id],start=r?.startedAt||since;
 if(start&&testIds.length&&testIds.every(qid=>{const a=latest(qid,quizVersion);return !!a&&a.time>=Date.parse(start)&&quizAttemptIsCorrect(a.last)}))return '已通过自测';
 if(r?.reviewedAt&&testIds.some(qid=>{const a=latest(qid,quizVersion);return !!a&&a.time>Date.parse(r.reviewedAt!)&&!quizAttemptIsCorrect(a.last)}))return '待复习';
 return r?.reviewedAt?(testIds.length?'待自测验证':'已完成复习'):r?'复习中':'待复习';
 };
 for(const a of assignmentMistakes(works)){
 const q=a.item,id='work:'+a.id;
 const related=questions.filter(x=>q.sourceQuestion?x.id===q.sourceQuestion.id&&x.version===q.sourceQuestion.version:!!q.point&&x.point===q.point&&(!q.material||x.material===q.material)).map(x=>x.id);
 rows.push({id,courseId:cid,material:q.material,point:q.point,title:q.question,source:'作业与测验',sourceTitle:a.title,answer:formatItemAnswer(q,q.answer)||'未提交',reference:q.releaseAnswer?q.referenceAnswer:undefined,explanation:[q.comment,q.releaseAnswer?q.explanation:undefined].filter(Boolean).join('\n'),grade:q.awarded+'/'+q.max+'分',workId:a.workId,workItemId:q.id,status:status(id,related),testIds:related});
 }
 let artifacts:ReturnType<typeof artifactsFor>|undefined;
 for(const {last,wrong,time} of groups.values()){
 const id='quiz:'+cid+':'+last.questionId+':'+last.version;
 if(!wrong&&!records[id])continue;
 const a=wrong||last,testIds=versions.get(a.questionId)===a.version?[a.questionId]:[];
 if(!summary&&a.questionId.startsWith('studio:'))artifacts??=artifactsFor(s,u).filter(x=>x.courseId===cid&&x.studio?.kind==='自测题');
 const studioArtifactId=artifacts?.find(x=>a.questionId.startsWith('studio:'+x.id+':'))?.id;
 // A corrected attempt verifies this particular question, never an entire chapter.
 const r=records[id];
 const state=quizAttemptIsCorrect(last)&&(wrong||r)?'已通过自测':r&&time>Date.parse(r.startedAt)&&(!r.reviewedAt||time>Date.parse(r.reviewedAt))?'待复习':status(id,testIds,a.createdAt,a.version);
 rows.push({id,courseId:cid,material:a.material,point:a.point,title:a.question,source:'自主自测',sourceTitle:a.point,answer:quizAttemptAnswer(a),reference:quizAttemptExpectedAnswer(a),explanation:a.explanation,quizId:a.questionId,quizVersion:a.version,studioArtifactId,status:state,testIds});
 }
 return rows;
}
export function saveReviewProgress(s:Store,user:User,id:string,action:'start'|'finish',now=new Date().toISOString()):Store{
 const u=activeUser(s,user.id);if(u?.role!=='学生端'||!Number.isFinite(Date.parse(now)))return s;
 const row=reviewRows(s,u,u.id,courseIds(s,u)).find(r=>r.id===id);if(!row||row.status==='已通过自测')return s;
 const p=s.personal[u.id],all=p.reviewRecords||{},old=all[id];
 if(action==='finish'&&(!old||row.status!=='复习中')||action==='start'&&old&&row.status!=='待复习')return s;
 const record:ReviewRecord=action==='start'?{startedAt:now}:{...old!,reviewedAt:now};
 return {...s,personal:{...s.personal,[u.id]:{...p,reviewRecords:{...all,[id]:record}}}};
}
