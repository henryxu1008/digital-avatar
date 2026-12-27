import type {Store,User} from './identity.ts';
import {activeUser,courseIds,scopedState} from './identity.ts';
import {assignmentMistakes,formatItemAnswer} from './assignment-items.ts';
import {studyEvidence} from './study-evidence.ts';
import {studentQuestions,quizAttemptAnswer,quizAttemptExpectedAnswer,quizAttemptIsCorrect} from './course-quiz.ts';
import {artifactsFor} from './learning-artifacts.ts';
import type {QuizAttempt} from './course-quiz.ts';
export type ReviewRecord={startedAt:string;reviewedAt?:string};
export type ReviewStatus='待复习'|'复习中'|'已完成复习'|'待自测验证'|'已通过自测';
export type ReviewRow={id:string;courseId:number;material?:string;point?:string;title:string;source:'作业与测验'|'自主自测';sourceTitle:string;answer:string;reference?:string;explanation:string;grade?:string;workId?:number;workItemId?:string;quizId?:string;quizVersion?:number;studioArtifactId?:string;status:ReviewStatus;testIds:string[]};
export function reviewRows(s:Store,viewer:User,studentId:string,cids:number[],attemptFilter?:(attempt:QuizAttempt)=>boolean):ReviewRow[]{
 const v=activeUser(s,viewer.id),u=activeUser(s,studentId);
 if(!v||u?.role!=='学生端'||!(v.role==='教师端'||v.role==='学生端'&&v.id===u.id))return [];
 const allowed=cids.filter(cid=>courseIds(s,v).includes(cid)&&courseIds(s,u).includes(cid));
 const records=s.personal[u.id]?.reviewRecords||{},works=scopedState(s,u).works.filter(w=>allowed.includes(w.courseId)),rows:ReviewRow[]=[];
 for(const cid of allowed){
 const evidence=studyEvidence(s,v,u.id,cid).attempts,attempts=attemptFilter?evidence.filter(attemptFilter):evidence,questions=studentQuestions(s,u,cid);
 const latest=(id:string,version?:number)=>attempts.filter(a=>a.questionId===id&&(version===undefined||a.version===version)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
 const status=(id:string,testIds:string[],since?:string,quizVersion?:number):ReviewStatus=>{
 const r=records[id],start=r?.startedAt||since;
 if(start&&testIds.length&&testIds.every(qid=>{const q=questions.find(q=>q.id===qid),a=latest(qid,quizVersion??q?.version);return !!a&&a.createdAt>=start&&quizAttemptIsCorrect(a)}))return '已通过自测';
 if(r?.reviewedAt&&testIds.some(qid=>{const a=latest(qid,quizVersion??questions.find(q=>q.id===qid)?.version);return !!a&&a.createdAt>r.reviewedAt!&&!quizAttemptIsCorrect(a)}))return '待复习';
 return r?.reviewedAt?(testIds.length?'待自测验证':'已完成复习'):r?'复习中':'待复习';
 };
 for(const a of assignmentMistakes(works.filter(w=>w.courseId===cid))){
 const q=a.item,id='work:'+a.id;
 const related=questions.filter(x=>q.sourceQuestion?x.id===q.sourceQuestion.id&&x.version===q.sourceQuestion.version:!!q.point&&x.point===q.point&&(!q.material||x.material===q.material)).map(x=>x.id);
 rows.push({id,courseId:cid,material:q.material,point:q.point,title:q.question,source:'作业与测验',sourceTitle:a.title,answer:formatItemAnswer(q,q.answer)||'未提交',reference:q.releaseAnswer?q.referenceAnswer:undefined,explanation:[q.comment,q.releaseAnswer?q.explanation:undefined].filter(Boolean).join('\n'),grade:q.awarded+'/'+q.max+'分',workId:a.workId,workItemId:q.id,status:status(id,related),testIds:related});
 }
 const groups=new Map<string,QuizAttempt[]>();
 for(const a of attempts){const k=a.questionId+':'+a.version;groups.set(k,[...(groups.get(k)||[]),a])}
 for(const list of groups.values()){
 const sorted=[...list].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),last=sorted[0],id='quiz:'+cid+':'+last.questionId+':'+last.version;
 const wrong=sorted.find(a=>!quizAttemptIsCorrect(a));if(!wrong&&!records[id])continue;
 const a=wrong||last,live=questions.some(q=>q.id===a.questionId&&q.version===a.version),testIds=live?[a.questionId]:[];const studioArtifactId=artifactsFor(s,u).find(x=>x.courseId===cid&&x.studio?.kind==='自测题'&&a.questionId.startsWith('studio:'+x.id+':'))?.id;
 // A corrected attempt verifies this particular question, never an entire chapter.
 const r=records[id];const state=quizAttemptIsCorrect(last)&&(wrong||r)?'已通过自测':r&&last.createdAt>r.startedAt&&(r.reviewedAt?last.createdAt>r.reviewedAt:true)?'待复习':status(id,testIds,a.createdAt,a.version);
 rows.push({id,courseId:cid,material:a.material,point:a.point,title:a.question,source:'自主自测',sourceTitle:a.point,answer:quizAttemptAnswer(a),reference:quizAttemptExpectedAnswer(a),explanation:a.explanation,quizId:a.questionId,quizVersion:a.version,studioArtifactId,status:state,testIds});
 }
 }
 const order:Record<ReviewStatus,number>={'待复习':0,'复习中':1,'待自测验证':2,'已完成复习':3,'已通过自测':4};
 return rows.sort((a,b)=>order[a.status]-order[b.status]);
}
export function saveReviewProgress(s:Store,user:User,id:string,action:'start'|'finish',now=new Date().toISOString()):Store{
 const u=activeUser(s,user.id);if(u?.role!=='学生端'||!Number.isFinite(Date.parse(now)))return s;
 const row=reviewRows(s,u,u.id,courseIds(s,u)).find(r=>r.id===id);if(!row||row.status==='已通过自测')return s;
 const p=s.personal[u.id],all=p.reviewRecords||{},old=all[id];
 if(action==='finish'&&(!old||row.status!=='复习中')||action==='start'&&old&&row.status!=='待复习')return s;
 const record:ReviewRecord=action==='start'?{startedAt:now}:{...old!,reviewedAt:now};
 return {...s,personal:{...s.personal,[u.id]:{...p,reviewRecords:{...all,[id]:record}}}};
}
