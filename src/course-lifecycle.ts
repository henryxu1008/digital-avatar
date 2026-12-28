import type {Course,Work} from './identity.ts';

export type TeachingStatus=NonNullable<Course['teachingStatus']>;
type SubmissionCourse=Pick<Course,'teachingStatus'|'teachingCancellation'>;
export const coursePhase=(course?:SubmissionCourse):TeachingStatus=>course?.teachingStatus||'进行中';
export const canPublishCourseWork=(course?:Course)=>!!course&&!course.teachingCancellation&&coursePhase(course)!=='已结束';
export const canSubmitCourseWork=(course?:Course)=>!!course&&!course.teachingCancellation&&coursePhase(course)==='进行中';
export function validTeachingDate(value:string){
 return !value||(/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value);
}
export function validTeachingDates(start='',end=''){
 return validTeachingDate(start)&&validTeachingDate(end)&&(!start||!end||start<=end);
}
export function submissionIssue(course?:SubmissionCourse,dueAt?:string){
 if(!course)return '课程不存在或已失去授权';
 if(course.teachingCancellation)return '本班课程已取消';
 if(coursePhase(course)==='未开始')return '课程尚未开课，开课后可提交';
 if(coursePhase(course)==='已结束')return '课程已结课，提交已关闭';
 if(dueAt&&Number.isFinite(Date.parse(dueAt))&&Date.now()>Date.parse(dueAt))return '已超过提交截止时间';
 return '';
}
export function studentWorkStatus(work:Pick<Work,'status'|'dueAt'>,course?:SubmissionCourse){
 if(work.status!=='待提交')return work.status==='已发布'?'已出成绩':work.status==='待发布'?'待出成绩':work.status;
 if(!course)return '授权失效';
 if(coursePhase(course)==='未开始')return '待开课';
 if(coursePhase(course)==='已结束')return '已关闭';
 return submissionIssue(course,work.dueAt)?'已截止':'待提交';
}
export function actionableWork(work:Work,course?:Course){
 return work.status==='待提交'&&!submissionIssue(course,work.dueAt);
}
export function experimentSubmissionIssue(course:Course|undefined,dueDate?:string){
 return submissionIssue(course,dueDate?dueDate+'T23:59:59':undefined);
}
export function localDay(d=new Date()){
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
export function courseReminder(course:Course,today=localDay()){
 if(course.teachingCancellation)return '';
 const snooze=course.teachingReminderSnoozed;
 const planned=coursePhase(course)==='未开始'?course.teachingStartDate:coursePhase(course)==='进行中'?course.teachingEndDate:undefined;
 const kind=coursePhase(course)==='未开始'?'开课':'结课';
 if(course.teachingReminderMuted?.includes(kind))return '';
 if(snooze&&snooze.kind===kind&&snooze.date===planned&&snooze.until>today)return '';
 if(coursePhase(course)==='未开始'&&course.teachingStartDate&&course.teachingStartDate<=today)return '已到计划开课日期，请确认是否开课';
 if(coursePhase(course)==='进行中'&&course.teachingEndDate&&course.teachingEndDate<=today)return '已到计划结课日期，请确认是否结课';
 return '';
}
export function pendingCourseWork(works:Work[],runs:{courseId?:number;status:string}[],id:number){
 const tasks=works.filter(w=>w.courseId===id),experiments=runs.filter(r=>r.courseId===id);
 return {unsubmitted:tasks.filter(w=>w.status==='待提交').length,grading:tasks.filter(w=>w.status==='待批阅').length,
  unpublished:tasks.filter(w=>w.status==='待发布').length,acceptance:experiments.filter(r=>['待验收','待平台终验'].includes(r.status)).length,
  unfinished:experiments.filter(r=>['待开始','进行中','需补充'].includes(r.status)).length};
}
