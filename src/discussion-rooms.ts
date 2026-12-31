import type {Store,User} from './identity.ts';
import type {ChatAttachment} from './chat-attachments';
import {activeUser,classesFor,courseIds,courseTeacherIds} from './identity.ts';
import {directoryFor} from './agent-directory.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {contentBlocked} from './content-safety.ts';
import {classHasTeacher,classTeacherIds} from './class-teachers.ts';
import {marketEntries} from './market-conversations.ts';
export type RoomAgent={id:string;addedBy:string;directoryId:string};
export type RoomMessage={id:string;senderId:string;q:string;time:string;mentions:string[];attachment?:ChatAttachment;serviceReply?:{name:string;image?:string;serviceKey?:string;text:string;usageId?:string;points?:number;courseSource?:import('./market-conversations.ts').MarketMessage['courseSource']}};
export type DiscussionRoom={id:string;name:string;ownerId:string;createdAt:string;studentIds:string[];agents:RoomAgent[];productKeys?:string[];roles:Record<string,string>;messages:RoomMessage[];courseId?:number;classGroupId?:string;closedAt?:string;origin:'personal'|'class'};
const student=(s:Store,id:string)=>{const u=activeUser(s,id);return u&&['学生端','教师端'].includes(u.role)?u:undefined};
export function eligibleRoomStudents(s:Store,u:User,courseId?:number){
 const actor=student(s,u.id);if(!actor)return [];
 if(courseId!==undefined&&!courseIds(s,actor).includes(courseId))return [];
 const course=courseId===undefined?undefined:s.courses.find(c=>c.id===courseId);
 const cls=classesFor(s,actor).filter(b=>courseId===undefined||s.courses.some(c=>c.id===courseId&&c.classId===b.id));
 return s.users.filter(x=>x.id!==u.id&&x.status==='启用'&&cls.some(c=>x.role==='学生端'&&c.studentIds.includes(x.id)||x.role==='教师端'&&(course?courseTeacherIds(s,course).includes(x.id):classHasTeacher(c,x.id))));
}
// Student-created discussions may invite active students across classes. Course-bound
// rooms retain course authorization, and teachers retain their class scope.
export function discussionInviteStudents(s:Store,u:User,courseId?:number){
 const actor=student(s,u.id);
 if(actor?.role==='学生端'&&courseId===undefined)return s.users.filter(x=>x.id!==actor.id&&x.role==='学生端'&&x.status==='启用');
 return eligibleRoomStudents(s,u,courseId).filter(x=>x.role==='学生端');
}
function rawRooms(s:Store):DiscussionRoom[]{
 const explicit=s.discussionRooms||[],ids=new Set(explicit.map(r=>r.id));
 const legacy=Object.entries(s.personal).flatMap(([ownerId,p])=>(p.agentGroups||[]).filter(g=>!ids.has(g.id)).map(g=>({id:g.id,name:'',ownerId,createdAt:g.createdAt,studentIds:[ownerId],agents:g.memberIds.map(directoryId=>({id:ownerId+':'+directoryId,addedBy:ownerId,directoryId})),roles:{},messages:g.messages.map((m,i)=>({id:g.id+':legacy:'+i,senderId:ownerId,q:m.q,time:m.time,mentions:[]})),origin:'personal' as const})));
 const teacher=(s.studentGroups||[]).filter(g=>!ids.has('class:'+g.id)).map(g=>({id:'class:'+g.id,name:g.name,ownerId:g.createdBy,createdAt:g.updatedAt,studentIds:g.studentIds,agents:[],roles:{},messages:[],classGroupId:g.id,origin:'class' as const}));
 return [...explicit,...legacy,...teacher];
}
function authorizedStudents(s:Store,r:DiscussionRoom){
 if(r.closedAt)return [];
 if(s.school){
  const room=s.schoolRooms?.find(row=>row.conversationId===r.id&&row.isGroup);
  return room?.participants.includes(s.school.userId)?room.participants:[];
 }
 if(r.origin==='class'){const g=s.studentGroups?.find(g=>g.id===r.classGroupId),c=s.classes.find(c=>c.id===g?.classId);return g&&c?[...g.studentIds.filter(id=>c.studentIds.includes(id)&&student(s,id)),...classTeacherIds(c).filter(id=>student(s,id))]:[]}
 const owner=student(s,r.ownerId);if(!owner||r.courseId!==undefined&&!courseIds(s,owner).includes(r.courseId))return [];
 const eligible=r.productKeys!==undefined&&owner.role==='学生端'?discussionInviteStudents(s,owner,r.courseId):eligibleRoomStudents(s,owner,r.courseId);return r.studentIds.filter(id=>id===owner.id||eligible.some(x=>x.id===id));
}
function resolveAgent(s:Store,r:DiscussionRoom,ref:RoomAgent,platform:DiscoverAgent[],participants:string[]){
 if(!participants.includes(ref.addedBy))return undefined;const actor=student(s,ref.addedBy);if(!actor)return undefined;
 const a=directoryFor(s,actor,platform).find(a=>a.id===ref.directoryId);if(!a)return undefined;
 if(a.courseId!==undefined&&(r.courseId!==undefined&&a.courseId!==r.courseId||participants.some(id=>{const u=student(s,id);return !u||!courseIds(s,u).includes(a.courseId!)})))return undefined;
 if(r.origin==='class'&&a.courseId!==undefined){const g=s.studentGroups?.find(g=>g.id===r.classGroupId);if(!s.courses.some(c=>c.id===a.courseId&&c.classId===g?.classId))return undefined}
 return {id:ref.id,name:a.name,image:a.image,glyph:a.glyph,tone:a.tone,kind:a.kind,ownerId:a.ownerId,avatarId:a.avatarId,courseId:a.courseId,addedBy:ref.addedBy,directoryId:ref.directoryId};
}
export function roomsFor(s:Store,u:User,platform:DiscoverAgent[]){
 const actor=student(s,u.id);if(!actor)return [];
 return rawRooms(s).flatMap(r=>{
 const members=authorizedStudents(s,r);if(!members.includes(actor.id))return [];
 const agents=r.agents.flatMap(ref=>{const a=resolveAgent(s,r,ref,platform,members);return a?[a]:[]});
 const invalid=r.origin==='personal'&&members.length===1&&agents.length<r.agents.length;
 const classGroup=r.origin==='class'?s.studentGroups?.find(g=>g.id===r.classGroupId):undefined;
 const cls=classGroup?s.classes.find(c=>c.id===classGroup.classId):undefined;
 const canAssignRoles=r.origin==='class'?!!cls&&actor.role==='教师端'&&classHasTeacher(cls,actor.id):r.ownerId===actor.id;
 const name=invalid?'授权已失效的群聊':classGroup?.name||r.name||agents.map(a=>a.name).join('、')||'学习讨论';
 const people=members.map(id=>({id,name:s.users.find(u=>u.id===id)?.name??id,role:r.roles['user:'+id]||(r.origin==='class'?(s.users.find(u=>u.id===id)?.role==='教师端'?'授课教师':'组员'):(id===r.ownerId?'群主':'讨论成员'))}));
 return [{...r,name,studentIds:members,people,agentViews:agents,valid:!invalid,messages:invalid?[]:r.messages,canManage:r.origin==='personal'&&r.ownerId===actor.id,canAssignRoles,canAddAgents:!s.school&&!invalid}];
 }).sort((a,b)=>(b.messages.at(-1)?.time||b.createdAt).localeCompare(a.messages.at(-1)?.time||a.createdAt));
}
export type RoomView=ReturnType<typeof roomsFor>[number];
function write(s:Store,r:DiscussionRoom):Store{return {...s,discussionRooms:[r,...(s.discussionRooms||[]).filter(x=>x.id!==r.id)]}}
export function createRoom(s:Store,u:User,platform:DiscoverAgent[],input:{name:string;courseId?:number;studentIds:string[];agentIds:string[];productKeys?:string[];id?:string}):{store:Store;id?:string}{
 const actor=student(s,u.id),name=input.name.trim();if(!actor||name.length>80||input.courseId!==undefined&&!courseIds(s,actor).includes(input.courseId))return {store:s};
 const others=[...new Set(input.studentIds)].filter(id=>id!==actor.id),eligible=input.productKeys!==undefined?discussionInviteStudents(s,actor,input.courseId):eligibleRoomStudents(s,actor,input.courseId);
 const refs=[...new Set(input.agentIds)].map(directoryId=>({id:actor.id+':'+directoryId,addedBy:actor.id,directoryId}));
 const productKeys=input.productKeys===undefined?undefined:[...new Set(input.productKeys)];
 if(productKeys!==undefined&&(!name||contentBlocked(s,name,'对话输入')||refs.length>0||others.some(id=>eligible.find(x=>x.id===id)?.role!=='学生端')))return {store:s};
 if(productKeys&&(productKeys.length>30||productKeys.some(key=>!marketEntries(s,platform).some(p=>p.key===key))))return {store:s};
 const members=[actor.id,...others];if(others.some(id=>!eligible.some(x=>x.id===id))||!others.length&&refs.length+(productKeys?.length||0)<2||members.length>100||refs.length>30)return {store:s};
 const id=input.id||crypto.randomUUID(),r:DiscussionRoom={id,name,ownerId:actor.id,courseId:input.courseId,studentIds:members,agents:refs,...(productKeys?{productKeys}:{}),roles:{},createdAt:new Date().toISOString(),messages:[],origin:'personal'};
 if(rawRooms(s).some(x=>x.id===id)||refs.some(a=>!resolveAgent(s,r,a,platform,members)))return {store:s};
 return {store:write(s,r),id};
}
export function sendRoomMessage(s:Store,u:User,platform:DiscoverAgent[],id:string,q:string,mentions:string[]=[],attachment?:ChatAttachment):Store{
 const v=roomsFor(s,u,platform).find(r=>r.id===id&&r.valid),r=rawRooms(s).find(r=>r.id===id);q=q.trim();
 if(!v||!r||!q||q.length>2000||contentBlocked(s,q,'对话输入')||mentions.some(id=>!v.people.some(p=>p.id===id)&&!v.agentViews.some(a=>a.id===id)))return s;
 return write(s,{...r,messages:[...r.messages,{id:crypto.randomUUID(),senderId:u.id,q,attachment,time:new Date().toISOString(),mentions:[...new Set(mentions)]}]});
}
export function editRoom(s:Store,u:User,platform:DiscoverAgent[],id:string,input:{name:string;studentIds:string[];roles:Record<string,string>}):Store{
 const v=roomsFor(s,u,platform).find(r=>r.id===id&&r.canManage),r=rawRooms(s).find(r=>r.id===id),name=input.name.trim();if(!v||!r||r.productKeys!==undefined||!name||name.length>80)return s;
 const eligible=eligibleRoomStudents(s,u,r.courseId),ids=[...new Set([u.id,...input.studentIds])];if(ids.some(x=>x!==u.id&&!eligible.some(a=>a.id===x)))return s;
 const agents=r.agents.filter(ref=>ids.includes(ref.addedBy)&&resolveAgent(s,r,ref,platform,ids));
 const roles=Object.fromEntries(Object.entries(input.roles).filter(([k,val])=>typeof val==='string'&&val.trim()&&val.length<=60&&(ids.some(id=>k==='user:'+id)||agents.some(a=>a.id===k))));
 return write(s,{...r,name,studentIds:ids,agents,roles});
}
// Product-backed groups can only be managed by their owner. Recheck
// current class membership and publication status when saving.
export function updateOwnedDiscussion(s:Store,u:User,platform:DiscoverAgent[],id:string,input:{name:string;studentIds:string[];productKeys:string[]}):Store{
 const actor=student(s,u.id),r=rawRooms(s).find(x=>x.id===id);
 if(!actor||!r||r.closedAt||r.ownerId!==actor.id||r.origin!=='personal'||r.productKeys===undefined)return s;
 const name=input.name.trim(),ids=[...new Set(input.studentIds)].filter(x=>x!==actor.id),keys=[...new Set(input.productKeys)];
 const eligible=discussionInviteStudents(s,actor,r.courseId),published=new Set(marketEntries(s,platform).map(p=>p.key));
 if(!name||name.length>80||contentBlocked(s,name,'对话输入')||ids.length>99||ids.some(x=>!eligible.some(p=>p.id===x))||keys.length>30||keys.some(k=>!published.has(k)))return s;
 const members=[actor.id,...ids],roles=Object.fromEntries(Object.entries(r.roles).filter(([key])=>members.some(m=>key==='user:'+m)));
 return write(s,{...r,name,studentIds:members,productKeys:keys,roles});
}
// Only the owner can close a self-created discussion. Keep its history in storage.
export function closeOwnedDiscussion(s:Store,u:User,platform:DiscoverAgent[],id:string):Store{
 const view=roomsFor(s,u,platform).find(r=>r.id===id&&r.canManage&&r.valid),r=rawRooms(s).find(r=>r.id===id);
 if(!view||!r||r.productKeys===undefined||r.origin!=='personal')return s;
 return write(s,{...r,closedAt:new Date().toISOString()});
}
// Teaching groups are controlled by teachers. Students may leave student-owned groups.
export function leaveStudentDiscussion(s:Store,u:User,platform:DiscoverAgent[],id:string):Store{
 const actor=student(s,u.id),view=roomsFor(s,u,platform).find(r=>r.id===id&&r.valid),r=rawRooms(s).find(r=>r.id===id);
 if(actor?.role!=='学生端'||!view||!r||r.origin!=='personal'||r.productKeys===undefined||r.ownerId===actor.id||student(s,r.ownerId)?.role!=='学生端')return s;
 const roles={...r.roles};delete roles['user:'+actor.id];
 return write(s,{...r,studentIds:r.studentIds.filter(id=>id!==actor.id),roles});
}
export function setRoomAgents(s:Store,u:User,platform:DiscoverAgent[],id:string,agentIds:string[]):Store{
 const v=roomsFor(s,u,platform).find(r=>r.id===id&&r.valid),r=rawRooms(s).find(r=>r.id===id);if(!v||!r||r.productKeys!==undefined)return s;
 const refs=[...new Set(agentIds)].map(directoryId=>({id:u.id+':'+directoryId,addedBy:u.id,directoryId}));
 const others=r.agents.filter(a=>a.addedBy!==u.id),next=[...others,...refs];if(next.length>30||v.studentIds.length===1&&next.length<2||refs.some(a=>!resolveAgent(s,r,a,platform,v.studentIds)))return s;
 return write(s,{...r,agents:next});
}
export function setRoomRole(s:Store,u:User,platform:DiscoverAgent[],id:string,key:string,value:string):Store{
 const v=roomsFor(s,u,platform).find(r=>r.id===id&&r.valid),r=rawRooms(s).find(r=>r.id===id);if(!v||!r||!value.trim()||value.length>60)return s;
 const member=v.people.some(p=>'user:'+p.id===key),agent=v.agentViews.some(a=>a.id===key);
 const allowed=r.origin==='class'?v.canAssignRoles&&member:r.productKeys!==undefined?v.canManage&&(member||agent):v.canManage&&(member||agent)||key==='user:'+u.id||v.agentViews.some(a=>a.id===key&&a.addedBy===u.id);
 if(!allowed)return s;
 return write(s,{...r,roles:{...r.roles,[key]:value.trim()}});
}
export function homeRoomFor(rooms:RoomView[],u:User,ids:string[]){
 const key=[...new Set(ids)].sort().join('|');return rooms.find(r=>r.valid&&r.origin==='personal'&&r.studentIds.length===1&&r.ownerId===u.id&&r.agentViews.map(a=>a.directoryId).sort().join('|')===key);
}
