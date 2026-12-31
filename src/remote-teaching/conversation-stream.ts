import {useCallback} from 'react';
import {conversationTaskSchema,tasksPath} from '../../shared/conversation-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {useTaskStream} from '../task-stream';
import {errorMessage,request,TeachingError} from './client.ts';

export function useConversationStream(me:Me,taskId:string){
 const read=useCallback((after:number,signal:AbortSignal)=>
  request(tasksPath+'/'+taskId+'?after='+after,conversationTaskSchema,me,signal),[me,taskId]);
 return useTaskStream(taskId,read,teachingIssue);
}
function teachingIssue(e:unknown){
 if(e instanceof TeachingError&&e.status<500&&e.status!==429)return errorMessage(e);
}
