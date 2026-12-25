import {activeUser,classesFor,noticeClassIds} from './identity.ts';
import type {Store,User} from './identity.ts';
import {announcementsFor} from './service-linkage.ts';

export type NotificationVersion={key:string;version:string};
export const teachingVersion=(id:number):NotificationVersion=>({key:'teaching:'+id,version:'1'});
export const platformVersion=(a:{id:string;updatedAt:string;readRevision?:string}):NotificationVersion=>({key:'platform:'+a.id,version:a.readRevision||a.updatedAt});
export function notificationVersions(s:Store,u:User):NotificationVersion[]{
 const actor=activeUser(s,u.id);if(!actor)return [];
 const classes=new Set(classesFor(s,actor).map(c=>c.id));
 return [...s.notices.filter(n=>!n.withdrawnAt&&n.authorId!==actor.id&&noticeClassIds(n).some(id=>classes.has(id))).map(n=>teachingVersion(n.id)),
  ...announcementsFor(s,actor).filter(a=>a.status==='已发布'&&(a.audience==='全部'||a.audience===actor.role)).map(platformVersion)];
}
export function notificationReadsFor(s:Store,userId:string):Record<string,string>{
 const own=Object.fromEntries(s.notices.filter(n=>n.authorId===userId).map(n=>[teachingVersion(n.id).key,'1']));
 return {...s.notificationReads?.[userId],...own};
}
export function markNotificationRead(s:Store,userId:string,item:NotificationVersion):Store{
 return markNotificationsRead(s,userId,[item]);
}
export function markNotificationsRead(s:Store,userId:string,items:NotificationVersion[]):Store{
 const actor=activeUser(s,userId);if(!actor||actor.role==='管理端')return s;
 const allowed=new Map(notificationVersions(s,actor).map(v=>[v.key,v.version]));
 const reads=s.notificationReads?.[userId]||{},next={...reads};let changed=false;
 for(const item of items){if(allowed.get(item.key)!==item.version||next[item.key]===item.version)continue;next[item.key]=item.version;changed=true}
 return changed?{...s,notificationReads:{...s.notificationReads,[userId]:next}}:s;
}
export function unreadNotificationCount(items:NotificationVersion[],reads:Record<string,string>={}){
 return items.filter(v=>reads[v.key]!==v.version).length;
}
