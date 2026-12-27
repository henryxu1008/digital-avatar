import type {Me,TeachingCourse} from '../../shared/teaching-api.ts';
import type {LearningPage} from './client.ts';

type Tab='list'|'batch'|'study'|'alerts'|'history'|'interventions'|'experiments'|LearningPage;
export type Page=Tab|number;
export type TeachingView={courseId:number|undefined;page:Page};

const paths:Record<Tab,string>={
 list:'assignments',batch:'new-assignment',study:'study',alerts:'alerts',history:'quiz-history',
 interventions:'interventions',experiments:'experiments',questions:'questions',quiz:'quiz',resources:'resources'
};
const tabs=Object.keys(paths) as Tab[];
export const teachingHome=(me:Me)=>me.role==='管理端'?'experiments':'list';

function allowed(role:Me['role'],course:TeachingCourse,tab:Tab){
 if(role==='管理端')return tab==='experiments';
 if(tab==='batch')return role==='教师端'&&course.phase!=='已结束';
 if(tab==='alerts')return role==='教师端';
 if(tab==='quiz'||tab==='resources'||tab==='history')return role==='学生端';
 return true;
}

// A URL can only select a course in the currently verified roster. A stale
// bookmark must not carry filters or private details into another course.
export function readTeachingView(me:Me,pathname:string|null):TeachingView{
 const match=pathname?.match(/^\/teaching\/courses\/([1-9]\d*)(?:\/([a-z-]+))?\/?$/);
 const course=match&&me.courses.find(c=>String(c.id)===match[1]);
 const tab=match&&tabs.find(t=>paths[t]===match[2]);
 return {
  courseId:course?.id??me.courses[0]?.id,
  page:course&&tab&&allowed(me.role,course,tab)?tab:teachingHome(me)
 };
}

// Only the top-level tab is shareable. Work details, drafts, student
// selections and journal recovery remain inside the authenticated board.
export function teachingPath({courseId,page}:TeachingView){
 if(courseId===undefined)return '/teaching';
 return '/teaching/courses/'+courseId+'/'+paths[typeof page==='number'?'list':page];
}
