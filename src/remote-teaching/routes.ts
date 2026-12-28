import type {Me,TeachingCourse} from '../../shared/teaching-api.ts';
import type {LearningPage} from './client.ts';
import {pagePath} from '../semantic-paths.ts';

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

// The workbench keeps its role-specific URL. As in /teaching, only a
// verified course and the top-level page may survive a reload.
export function readCampusView(me:Me,pathname:string|null,search:string):TeachingView{
 const query=new URLSearchParams(search);
 const course=me.role!=='管理端'&&pathname===pagePath(me.role,'作业与测验')&&
  me.courses.find(c=>String(c.id)===query.get('course'));
 return {
  courseId:course?course.id:me.courses[0]?.id,
  page:course&&query.get('view')==='new-assignment'&&allowed(me.role,course,'batch')?'batch':teachingHome(me)
 };
}

export function campusPath(me:Me,view:TeachingView,preview:boolean){
 if(me.role==='管理端')return teachingPath(view);
 const query=new URLSearchParams();
 if(preview)query.set('teaching','campus');
 if(view.courseId!==undefined)query.set('course',String(view.courseId));
 if(view.page==='batch')query.set('view','new-assignment');
 return pagePath(me.role,'作业与测验')+(query.size?'?'+query:'');
}
