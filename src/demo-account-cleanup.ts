import {demoVisitorCredential} from './visitor-auth.ts';
import type {Store} from './identity.ts';
import {restoreVisitorRegistrationTimes} from './visitor-registration.ts';
import {classTeacherIds} from './class-teachers.ts';

const removedUsers=new Set(['A002','T002','S002','S003']);
const removedPrincipal=(id?:string)=>!!id&&(removedUsers.has(id)||id==='visitor:V002');

// Browser builds must explicitly identify development. The unbundled Node test
// runner may exercise demo fixtures; a server import must never provision one.
const nodeFixture=typeof window==='undefined'&&typeof process!=='undefined'&&
 process.env.NODE_ENV!=='production'&&(!!process.env.NODE_TEST_CONTEXT||/[\\/]tests[\\/][^\\/]+\.mjs$/i.test(process.argv[1]??''));
const development=import.meta.env?.DEV??nodeFixture;

export function migrateVisitorAccounts(s:Store){
 // A school projection owns its own identities; never seed demo credentials or prune a coincidentally matching ID.
 if(s.school)return s.visitorAccounts??[];
 const visitors=(s.visitorAccounts||[]).filter(v=>v.id!=='V002'&&(development||!(v.id==='V001'&&v.credential?.email===demoVisitorCredential.email)));
 if(development&&!visitors.some(v=>v.id==='V001'))visitors.unshift({id:'V001',name:'访客小林',credential:demoVisitorCredential,status:'启用',createdAt:'2026-01-01T00:00:00.000Z',points:100,ledger:[{orderId:'opening:V001',amount:100,time:'2026-01-01T00:00:00.000Z'}]});
 return restoreVisitorRegistrationTimes(development?visitors.map(v=>v.id==='V001'&&!v.credential?{...v,credential:demoVisitorCredential}:v):visitors);
}

/** Remove retired built-in demo identities and their private data. Keep shared resources and financial/audit history. */
export function pruneRetiredDemoAccounts(s:Store):Store{
 if(s.school)return s;
 const personal={...s.personal},adminCredentials={...s.adminCredentials},accountCredentials={...s.accountCredentials};
 for(const id of removedUsers){delete personal[id];delete adminCredentials[id];delete accountCredentials[id]}
 const communityWorks=s.communityWorks?.filter(w=>!removedPrincipal(w.ownerId));
 const workIds=new Set(communityWorks?.map(w=>w.id));
 const accounts=migrateVisitorAccounts(s);
 return {...s,
  users:s.users.filter(u=>!removedUsers.has(u.id)),personal,adminCredentials,accountCredentials,visitorAccounts:accounts,
  classes:s.classes.map(c=>{const teacherIds=classTeacherIds(c).filter(id=>!removedUsers.has(id));return {...c,...(c.teacherIds!==undefined?{teacherIds}:{}),teacherId:teacherIds.length===1?teacherIds[0]:'',studentIds:c.studentIds.filter(id=>!removedUsers.has(id))}}),
  courses:s.courses.map(c=>{const cls=s.classes.find(x=>x.id===c.classId);return cls&&classTeacherIds(cls).some(id=>removedUsers.has(id))?{...c,teacher:'未分配教师'}:c}),
  works:s.works.filter(w=>!removedUsers.has(w.studentId)),
  notices:s.notices.filter(n=>!removedUsers.has(n.authorId)),
  leads:s.leads?.filter(x=>!removedUsers.has(x.ownerId)),
  pageVisits:s.pageVisits?.filter(x=>!removedUsers.has(x.ownerId)),
  marketConversations:s.marketConversations?.filter(x=>!removedPrincipal(x.principalId)&&![...removedUsers].some(id=>x.agentKey.startsWith('service:'+id+':')||x.agentKey.startsWith('ticket:'+id+':')||x.agentKey.startsWith('course-service:'+id+':'))),
  communityWorks,communityInteractions:s.communityInteractions?.filter(x=>!removedUsers.has(x.userId)&&(!s.communityWorks||workIds.has(x.workId))),
  quizAttempts:s.quizAttempts?.filter(x=>!removedUsers.has(x.studentId)),
  experimentRuns:s.experimentRuns?.filter(x=>!removedUsers.has(x.studentId)),
  studyInterventions:s.studyInterventions?.filter(x=>!removedUsers.has(x.studentId)&&!removedUsers.has(x.teacherId)),
  studentGroups:s.studentGroups?.filter(x=>!removedUsers.has(x.createdBy)).map(x=>({...x,studentIds:x.studentIds.filter(id=>!removedUsers.has(id))})),
  classImports:s.classImports?.filter(x=>!removedUsers.has(x.requesterId)).map(x=>({...x,studentIds:x.studentIds.filter(id=>!removedUsers.has(id))})),
  discussionRooms:s.discussionRooms?.filter(x=>!removedUsers.has(x.ownerId)).map(x=>({...x,studentIds:x.studentIds.filter(id=>!removedUsers.has(id)),messages:x.messages.filter(m=>!removedUsers.has(m.senderId)),roles:Object.fromEntries(Object.entries(x.roles).filter(([id])=>!removedUsers.has(id)))})),
  avatarRestrictions:s.avatarRestrictions?.filter(x=>!removedUsers.has(x.ownerId)),
  agentFeedback:s.agentFeedback?.filter(x=>!removedUsers.has(x.ownerId)),
  feedbackCases:s.feedbackCases?.filter(x=>!removedUsers.has(x.ownerId)),
  supportTickets:s.supportTickets?.filter(x=>!removedUsers.has(x.ownerId))
 };
}
