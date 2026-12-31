import {applyWorkspaceSettings,readWorkspaceSettings} from './workspace-settings.ts';
import type {Me} from '../shared/teaching-api.ts';
import {meSchema} from '../shared/teaching-api.ts';
import {groupForAdminPage} from './admin-roles.ts';
import {emptyPersonal,type Store,type User} from './identity.ts';
import {actorKey,request,TeachingError} from './remote-teaching/client.ts';
import {loadSchoolAssignments} from './school-assignments.ts';
import {schoolSession} from './school-session.ts';

import {administration} from './school-permissions.ts';

// A remote workspace has no local project, sample passwords, or default
// balances. All identifiers come from the authorized snapshot.
export function schoolProjection(me?:Me):Store{
 const store:Store={users:[],courses:[],classes:[],orgs:[],personal:Object.create(null),models:[],works:[],audits:[],notices:[]};
 if(!me)return store;
 store.school=me;
 const admin=me.role==='管理端',teacher=me.role==='教师端';
 const actor:User={id:me.userId,name:me.name,role:me.role,status:'启用',access:admin?'受限管理':'普通',
  orgId:'school',phone:'',...(admin?{adminRoleId:'school'}:{})};
 store.users.push(actor);
 store.orgs.push({id:'school',name:me.school});
 store.personal[actor.id]=emptyPersonal();
 if(admin){
  const pages=[...new Set((me.permissions??[]).flatMap(p=>administration[p]??[]))];
  const groups=[...new Set(pages.map(groupForAdminPage).filter((g):g is string=>!!g))];
  store.adminRoles=[{id:'school',name:'学校授权',enabled:true,pages,groups}];
 }
 if(admin&&me.permissions?.includes('models:manage')&&me.routingTargets){
  for(const p of me.routingTargets.people)store.users.push({...p,status:'启用',access:'普通',orgId:'school',phone:''});
  for(const c of me.routingTargets.courses){
   if(me.courses.some(assigned=>assigned.id===c.id))continue;
   const classId='course:'+c.id;
   store.classes.push({id:classId,name:c.className,orgId:'school',teacherId:'',studentIds:[]});
   store.courses.push({id:c.id,name:c.name,courseGroupId:c.groupId||undefined,classId,
    teacher:'',welcome:'',thinking:false,search:false,materials:[]});
  }
 }
 const known=new Set([actor.id]);
 for(const course of me.courses){
  const classId='course:'+course.id,students=teacher?course.students??[]:me.role==='学生端'?[actor]:[];
  for(const {id,name} of students)if(!known.has(id)){
   known.add(id);
   store.users.push({id,name,role:'学生端',status:'启用',access:'普通',orgId:'school',phone:''});
  }
  const teacherIds=teacher?[actor.id]:[];
  store.classes.push({id:classId,name:course.className,orgId:'school',teacherId:teacher?actor.id:'',teacherIds,
   studentIds:students.map(s=>s.id)});
  store.courses.push({id:course.id,name:course.name,courseGroupId:course.groupId||undefined,classId,
   teacher:teacher?actor.name:'',teacherIds,semester:course.term,academicYear:course.academicYear,teachingStatus:course.phase,
   ...(course.plan?{teachingStartDate:course.plan.start,teachingEndDate:course.plan.end,
    teachingReminderMuted:course.plan.muted,teachingReminderSnoozed:course.plan.snoozed}:{}),
   welcome:'',thinking:false,search:false,materials:teacher?course.materials??[]:[]});
 }
 return store;
}

export async function loadWorkspace(signal:AbortSignal,prior?:Me){
 if(schoolSession&&await schoolSession.check(signal)!=='active')return schoolProjection();
 const me=await request('/me?workspace=upstream',meSchema,undefined,signal);
 if(prior&&actorKey(prior)!==actorKey(me))throw new TeachingError(401,'登录身份已变化。');
 let projection=schoolProjection(me);
 if(me.role!=='管理端'||me.permissions?.includes('models:manage')){
  try{projection=applyWorkspaceSettings(projection,await readWorkspaceSettings(signal))}
  catch{signal.throwIfAborted()} // An unavailable model gateway cannot prevent access to assignments.
 }
 if(me.role==='管理端')return projection;
 const result=await loadSchoolAssignments(me,projection,signal);
 signal.throwIfAborted();
 return result;
}

// An event is only a hint. Re-read authorization and replace the complete
// projection on a scope change. Never let an older result restore revoked data.
// Course content changes invalidate a pending save, but should not unmount
// another teacher's editor. Role, roster and authorization changes still do.
function scope(me:Me){
 return JSON.stringify({...me,courses:me.courses.map(({questions,materials,bankVersion,hasCourseFiles,plan,...rest})=>rest)});
}
export function watchWorkspace(initial:Me,apply:(next:Store,reset:boolean)=>void){
 let current=initial,stopped=false,reading:AbortController|undefined,poll:AbortController|undefined;
 let timer:number|undefined;
 const close=()=>{
  stopped=true;reading?.abort();poll?.abort();window.clearTimeout(timer);
 };
 const retire=()=>{if(stopped)return;close();apply(schoolProjection(),true)};
 const refresh=async()=>{
  if(stopped)return;
  reading?.abort();poll?.abort();
  const controller=reading=new AbortController();
  try{
   const next=await loadWorkspace(controller.signal,current);
   if(stopped||controller.signal.aborted)return;
   if(!next.school){retire();return}
   const changed=scope(current)!==scope(next.school);
   current=next.school;
   schoolSession?.confirmReads();
   apply(next,changed);
  }catch(e){
   if(stopped||controller.signal.aborted)return;
   if(e instanceof TeachingError&&[401,403,404].includes(e.status)||schoolSession&&!schoolSession.active){retire();return}
   if(schoolSession&&schoolSession.expires<=Date.now())retire();
  }finally{
   if(reading===controller){
    reading=undefined;
    // The existing campus-session/roster watch is also a cue to recheck
    // protected derived resources even if /me's bank revision did not move.
    if(!stopped)window.dispatchEvent(new Event('school-authority-checked'));
    schedule();
   }
  }
 };
 function schedule(){
  if(stopped)return;
  window.clearTimeout(timer);
  timer=window.setTimeout(async()=>{
   if(stopped||reading)return;
   if(schoolSession&&document.visibilityState==='visible'){
    const pending=poll=new AbortController();
    try{await schoolSession.changes(pending.signal)}catch{/* recheck even if hints are unavailable */}
    if(stopped||pending.signal.aborted)return;
   }
   void refresh();
  },schoolSession?5000:20000);
 }
 const visible=()=>{if(document.visibilityState==='visible')void refresh();else schoolSession?.invalidateReads()};
 if(schoolSession)schoolSession.onRejected=retire;
 const events=['online','pageshow','school-refresh'];
 for(const name of events)window.addEventListener(name,refresh);
 document.addEventListener('visibilitychange',visible);
 schedule();
 return ()=>{
  close();
  if(schoolSession?.onRejected===retire)schoolSession.onRejected=undefined;
  for(const name of events)window.removeEventListener(name,refresh);
  document.removeEventListener('visibilitychange',visible);
 };
}
