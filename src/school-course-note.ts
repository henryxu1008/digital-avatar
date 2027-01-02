import {courseDiscussionNoteInput,courseDiscussionNoteView,resourceReceiptSchema,type CourseDiscussionNoteInput,type CourseDiscussionNoteView} from '../shared/resource-api.ts';
export type {CourseDiscussionNoteView} from '../shared/resource-api.ts';
import type {Me} from '../shared/teaching-api.ts';
import {request,TeachingError} from './remote-teaching/client.ts';
import {operationKey,reserveAction,confirmAction} from './school-paid-action.ts';

const path=(courseId:number,discussionId:string)=>'/resources/course-note/'+courseId+'/'+encodeURIComponent(discussionId);
export async function readCourseDiscussionNote(me:Me,courseId:number,discussionId:string,signal?:AbortSignal){
 const view=await request(path(courseId,discussionId),courseDiscussionNoteView,me,signal);
 if(view.courseId!==courseId||view.source.discussionId!==discussionId)throw new TeachingError(409,'课程答疑来源不一致。');
 return view;
}
export async function saveCourseDiscussionNote(me:Me,view:CourseDiscussionNoteView,content:string,signal?:AbortSignal){
 const body:CourseDiscussionNoteInput=courseDiscussionNoteInput.parse({source:view.source,expectedRevision:view.note?.revision??0,content});
 const key=operationKey(me,'course-discussion-note',{courseId:view.courseId,...body});
 const id=await reserveAction(key,crypto.randomUUID());
 const saved=await request(path(view.courseId,view.source.discussionId),resourceReceiptSchema,me,signal,{id,command:{kind:'courseDiscussionNote',body}});
 const current=await readCourseDiscussionNote(me,view.courseId,view.source.discussionId,signal);
 if(saved.requestId!==id||current.note?.resourceId!==saved.resourceId||current.note.revision!==saved.revision||!current.note.available||
    current.note.text!==body.content||current.source.digest!==view.source.digest||current.source.revision!==view.source.revision)
  throw new TeachingError(409,'笔记已变化，请保留修改并重新打开后核对。');
 await confirmAction(key,id);
 return current.note;
}
