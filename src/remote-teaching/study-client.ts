import {eventTypes,type StudyQuery} from '../../shared/study-events.ts';
import {studyResponseSchema,type Me,type StudyReport} from '../../shared/teaching-api.ts';
import {request,TeachingError} from './client.ts';

export type Filters=Pick<StudyQuery,'days'|'category'|'range'|'studentId'>&{pages:string[]};

export async function readReport(courseId:number,me:Me,filters:Filters,signal:AbortSignal):Promise<StudyReport|null>{
 const {days,studentId,range,category,pages}=filters;
 const query=new URLSearchParams({view:'timeline',days:String(days),range,pageSize:'10'});
 if(studentId)query.set('studentId',studentId);
 else if(me.role==='教师端')query.set('gradeBands','1');
 if(category)query.set('category',category);
 if(pages.length)query.set('before',pages[pages.length-1]);
 const data=await request('/courses/'+courseId+'/study?'+query,studyResponseSchema,me,signal);
 const learner=me.role==='学生端';
 const selected=learner?me.userId:studentId;
 const visible=new Set(data.students.map(s=>s.studentId));
 const outside=()=>new TeachingError(404,'学情记录已不在当前范围内。');
 if(data.courseId!==courseId||data.days!==days||selected&&!visible.has(selected)||
    learner&&(data.students.length!==1||studentId&&studentId!==me.userId))throw outside();
 if(!('timeline' in data)){
  // A pre-event server ignores studentId. Do not retain the class snapshot
  // when the teacher requested an individual, even for a one-person roster.
  return !learner&&studentId?null:data;
 }
 if(selected&&(data.students.length!==1||data.gradeBands)||data.timeline.range!==range||data.timeline.category!==category||
    data.timeline.items.some(e=>!visible.has(e.studentId)||category&&eventTypes[e.kind].category!==category))throw outside();
 if(data.gradeBands&&data.gradeBands.reduce((n,count)=>n+count,0)!==data.published)throw new Error('Invalid grade distribution');
 return data;
}
